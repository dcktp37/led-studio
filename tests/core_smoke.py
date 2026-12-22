"""Run inside the official HA container with an isolated configuration and a fake bulb."""
import asyncio
import logging
import json
import sys
from pathlib import Path
import tempfile
import shutil
from types import MappingProxyType

from homeassistant import bootstrap, loader
from homeassistant.config_entries import ConfigEntry
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.template import Template

sys.path.insert(0, str(Path.cwd()))
from led_studio.server import REGISTRY_TEMPLATE
from homeassistant.core import HomeAssistant
from homeassistant.components.light import LightEntity, ColorMode
from homeassistant.setup import async_setup_component


async def smoke(root):
    shutil.copytree("custom_components", root / "custom_components")
    hass = HomeAssistant(str(root))
    loader.async_setup(hass)
    hass.config.skip_pip = True
    assert await bootstrap.async_from_config_dict({"light": {}, "frontend": {}}, hass)
    assert await async_setup_component(hass, "light", {})
    source = "light.test_color"
    calls = []

    class TestBulb(LightEntity):
        _attr_name = "Test Color"
        _attr_should_poll = False
        _attr_supported_color_modes = {ColorMode.RGB, ColorMode.COLOR_TEMP}
        _attr_color_mode = ColorMode.RGB
        _attr_is_on = True
        _attr_brightness = 150
        _attr_rgb_color = (14, 56, 70)
        _attr_min_color_temp_kelvin = 2200
        _attr_max_color_temp_kelvin = 6000

        async def async_turn_on(self, **params):
            calls.append(("turn_on", params))
            self._attr_is_on = True
            if "color_temp_kelvin" in params:
                self._attr_color_mode = ColorMode.COLOR_TEMP
                self._attr_color_temp_kelvin = params["color_temp_kelvin"]
            if "rgb_color" in params:
                self._attr_color_mode = ColorMode.RGB
                self._attr_rgb_color = params["rgb_color"]
            self.async_write_ha_state()

        async def async_turn_off(self, **params):
            self._attr_is_on = False
            self.async_write_ha_state()
            calls.append(("turn_off", params))

    bulb = TestBulb()
    await hass.data["light"].async_add_entities([bulb])
    assert bulb.entity_id == source
    first = await hass.config_entries.flow.async_init("led_studio", context={"source":"user"})
    assert first["step_id"] == "user" and not first["data_schema"].schema, first
    home = await hass.config_entries.flow.async_configure(first["flow_id"], {})
    assert home["type"] == "create_entry", home
    await hass.async_block_till_done()
    assert len(hass.states.async_all("light")) == 1
    from homeassistant.components import frontend
    assert "/led_studio_static/card.js" in hass.data[frontend.DATA_EXTRA_MODULE_URL].urls
    from homeassistant.helpers.storage import Store
    from custom_components.led_studio import DOMAIN
    from homeassistant.exceptions import ServiceValidationError

    async def card(key, **change):
        return await hass.services.async_call(DOMAIN, "control" if change else "describe",
            {"source":key, **change}, blocking=True, return_response=True)

    other = TestBulb()
    other._attr_name = "Second color"
    await hass.data["light"].async_add_entities([other])
    assert (await card(other.entity_id))["effects"] == []
    assert len(hass.states.async_all("light")) == 2
    assert not calls
    try:
        await card(other.entity_id, manual={"entity_id":source, "brightness_pct":20})
    except ServiceValidationError:
        pass
    else:
        raise AssertionError("Card accepted a second entity")
    again = await hass.config_entries.flow.async_init("led_studio", context={"source":"user"})
    assert (again["type"], again["reason"]) == ("abort", "already_configured"), again
    rendered = Template(REGISTRY_TEMPLATE, hass).async_render(parse_result=False)
    profiles = {row[0]:row for row in json.loads(rendered)}
    assert len(profiles[source]) == 9, profiles
    cycle = {"name":"Rainbow","interval_ms":1000,"period_ms":8000,
             "frames":[[i,0,30] for i in range(256)],"level":70}

    def entries():
        return hass.config_entries.async_entries(DOMAIN)

    async def old_setup(key):
        """An entry and a duplicate light, as created before version 0.4."""
        entry = ConfigEntry(version=1, minor_version=1, domain=DOMAIN, title="Old", source="user",
                            data={"source":key}, options={}, unique_id=key,
                            discovery_keys=MappingProxyType({}), subentries_data=None)
        await Store(hass, 1, f"{DOMAIN}.{entry.entry_id}").async_save(
            {"Studio · Legacy":dict(cycle, name="Legacy")})
        await hass.config_entries.async_add(entry)
        await hass.async_block_till_done()
        return entry

    # Next to a home-wide setup, an old one hands over its effects and goes away.
    await old_setup(source)
    assert entries() == [home["result"]]
    assert (await card(source))["effects"] == ["Studio · Legacy"]
    # The only setup becomes the home-wide one, and its duplicate light goes away.
    await hass.config_entries.async_remove(home["result"].entry_id)
    await hass.async_block_till_done()
    assert not hass.services.has_service(DOMAIN, "control")
    registry = er.async_get(hass)
    added = hass.config_entries.async_add

    async def add_with_duplicate(entry):
        hass.config_entries._entries[entry.entry_id] = entry
        registry.async_get_or_create("light", DOMAIN, entry.entry_id, config_entry=entry)
        assert er.async_entries_for_config_entry(registry, entry.entry_id)
        del hass.config_entries._entries[entry.entry_id]
        await added(entry)

    hass.config_entries.async_add = add_with_duplicate
    entry = await old_setup(other.entity_id)
    hass.config_entries.async_add = added
    assert entries() == [entry] and dict(entry.data) == {} and entry.unique_id == "home"
    assert not er.async_entries_for_config_entry(registry, entry.entry_id)
    assert len(hass.states.async_all("light")) == 2
    assert (await card(other.entity_id))["effects"] == ["Studio · Legacy"]
    assert (await card(source))["effects"] == ["Studio · Legacy"]
    assert not calls

    async def service(action, **data):
        await hass.services.async_call(DOMAIN, action, {"source":source, **data}, blocking=True)

    async def room():
        return await hass.services.async_call(DOMAIN, "room_frame",
            {"source":source,"params":{"rgb_color":[7,8,9],"brightness_pct":30}},
            blocking=True,return_response=True)

    await service("publish_effect", cycle=cycle)
    assert not calls
    assert (await card(source))["effects"] == ["Studio · Legacy", "Studio · Rainbow"]
    assert (await card(source, effect="Studio · Rainbow"))["mode"] == "Studio · Rainbow"
    assert list(calls[-1][1]["rgb_color"]) == [0,0,30]
    assert (await card(source, manual={"color_temp_kelvin":2700}))["mode"] == "Manual"
    assert calls[-1][1]["color_temp_kelvin"] == 2700
    # The room takes the light, and its effect returns when the room stops.
    await card(source, effect="Studio · Rainbow")
    assert (await room())["accepted"]
    assert list(calls[-1][1]["rgb_color"]) == [7,8,9]
    held = await card(source)
    assert (held["mode"], held["waiting"]) == ("Room", "Studio · Rainbow")
    await service("room_release")
    assert (await card(source))["mode"] == "Studio · Rainbow"
    assert list(calls[-1][1]["rgb_color"]) == [0,0,30]
    # Turning the light off anywhere in Home Assistant stops its effect.
    await hass.services.async_call("light","turn_off", {"entity_id":source}, blocking=True)
    await hass.async_block_till_done()
    assert (await card(source))["mode"] == "Manual"
    assert not bulb.is_on
    # Turning it off during the room keeps the effect from returning later.
    await card(source, effect="Studio · Rainbow")
    await room()
    await hass.services.async_call("light","turn_off", {"entity_id":source}, blocking=True)
    await hass.async_block_till_done()
    await service("room_release")
    assert (await card(source))["mode"] == "Manual"
    assert not bulb.is_on
    await service("remove_effect", name="Studio · Legacy")
    await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert (await card(source))["effects"] == ["Studio · Rainbow"]
    print("Core passed setup, upgrade, publish, playback, manual color, room handoff and reload")


async def run():
    with tempfile.TemporaryDirectory() as tmp:
        await smoke(Path(tmp))

if __name__ == "__main__":
    logging.basicConfig(level=logging.WARNING)
    asyncio.run(run())
