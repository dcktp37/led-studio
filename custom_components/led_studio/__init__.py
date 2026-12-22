"""Saved effects and room handoff for original Home Assistant lights."""
import asyncio
from pathlib import Path

import voluptuous as vol
from homeassistant.auth.permissions.const import POLICY_CONTROL, POLICY_READ
from homeassistant.core import SupportsResponse, callback
from homeassistant.exceptions import ServiceValidationError, Unauthorized
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.service import async_register_admin_service

DOMAIN = "led_studio"
COLORS = {"rgb", "rgbw", "rgbww", "hs", "xy"}
CARD_URL = "/led_studio_static/card.js"
SERVICES = ("publish_effect", "remove_effect", "room_frame", "room_release", "control", "describe")


def compatible(state):
    return bool(state and state.entity_id.startswith("light.")
                and COLORS.intersection(state.attributes.get("supported_color_modes") or ()))


class Studio:
    """Manage one player per source. Only allocate it on first use."""

    def __init__(self, hass):
        self.hass = hass
        self.entries = set()
        self.players = {}
        self.lock = asyncio.Lock()
        self.unsubscribe = None
        self.card_registered = False

    async def player(self, source, legacy_id=None):
        from .player import LightPlayer
        async with self.lock:
            if not self.entries:
                raise ServiceValidationError("LED Studio is unloaded")
            if source not in self.players:
                self.players[source] = LightPlayer(self.hass, source)
            player = self.players[source]
            if not player.loaded:
                await player.load(legacy_id)
            elif legacy_id:
                await player.import_legacy(legacy_id)
            return player

    @callback
    def observe(self, event):
        data = event.data
        if data.get("domain") != "light":
            return
        action = data.get("service")
        if action not in ("turn_on", "turn_off", "toggle"):
            return
        targets = data.get("service_data", {}).get("entity_id", [])
        if isinstance(targets, str):
            targets = [targets]
        if not isinstance(targets, (list, tuple, set)):
            return
        for key in targets:
            player = self.players.get(key)
            if player and event.context.id not in player.sent_contexts:
                self.hass.async_create_task(player.controller.outside())

    async def lookup(self, call):
        source = call.data["source"]
        if call.context.user_id:
            user = await self.hass.auth.async_get_user(call.context.user_id)
            perm = POLICY_READ if call.service == "describe" else POLICY_CONTROL
            if not user or not user.permissions.check_entity(source, perm):
                raise Unauthorized(context=call.context, entity_id=source, permission=perm)
        state = self.hass.states.get(source)
        if not compatible(state) or state.state not in ("on", "off"):
            raise ServiceValidationError("Choose an available original RGB light")
        return await self.player(source)

    async def publish(self, call):
        await (await self.lookup(call)).publish(call.data["cycle"])

    async def forget(self, call):
        await (await self.lookup(call)).forget(call.data["name"])

    async def frame(self, call):
        player = await self.lookup(call)
        accepted = await player.room_frame(call.data["params"], call.context)
        return {"accepted": accepted, "mode": player.controller.mode}

    async def release(self, call):
        # The light may have become unavailable while the room was playing.
        player = self.players.get(call.data["source"])
        if player:
            await player.controller.release()

    async def describe(self, call):
        player = await self.lookup(call)
        return player.status()

    async def control(self, call):
        player = await self.lookup(call)
        await player.control(call.data, call.context)
        if call.return_response:
            return player.status()

    async def start(self):
        hass = self.hass
        if "frontend" in hass.config.components:
            from homeassistant.components import frontend
            from homeassistant.components.http import StaticPathConfig
            if not self.card_registered:
                path = Path(__file__).with_name("card.js")
                await hass.http.async_register_static_paths([StaticPathConfig(CARD_URL, str(path), False)])
                self.card_registered = True
            frontend.add_extra_js_url(hass, CARD_URL)
        self.unsubscribe = hass.bus.async_listen("call_service", self.observe)
        source = {vol.Required("source"): str}
        for name, handler, key, kind, response in (
            ("remove_effect", self.forget, "name", str, SupportsResponse.NONE),
            ("publish_effect", self.publish, "cycle", dict, SupportsResponse.NONE),
            ("room_frame", self.frame, "params", dict, SupportsResponse.ONLY),
        ):
            async_register_admin_service(
                hass, DOMAIN, name, handler,
                schema=vol.Schema({**source, vol.Required(key): kind}),
                supports_response=response,
            )
        async_register_admin_service(
            hass, DOMAIN, "room_release", self.release, schema=vol.Schema(source))
        hass.services.async_register(
            DOMAIN, "describe", self.describe, schema=vol.Schema(source),
            supports_response=SupportsResponse.ONLY)
        hass.services.async_register(
            DOMAIN, "control", self.control,
            schema=vol.Schema({**source, vol.Optional("effect"): str,
                               vol.Optional("manual"): dict}),
            supports_response=SupportsResponse.OPTIONAL)

    async def stop(self):
        if self.unsubscribe:
            self.unsubscribe()
            self.unsubscribe = None
        for name in SERVICES:
            self.hass.services.async_remove(DOMAIN, name)
        if self.card_registered:
            from homeassistant.components import frontend
            frontend.remove_extra_js_url(self.hass, CARD_URL)
        for player in self.players.values():
            await player.controller.close()
        self.players.clear()


async def async_setup(hass, config):
    hass.data[DOMAIN] = Studio(hass)
    return True


async def async_setup_entry(hass, entry):
    studio = hass.data[DOMAIN]
    async with studio.lock:
        if not studio.entries:
            await studio.start()
        studio.entries.add(entry.entry_id)
    if "source" in entry.data:
        try:
            await _retire_duplicate(hass, studio, entry)
        except Exception:
            await _detach(studio, entry)
            raise
    return True


async def _retire_duplicate(hass, studio, entry):
    """Versions before 0.4 could add a second light entity per setup.

    Move its effects to the original light, then keep a single home-wide setup.
    """
    await studio.player(entry.data["source"], entry.entry_id)
    # Nothing below awaits, so two old setups cannot both become the main one.
    if any("source" not in other.data for other in hass.config_entries.async_entries(DOMAIN)):
        # Removal waits for this setup to finish. Awaiting it here would deadlock.
        hass.async_create_task(hass.config_entries.async_remove(entry.entry_id))
        return
    registry = er.async_get(hass)
    for item in er.async_entries_for_config_entry(registry, entry.entry_id):
        registry.async_remove(item.entity_id)
    hass.config_entries.async_update_entry(entry, data={}, title="LED Studio", unique_id="home")


async def _detach(studio, entry):
    async with studio.lock:
        studio.entries.discard(entry.entry_id)
        if not studio.entries:
            await studio.stop()


async def async_unload_entry(hass, entry):
    await _detach(hass.data[DOMAIN], entry)
    return True
