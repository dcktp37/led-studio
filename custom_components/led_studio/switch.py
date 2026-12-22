"""One switch for each room or effect saved in the LED Studio app."""
from homeassistant.components.switch import SwitchEntity
from homeassistant.core import callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo

from . import DOMAIN


async def async_setup_entry(hass, entry, async_add_entities):
    hub = hass.data[DOMAIN]
    hub.add_entities = async_add_entities
    hub.refresh()


class StudioSwitch(SwitchEntity):
    _attr_has_entity_name = True
    _attr_should_poll = False
    _attr_device_info = DeviceInfo(identifiers={(DOMAIN, "home")}, name="LED Studio",
                                   entry_type=DeviceEntryType.SERVICE)

    def __init__(self, hub, item_id):
        self.hub = hub
        self._attr_unique_id = item_id
        self.describe()

    def describe(self):
        item = self.hub.items.get(self.unique_id)
        self._attr_available = bool(item and self.hub.ready)
        if item:
            room = item["kind"] == "room"
            self._attr_name = item["name"]
            self._attr_is_on = self.hub.is_on(self.unique_id)
            self._attr_icon = "mdi:sofa" if room else "mdi:creation"
            # The card finds the effects of a light with these.
            self._attr_extra_state_attributes = {"led_studio": item["kind"], "lights": item["lights"]}

    @callback
    def update(self):
        self.describe()
        if self.hass:
            self.async_write_ha_state()

    async def async_turn_on(self, **kwargs):
        self.request(True)

    async def async_turn_off(self, **kwargs):
        self.request(False)

    @callback
    def request(self, on):
        if not self._attr_available:
            raise HomeAssistantError("The LED Studio app is not running")
        self.hub.ask(id=self.unique_id, on=on)
        self.update()
