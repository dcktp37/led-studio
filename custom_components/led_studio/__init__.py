"""Shows the rooms and effects saved in the LED Studio app as switches.

The app decides what plays and sends every command. This integration passes
the commands on, and tells the app when a switch is used or when something
else changes a light that the app is driving.
"""
import asyncio
from collections import deque
from pathlib import Path
import time
import uuid

import voluptuous as vol
from homeassistant.components.http import HomeAssistantView, StaticPathConfig, require_admin
from homeassistant.const import EVENT_CALL_SERVICE, EVENT_HOMEASSISTANT_STOP, EVENT_STATE_CHANGED
from homeassistant.core import Context, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import config_validation as cv, entity_registry as er
from homeassistant.helpers.event import async_call_later
from homeassistant.helpers.target import TargetSelection, async_extract_referenced_entity_ids
from homeassistant.loader import async_get_integration

DOMAIN = "led_studio"
CARD_URL = "/led_studio_static/card.js"
TIMEOUT = 45  # The app reports at least every 25 seconds.


class Hub:
    """The connection with the app. There is one per Home Assistant."""

    def __init__(self, hass, version):
        self.hass, self.version = hass, version
        self.boot = uuid.uuid4().hex
        self.entry_id = None
        self.unsubscribe = []
        self.contexts = deque(maxlen=500)  # Commands that came from the app.
        self.off_contexts = deque(maxlen=100)
        self.commands, self.seq = [], 0
        self.session, self.rev = None, -1
        self.items, self.lights = {}, {}
        self.ready = False
        self.waiter = self.expiry = None
        self.add_entities, self.entities = None, {}

    # Requests from the app

    async def sync(self, body):
        """Take the app's state. Answer when it has something to do, or time is up."""
        if body["boot"] == self.boot:
            self.commands = [c for c in self.commands if c["seq"] > body["ack"]]
        # Two requests can overtake each other. Never go back to an older state.
        if body["session"] != self.session or body["rev"] >= self.rev:
            self.session, self.rev, self.ready = body["session"], body["rev"], body["ready"]
            self.items = {item["id"]: item for item in body["items"]}
            now = time.monotonic()
            old = self.lights
            self.lights = {entity: dict(light, since=old[entity]["since"] if entity in old and
                                        old[entity]["run"] == light["run"] else now)
                           for entity, light in body["lights"].items()} if self.ready else {}
        if self.expiry:
            self.expiry()
        self.expiry = async_call_later(self.hass, TIMEOUT, self.expired)
        self.refresh()
        if body["wait"] and not self.commands:
            self.release()
            waiter = self.waiter = asyncio.Event()
            try:
                async with asyncio.timeout(min(body["wait"], 30)):
                    await waiter.wait()
            except TimeoutError:
                pass
        return {"boot": self.boot, "version": self.version, "commands": self.commands}

    async def frame(self, body, user):
        entity = body["entity"]
        if self.held(entity):
            return False
        context = Context(user_id=user)
        self.contexts.append(context.id)
        if body["service"] == "turn_off":
            self.off_contexts.append(context.id)
        await self.hass.services.async_call("light", body["service"], dict(body["data"], entity_id=entity),
                                            blocking=True, context=context)
        return True

    @callback
    def expired(self, _now):
        """The app went away. It resumes by itself, so forget old requests."""
        self.expiry, self.ready = None, False
        self.commands, self.lights = [], {}
        self.refresh()

    @callback
    def release(self):
        if self.waiter:
            self.waiter.set()
            self.waiter = None

    @callback
    def ask(self, **command):
        self.seq += 1
        self.commands.append(dict(command, seq=self.seq))
        self.release()

    # Switches

    def is_on(self, item_id):
        for command in reversed(self.commands):
            if command.get("id") == item_id:
                return command["on"]
        return self.items[item_id]["on"]

    @callback
    def refresh(self):
        if not self.add_entities:
            return
        if self.ready:
            from .switch import StudioSwitch
            registry = er.async_get(self.hass)
            for entry in er.async_entries_for_config_entry(registry, self.entry_id):
                if entry.unique_id not in self.items:
                    self.entities.pop(entry.unique_id, None)
                    registry.async_remove(entry.entity_id)
            new = [StudioSwitch(self, key) for key in self.items if key not in self.entities]
            if new:
                self.entities.update((entity.unique_id, entity) for entity in new)
                self.add_entities(new)
        for entity in self.entities.values():
            entity.update()

    # Changes made by something else

    def held(self, entity):
        """Only a room may command a light after somebody else changed it."""
        light = self.lights.get(entity)
        return bool(light and light["kind"] != "room" and
                    any(c.get("outside") == light["key"] for c in self.commands))

    @callback
    def outside(self, entity):
        light = self.lights[entity]
        if not any(c.get("outside") == light["key"] for c in self.commands):
            self.ask(outside=light["key"], run=light["run"])

    @callback
    def on_service(self, event):
        service = event.data["service"]
        if (not self.lights or event.data["domain"] != "light" or event.context.id in self.contexts
                or service not in ("turn_on", "turn_off", "toggle")):
            return
        data = dict(event.data["service_data"])
        targets = ("entity_id", "device_id", "area_id", "floor_id", "label_id", "exclude")
        if service == "turn_on" and not data.keys() - set(targets):
            return  # The light is on already, so this changes nothing.
        try:
            if "entity_id" in data:
                data["entity_id"] = cv.comp_entity_ids(data["entity_id"])
        except vol.Invalid:
            return  # Home Assistant rejects this command too.
        if data.get("entity_id") == "all":
            changed = set(self.lights)
        else:
            found = async_extract_referenced_entity_ids(self.hass, TargetSelection(data))
            changed = found.referenced | found.indirectly_referenced
        for entity in changed & self.lights.keys():
            self.outside(entity)

    @callback
    def on_state(self, event):
        """Notice a light that was turned off at the wall or in its own app."""
        old, new = event.data["old_state"], event.data["new_state"]
        light = self.lights.get(event.data["entity_id"])
        # For a few seconds after each of our commands, Home Assistant gives any
        # change the context of that command. Only ours to turn off are certain.
        if (light and old and new and old.state == "on" and new.state == "off"
                and event.context.id not in self.off_contexts
                and time.monotonic() - light["since"] > light["grace"]):
            self.outside(new.entity_id)

    # Setup

    @callback
    def start(self, entry_id):
        self.entry_id = entry_id
        self.unsubscribe = [
            self.hass.bus.async_listen(EVENT_CALL_SERVICE, self.on_service),
            self.hass.bus.async_listen(EVENT_STATE_CHANGED, self.on_state),
            self.hass.bus.async_listen(EVENT_HOMEASSISTANT_STOP, self.stop),
        ]

    @callback
    def stop(self, _event=None):
        self.entry_id = self.add_entities = None
        self.entities = {}
        if _event:
            self.unsubscribe.pop()  # Home Assistant already removed this listener.
        for unsubscribe in self.unsubscribe:
            unsubscribe()
        self.unsubscribe = []
        if self.expiry:
            self.expiry()
        self.expired(None)
        self.release()


