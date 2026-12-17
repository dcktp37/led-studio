"""Run inside the official HA container with an isolated configuration and a fake bulb."""
import asyncio
import logging
from pathlib import Path
import tempfile
import shutil

from homeassistant import config_entries, loader
from homeassistant.core import HomeAssistant
from homeassistant.setup import async_setup_component
from homeassistant.helpers import device_registry, entity_registry, area_registry


async def smoke(root):
    shutil.copytree("custom_components", root / "custom_components")
    hass = HomeAssistant(str(root))
    loader.async_setup(hass)
    hass.config.skip_pip = True
    hass.config_entries = config_entries.ConfigEntries(hass, {})
    await hass.config_entries.async_initialize()
    await area_registry.async_load(hass)
    await device_registry.async_load(hass)
    await entity_registry.async_load(hass)
    assert await async_setup_component(hass, "homeassistant", {})
    assert await async_setup_component(hass, "light", {})
    source = "light.test_color"
    hass.states.async_set(source, "on", {"friendly_name":"Shower", "supported_color_modes":["rgb", "color_temp"],
        "color_mode":"rgb","rgb_color":[14,56,70],"brightness":150,"min_color_temp_kelvin":2200,
        "max_color_temp_kelvin":6000})
    result = await hass.config_entries.flow.async_init(
        "led_studio", context={"source":"user"}, data={"source":source})
    assert result["type"] == "create_entry", result
    await hass.async_block_till_done()
    entity, = [state.entity_id for state in hass.states.async_all("light")
               if state.attributes.get("led_studio_source") == source]
    calls = []

    # Only replace the physical service after loading the actual integration.
    from custom_components.led_studio import DOMAIN
    dashboard = hass.data[DOMAIN][source]
    async def fake_send(action, params, context):
        calls.append((action, params))
    dashboard.controller.send = fake_send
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
    assert calls[-1][1]["rgb_color"] == [0,0,30]
    await use(color_temp_kelvin=2700)
    assert calls[-1][1]["color_temp_kelvin"] == 2700
    assert not (await room())["accepted"]
    await use(effect="Follow room")
    assert (await room())["accepted"]
    assert calls[-1][1]["rgb_color"] == [7,8,9]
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
