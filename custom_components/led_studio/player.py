"""One independent, persistent effect library and controller per original light."""
import asyncio
from collections import deque

from homeassistant.core import Context
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers.event import async_call_later
from homeassistant.helpers.storage import Store

from . import DOMAIN, compatible
from .cycle import Controller, MANUAL, number, rgb, validate


class LightPlayer:
    def __init__(self, hass, source):
        self.hass = hass
        self.source = source
        self.effects = {}
        self.loaded = False
        self.migrated = False
        self.sent_contexts = deque(maxlen=64)
        self.publishing = asyncio.Lock()
        self.store = Store(hass, 1, f"{DOMAIN}.source.{source}")
        self.controller = Controller(
            self._send, lambda delay, fn: async_call_later(hass, delay, fn))

    @property
    def available(self):
        state = self.hass.states.get(self.source)
        return compatible(state) and state.state in ("on", "off")

    async def load(self, legacy_id=None):
        data = await self.store.async_load() or {}
        self.effects = data.get("effects", {})
        self.migrated = data.get("migrated", False)
        if legacy_id:
            await self.import_legacy(legacy_id)
        self.loaded = True

    async def import_legacy(self, entry_id):
        async with self.publishing:
            if self.migrated:
                return
            old = await Store(self.hass, 1, f"{DOMAIN}.{entry_id}").async_load() or {}
            merged = {**old, **self.effects}
            await self.store.async_save({"effects": merged, "migrated": True})
            self.effects = merged
            self.migrated = True

    async def save(self, effects):
        await self.store.async_save({"effects": effects, "migrated": self.migrated})

    def status(self):
        return {"effects": sorted(self.effects), "mode": self.controller.mode,
                "waiting": self.controller.waiting}

    async def control(self, data, context):
        if len(set(data) & {"effect", "manual"}) != 1:
            raise ServiceValidationError("Choose one action")
        if "manual" in data:
            params = dict(data["manual"])
            state = self.hass.states.get(self.source)
            attrs = state.attributes
            if params == {"power": "off"}:
                action, params = "turn_off", {}
            elif params == {"power": "on"}:
                action, params = "turn_on", {}
            else:
                action = "turn_on"
                if (not params or set(params) - {"brightness_pct", "rgb_color", "color_temp_kelvin", "effect"}
                        or len(set(params) - {"brightness_pct"}) > 1
                        or ("brightness_pct" in params and not number(params["brightness_pct"], 1, 100))
                        or ("rgb_color" in params and not rgb(params["rgb_color"]))
                        or ("effect" in params and (not isinstance(params["effect"], str)
                            or params["effect"] not in (attrs.get("effect_list") or [])))
                        or ("color_temp_kelvin" in params and (
                            "color_temp" not in attrs.get("supported_color_modes", [])
                            or not number(params["color_temp_kelvin"], attrs.get("min_color_temp_kelvin") or 1000,
                                          attrs.get("max_color_temp_kelvin") or 20000)))):
                    raise ServiceValidationError("Unsupported light command")
            await self.controller.manual(action, params, context)
            return
        name = data["effect"]
        if name == MANUAL:
            await self.controller.manual(None, None, context)
        elif name in self.effects:
            await self.controller.play(name, self.effects[name], context)
        else:
            raise ServiceValidationError("Unknown Studio effect")

    async def _send(self, action, params, context):
        if not self.available:
            raise HomeAssistantError("Original light unavailable")
        context = Context(parent_id=context.id if context else None,
                          user_id=context.user_id if context else None)
        self.sent_contexts.append(context.id)
        await self.hass.services.async_call(
            "light", action, {**params, "entity_id": self.source},
            blocking=True, context=context)

    async def publish(self, cycle):
        try:
            name = validate(cycle)
        except ValueError as exc:
            raise ServiceValidationError(str(exc)) from exc
        async with self.publishing:
            if len(self.effects) >= 32 and name not in self.effects:
                raise ServiceValidationError("This light already has 32 effects")
            updated = {**self.effects, name: cycle}
            await self.save(updated)
            self.effects = updated
        await self.controller.update(name, cycle)

    async def room_frame(self, params, context):
        params = dict(params)
        for field in ("rejoin", "scene"):  # Sent by app versions before 0.4.
            params.pop(field, None)
        if (set(params) - {"rgb_color", "brightness_pct", "transition"}
                or not rgb(params.get("rgb_color"))
                or not number(params.get("brightness_pct"), 1, 100)
                or type(params.get("transition", 0)) not in (int, float)
                or not 0 <= params.get("transition", 0) <= 5):
            raise ServiceValidationError("Invalid room frame")
        return await self.controller.room(params, context)

    async def forget(self, name):
        async with self.publishing:
            if name not in self.effects:
                return
            updated = dict(self.effects)
            del updated[name]
            await self.save(updated)
            self.effects = updated
        await self.controller.forget(name)
