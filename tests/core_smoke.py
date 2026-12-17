"""Run inside the official HA container with an isolated configuration and a fake bulb."""
import asyncio
import logging
import json
import sys
from pathlib import Path
import tempfile
import shutil

from homeassistant import bootstrap, loader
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
    assert await bootstrap.async_from_config_dict({"light": {}}, hass)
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
    result = await hass.config_entries.flow.async_init(
        "led_studio", context={"source":"user"}, data={"source":source})
    assert result["type"] == "create_entry", result
    await hass.async_block_till_done()
    entity, = [state.entity_id for state in hass.states.async_all("light")
               if state.attributes.get("led_studio_source") == source]
    rendered = Template(REGISTRY_TEMPLATE, hass).async_render(parse_result=False)
    profiles = {row[0]:row for row in json.loads(rendered)}
    assert len(profiles[source]) == 9 and profiles[entity][6] == "led_studio", profiles
    from custom_components.led_studio import DOMAIN
    cycle = {"name":"Rainbow","interval_ms":1000,"period_ms":8000,
             "frames":[[i,0,30] for i in range(256)],"level":70}
    await hass.services.async_call(DOMAIN, "publish_effect",
        {"source":source,"cycle":cycle}, blocking=True)
    assert not calls
    assert "Studio · Rainbow" in hass.states.get(entity).attributes["effect_list"]
    async def use(**params):
        await hass.services.async_call("light","turn_on", {"entity_id":entity,**params}, blocking=True)
    async def room():
        return await hass.services.async_call(DOMAIN, "room_frame",
            {"source":source,"params":{"rgb_color":[7,8,9],"brightness_pct":30}},
            blocking=True,return_response=True)
    await use(effect="Studio · Rainbow")
    assert list(calls[-1][1]["rgb_color"]) == [0,0,30]
    await hass.async_block_till_done()
    assert hass.states.get(entity).attributes["effect"] == "Studio · Rainbow"
    await use(color_temp_kelvin=2700)
    assert calls[-1][1]["color_temp_kelvin"] == 2700
    assert not (await room())["accepted"]
    await use(effect="Follow room")
    assert (await room())["accepted"]
    assert list(calls[-1][1]["rgb_color"]) == [7,8,9]
    await hass.async_block_till_done()
    assert (await room())["accepted"]
    await hass.services.async_call("light","turn_off", {"entity_id":source}, blocking=True)
    await hass.async_block_till_done()
    assert not (await room())["accepted"]
    assert not bulb.is_on
    await hass.config_entries.async_reload(result["result"].entry_id)
    await hass.async_block_till_done()
    assert "Studio · Rainbow" in hass.states.get(entity).attributes["effect_list"]
    print("Core passed dashboard setup, publish, playback, warm white, resume and reload")

async def run():
    with tempfile.TemporaryDirectory() as tmp:
        await smoke(Path(tmp))

if __name__ == "__main__":
    logging.basicConfig(level=logging.WARNING)
    asyncio.run(run())
