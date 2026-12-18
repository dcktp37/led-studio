"""Optional native Home Assistant effect picker for an existing light."""
from homeassistant.components.light import ColorMode, LightEntity, LightEntityFeature
from homeassistant.core import callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers.event import async_track_state_change_event

from . import COLORS, DOMAIN, MARKER
from .cycle import FOLLOW, MANUAL


async def async_setup_entry(hass, entry, async_add_entities):
    player = await hass.data[DOMAIN].player(entry.data["source"], entry.entry_id)
    async_add_entities([DashboardLight(entry, player)])


class DashboardLight(LightEntity):
    _attr_should_poll = False
    _attr_supported_features = LightEntityFeature.EFFECT
    _attr_supported_color_modes = {ColorMode.RGB}

    def __init__(self, entry, player):
        self._attr_unique_id = entry.entry_id
        self._attr_name = entry.title
        self.source = entry.data["source"]
        self.player = player

    async def async_added_to_hass(self):
        await super().async_added_to_hass()
        self.player.listeners.add(self._refresh)
        self.async_on_remove(lambda: self.player.listeners.discard(self._refresh))
        self.async_on_remove(async_track_state_change_event(
            self.hass, [self.source], self._refresh))
        self._refresh()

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
        self._attr_effect_list = [FOLLOW, MANUAL, *sorted(self.player.effects)]
        self._attr_effect = self.player.controller.mode
        self._attr_extra_state_attributes = {MARKER: self.source}
        self.async_write_ha_state()

    async def async_turn_on(self, **kwargs):
        effect = kwargs.pop("effect", None)
        if effect in self.player.effects:
            await self.player.controller.select(effect, self._context, cycle=self.player.effects[effect])
        elif effect == FOLLOW:
            await self.player.controller.select(FOLLOW, self._context)
        elif effect in (MANUAL, "off") and not kwargs:
            await self.player.controller.select(MANUAL, self._context)
        elif effect in (None, MANUAL, "off"):
            await self.player.controller.select(MANUAL, self._context, manual=("turn_on", kwargs))
        else:
            raise ServiceValidationError("Unknown dashboard effect")

    async def async_turn_off(self, **kwargs):
        await self.player.controller.select(MANUAL, self._context, manual=("turn_off", kwargs))