class SyncView(HomeAssistantView):
    url = "/api/led_studio/sync"
    name = "api:led_studio:sync"

    @require_admin
    async def post(self, request):
        hub = request.app["hass"].data[DOMAIN]
        if not hub.entry_id:
            return self.json_message("LED Studio is not set up", 404)
        reply = await hub.sync(await request.json())
        return self.json(reply) if hub.entry_id else self.json_message("LED Studio is unloaded", 404)


class FrameView(HomeAssistantView):
    url = "/api/led_studio/frame"
    name = "api:led_studio:frame"

    @require_admin
    async def post(self, request):
        hub = request.app["hass"].data[DOMAIN]
        if not hub.entry_id:
            return self.json_message("LED Studio is not set up", 404)
        body = await request.json()
        if body["service"] not in ("turn_on", "turn_off") or not body["entity"].startswith("light."):
            return self.json_message("Expected a light command", 400)
        try:
            return self.json({"accepted": await hub.frame(body, request["hass_user"].id)})
        except (HomeAssistantError, vol.Invalid) as exc:
            return self.json_message(f"could not change the light: {exc}", 502)


async def async_setup(hass, config):
    version = str((await async_get_integration(hass, DOMAIN)).version)
    hass.data[DOMAIN] = Hub(hass, version)
    hass.http.register_view(SyncView())
    hass.http.register_view(FrameView())
    await hass.http.async_register_static_paths(
        [StaticPathConfig(CARD_URL, str(Path(__file__).with_name("card.js")), False)])
    return True


async def async_setup_entry(hass, entry):
    if "source" in entry.data:
        # Versions before 0.4 had one setup and an extra light entity per light.
        if any("source" not in other.data for other in hass.config_entries.async_entries(DOMAIN)):
            # Removal waits for this setup to finish. Awaiting it here would deadlock.
            hass.async_create_task(hass.config_entries.async_remove(entry.entry_id))
            return True
        registry = er.async_get(hass)
        for item in er.async_entries_for_config_entry(registry, entry.entry_id):
            registry.async_remove(item.entity_id)
        hass.config_entries.async_update_entry(entry, data={}, title="LED Studio", unique_id="home")
    hub = hass.data[DOMAIN]
    hub.start(entry.entry_id)
    await hass.config_entries.async_forward_entry_setups(entry, ["switch"])
    if "frontend" in hass.config.components:
        from homeassistant.components import frontend
        frontend.add_extra_js_url(hass, CARD_URL)
    return True


async def async_unload_entry(hass, entry):
    hub = hass.data[DOMAIN]
    if hub.entry_id != entry.entry_id:
        return True
    if not await hass.config_entries.async_unload_platforms(entry, ["switch"]):
        return False
    hub.stop()
    if "frontend" in hass.config.components:
        from homeassistant.components import frontend
        frontend.remove_extra_js_url(hass, CARD_URL)
    return True
