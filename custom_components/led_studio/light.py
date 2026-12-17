"""Mirror a user-selected RGB light and publish Studio effects on its dashboard control."""
import asyncio
from collections import deque

from homeassistant.components.light import ColorMode, LightEntity, LightEntityFeature
from homeassistant.core import callback, Context
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers.event import async_call_later, async_track_state_change_event
from homeassistant.helpers.storage import Store

from . import COLORS, DOMAIN, MARKER
from .cycle import Controller, FOLLOW, MANUAL, RULES, number, rgb, validate


async def async_setup_entry(hass, entry, async_add_entities):
    store = Store(hass, 1, f"{DOMAIN}.{entry.entry_id}")
    effects = await store.async_load() or {}
    async_add_entities([DashboardLight(entry, store, effects)])


class DashboardLight(LightEntity):
    _attr_should_poll = False
    _attr_supported_features = LightEntityFeature.EFFECT
    _attr_supported_color_modes = {ColorMode.RGB}

    def __init__(self, entry, store, effects):
        self._attr_unique_id = entry.entry_id
        self._attr_name = entry.title
        self.source = entry.data["source"]
        self.store = store
        self.effects = effects
        self.publishing = asyncio.Lock()
        self.sent_contexts = deque(maxlen=64)

    async def async_added_to_hass(self):
        await super().async_added_to_hass()
        self.controller = Controller(
            self._send, self._refresh,
            lambda delay, fn: async_call_later(self.hass, delay, fn))
        self.hass.data[DOMAIN][self.source] = self
        self.async_on_remove(async_track_state_change_event(
            self.hass, [self.source], self._refresh))
        self.async_on_remove(self.hass.bus.async_listen("call_service", self._observe))
        self._refresh()

    @callback
    def _observe(self, event):
        data = event.data
        if data.get("domain") != "light" or event.context.id in self.sent_contexts:
            return
        action = data.get("service")
        targets = data.get("service_data", {}).get("entity_id", [])
        if isinstance(targets, str):
            targets = [targets]
        if action not in {"turn_on", "turn_off", "toggle"} or not targets or self.source not in targets:
            return
        if action == "toggle":
            action = "turn_off" if self.is_on else "turn_on"
        self.hass.async_create_task(self.controller.outside(action))

    async def async_will_remove_from_hass(self):
        self.hass.data[DOMAIN].pop(self.source, None)
        await self.controller.close()
        await super().async_will_remove_from_hass()

    @callback
    def _refresh(self, event=None):
        state = self.hass.states.get(self.source)
        attrs = state.attributes if state else {}
        modes = set(attrs.get("supported_color_modes") or [])
        self._attr_available = bool(state and state.state in ("on", "off")
                                    and MARKER not in attrs and modes & COLORS)
        self._attr_is_on = bool(state and state.state == "on")
        white = "color_temp" in modes
        self._attr_supported_color_modes = {ColorMode.RGB}
        if white:
            self._attr_supported_color_modes.add(ColorMode.COLOR_TEMP)
        self._attr_color_mode = (ColorMode.COLOR_TEMP if white and attrs.get("color_mode")
                                 == "color_temp" else ColorMode.RGB)
        self._attr_color_temp_kelvin = attrs.get("color_temp_kelvin")
        self._attr_min_color_temp_kelvin = attrs.get("min_color_temp_kelvin") or 2700
        self._attr_max_color_temp_kelvin = attrs.get("max_color_temp_kelvin") or 6500
        self._attr_rgb_color = attrs.get("rgb_color")
        self._attr_brightness = attrs.get("brightness")
        self._attr_effect_list = [FOLLOW, MANUAL, *sorted(self.effects)]
        self._attr_effect = self.controller.mode
        self._attr_extra_state_attributes = {MARKER: self.source}
        self.async_write_ha_state()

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
            await self.store.async_save(updated)
            self.effects = updated
            self._refresh()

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
        return await self.controller.room(params, context, scene=scene, rule=rule)

    async def forget(self, name):
        async with self.publishing:
            if name not in self.effects:
                return
            updated = dict(self.effects)
            del updated[name]
            await self.store.async_save(updated)
            self.effects = updated
            if self.controller.mode == name:
                await self.controller.select(MANUAL, None)
            self._refresh()

    async def async_turn_on(self, **kwargs):
        effect = kwargs.pop("effect", None)
        if effect in self.effects:
            await self.controller.select(effect, self._context, cycle=self.effects[effect])
        elif effect == FOLLOW:
            await self.controller.select(FOLLOW, self._context)
        elif effect in (MANUAL, "off") and not kwargs:
            await self.controller.select(MANUAL, self._context)
        elif effect in (None, MANUAL, "off"):
            await self.controller.select(MANUAL, self._context, manual=("turn_on", kwargs))
        else:
            raise ServiceValidationError("Unknown dashboard effect")

    async def async_turn_off(self, **kwargs):
        await self.controller.select(MANUAL, self._context, manual=("turn_off", kwargs))
