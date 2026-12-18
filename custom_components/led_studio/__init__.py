"""Shared LED Studio controls for original HA lights and optional mirrors."""
import asyncio
from pathlib import Path

import voluptuous as vol
from homeassistant.auth.permissions.const import POLICY_CONTROL, POLICY_READ
from homeassistant.core import SupportsResponse, callback
from homeassistant.exceptions import ServiceValidationError, Unauthorized
from homeassistant.helpers.service import async_register_admin_service

DOMAIN = "led_studio"
MARKER = "led_studio_source"
COLORS = {"rgb", "rgbw", "rgbww", "hs", "xy"}
CARD_URL = "/led_studio_static/card.js"
SERVICES = ("publish_effect", "remove_effect", "room_frame", "control", "describe")


def compatible(state):
    return bool(state and state.entity_id.startswith("light.")
                and MARKER not in state.attributes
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
                command = action
                if command == "toggle":
                    command = "turn_off" if self.hass.states.is_state(key, "on") else "turn_on"
                self.hass.async_create_task(player.controller.outside(command))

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
        ctrl = player.controller
        return {"accepted": accepted, "mode": "Off" if ctrl.powered_off else ctrl.mode,
                "remaining": ctrl.remaining(),
                "rule": ctrl.held_rule if not accepted and not ctrl.powered_off and ctrl.mode == "Manual" else None}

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
        hass.services.async_register(
            DOMAIN, "describe", self.describe, schema=vol.Schema(source),
            supports_response=SupportsResponse.ONLY)
        hass.services.async_register(
            DOMAIN, "control", self.control,
            schema=vol.Schema({**source, vol.Optional("effect"): str,
                               vol.Optional("rejoin"): str, vol.Optional("manual"): dict}),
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
            await hass.config_entries.async_forward_entry_setups(entry, ["light"])
        except Exception:
            await _detach(studio, entry)
            raise
    return True


async def _detach(studio, entry):
    async with studio.lock:
        studio.entries.discard(entry.entry_id)
        if not studio.entries:
            await studio.stop()


async def async_unload_entry(hass, entry):
    if "source" in entry.data and not await hass.config_entries.async_unload_platforms(entry, ["light"]):
        return False
    await _detach(hass.data[DOMAIN], entry)
    return True
