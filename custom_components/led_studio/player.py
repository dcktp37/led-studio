"""One independent, persistent effect library and controller per original light."""
import asyncio
from collections import deque

from homeassistant.core import Context
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers.event import async_call_later
from homeassistant.helpers.storage import Store

from . import DOMAIN, compatible
from .cycle import Controller, FOLLOW, MANUAL, RULES, number, rgb, validate


class LightPlayer:
    def __init__(self, hass, source):
        self.hass = hass
        self.source = source
        self.effects = {}
        self.loaded = False
        self.override = None
        self.room_rule = "manual"
        self.migrated = False
        self.listeners = set()
        self.sent_contexts = deque(maxlen=64)
        self.publishing = asyncio.Lock()
        self.store = Store(hass, 1, f"{DOMAIN}.source.{source}")
        self.controller = Controller(
            self._send, self.refresh, lambda delay, fn: async_call_later(hass, delay, fn))

    @property
    def available(self):
        state = self.hass.states.get(self.source)
        return compatible(state) and state.state in ("on", "off")

    async def load(self, legacy_id=None):
        data = await self.store.async_load() or {}
        self.effects = data.get("effects", {})
        self.override = data.get("override")
        self.controller.rule = self.override or self.room_rule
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
            await self.store.async_save({"effects": merged, "override": self.override, "migrated": True})
            self.effects = merged
            self.migrated = True

    async def save(self, effects):
        await self.store.async_save({"effects": effects, "override": self.override, "migrated": self.migrated})

    def refresh(self):
        for listener in tuple(self.listeners):
            listener()

    def status(self):
        return {"effects": sorted(self.effects), "mode": self.controller.mode,
                "remaining": self.controller.remaining(), "rejoin": self.override or "inherit"}

    async def control(self, data, context):
        if len(set(data) & {"effect", "manual", "rejoin"}) != 1:
            raise ServiceValidationError("Choose one action")
        if "rejoin" in data:
            rule = data["rejoin"]
            if rule not in RULES and rule != "inherit":
                raise ServiceValidationError("Unknown rejoin rule")
            async with self.publishing:
                override = None if rule == "inherit" else rule
                await self.store.async_save({"effects": self.effects, "override": override, "migrated": self.migrated})
                self.override = override
                self.controller.rule = override or self.room_rule
            return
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
            await self.controller.select(MANUAL, context, manual=(action, params))
            return
        name = data["effect"]
        if name in (MANUAL, FOLLOW):
            await self.controller.select(name, context)
        elif name in self.effects:
            await self.controller.select(name, context, cycle=self.effects[name])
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
                raise ServiceValidationError("Dashboard light already has 32 effects")
            updated = {**self.effects, name: cycle}
            await self.save(updated)
            self.effects = updated
            self.refresh()

    async def room_frame(self, params, context):
        params = dict(params)
        rule = params.pop("rejoin", "manual")
        scene = params.pop("scene", "draft")
        if (not isinstance(rule, str) or rule not in RULES
                or not isinstance(scene, str) or not 1 <= len(scene) <= 80
                or set(params) - {"rgb_color", "brightness_pct", "transition"}
                or not rgb(params.get("rgb_color"))
                or not number(params.get("brightness_pct"), 1, 100)
                or type(params.get("transition", 0)) not in (int, float)
                or not 0 <= params.get("transition", 0) <= 5):
            raise ServiceValidationError("Invalid room frame")
        self.room_rule = rule
        return await self.controller.room(params, context, scene=scene, rule=self.override or rule)

    async def forget(self, name):
        async with self.publishing:
            if name not in self.effects:
                return
            updated = dict(self.effects)
            del updated[name]
            await self.save(updated)
            self.effects = updated
            if self.controller.mode == name:
                await self.controller.select(MANUAL, None)
            self.refresh()
