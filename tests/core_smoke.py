"""Run the app and its integration together, in a real Home Assistant with fake bulbs."""
import asyncio
from http.client import HTTPConnection
import json
import logging
import os
from pathlib import Path
import shutil
import sys
import tempfile
import time
from types import MappingProxyType
from unittest.mock import patch

from homeassistant import bootstrap, loader
from homeassistant.auth.const import GROUP_ID_ADMIN, GROUP_ID_USER
from homeassistant.components import frontend
from homeassistant.components.light import ColorMode, LightEntity, LightEntityFeature
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry, entity_registry as er
from homeassistant.setup import async_setup_component

sys.path.insert(0, str(Path.cwd()))
from led_studio import common, server

PORT = 18123
A, B, C = "light.a", "light.b", "light.c"
RED, GREEN, BLUE = [255, 0, 0], [0, 255, 0], [0, 0, 255]


class Bulb(LightEntity):
    _attr_should_poll = False
    _attr_supported_color_modes = {ColorMode.RGB, ColorMode.COLOR_TEMP}
    _attr_supported_features = LightEntityFeature.TRANSITION
    _attr_color_mode = ColorMode.RGB
    _attr_is_on = True
    _attr_brightness = 150
    _attr_rgb_color = (14, 56, 70)

    def __init__(self, name):
        self._attr_name = self._attr_unique_id = name
        self.calls = []

    async def async_turn_on(self, **params):
        self.calls.append(params)
        self._attr_is_on = True
        self._attr_brightness = params.get("brightness", self.brightness)
        if "color_temp_kelvin" in params:
            self._attr_color_mode = ColorMode.COLOR_TEMP
            self._attr_color_temp_kelvin = params["color_temp_kelvin"]
        if "rgb_color" in params:
            self._attr_color_mode = ColorMode.RGB
            self._attr_rgb_color = params["rgb_color"]
        self.async_write_ha_state()

    async def async_turn_off(self, **params):
        self.calls.append("off")
        self._attr_is_on = False
        self.async_write_ha_state()


class Direct(HTTPConnection):
    """Reach Home Assistant without a Supervisor in between."""
    def __init__(self, host, timeout):
        super().__init__("127.0.0.1", PORT, timeout=timeout)

    def request(self, method, url, body=None, headers={}):
        super().request(method, url.removeprefix("/core"), body, headers)


async def wait(check, seconds=6):
    end = time.monotonic() + seconds
    while not check():
        if time.monotonic() > end:
            raise AssertionError("Timed out")
        await asyncio.sleep(.02)


def fixed(entity, color=RED):
    return dict(entity=entity, level=50, frames=[color])


def moving(entity):
    return dict(entity=entity, level=50, frames=[[i, 0, 200] for i in range(256)])


def design(key, name, kind, *targets):
    return dict(id=key, name=name, kind=kind, plan=dict(period_ms=8500, targets=list(targets)))


async def smoke(root):
    shutil.copytree("custom_components", root / "custom_components")
    hass = HomeAssistant(str(root))
    loader.async_setup(hass)
    hass.config.skip_pip = True
    config = {"light": {}, "frontend": {}, "http": {"server_port": PORT, "server_host": "127.0.0.1"}}
    assert await bootstrap.async_from_config_dict(config, hass)
    assert await async_setup_component(hass, "light", {})
    bulbs = {f"light.{name}": Bulb(name) for name in "abc"}
    # A platform gives the bulbs registry entries, so that areas can target them.
    from homeassistant.helpers.entity_platform import EntityPlatform
    from datetime import timedelta
    platform = EntityPlatform(hass=hass, logger=logging.getLogger("bulbs"), domain="light", platform_name="fake",
                              platform=None, scan_interval=timedelta(seconds=60), entity_namespace=None)
    platform.async_prepare()
    await platform.async_add_entities(list(bulbs.values()))
    registry = er.async_get(hass)
    room = area_registry.async_get(hass).async_create("Den")
    registry.async_update_entity(C, area_id=room.id)
    await hass.async_start()

    async def token(name, group):
        user = await hass.auth.async_create_system_user(name, group_ids=[group])
        return hass.auth.async_create_access_token(await hass.auth.async_create_refresh_token(user))

    os.environ["SUPERVISOR_TOKEN"] = await token("Supervisor", GROUP_ID_ADMIN)
    (root / "data").mkdir()
    (root / "data/options.json").write_text('{"preview_only": false}')
    app = None

    def off(call, *args, **kwargs):
        return hass.async_add_executor_job(lambda: call(*args, **kwargs))

    async def open_app():
        nonlocal app
        app = await off(server.Studio, root / "data")
        await off(app.begin)

    def switches():
        return {s.attributes["friendly_name"].removeprefix("LED Studio "): s.state
                for s in hass.states.async_all("switch")}

    async def service(domain, action, **data):
        await hass.services.async_call(domain, action, data, blocking=True)

    async def play(body):
        await off(app.playback, dict(body, action="start"))

    async def stop(key):
        await off(app.playback, dict(action="stop", id=key))
        await wait(lambda: not app.player.status()["tracks"])

    def color(entity):
        return list(bulbs[entity].rgb_color)

    def active():
        return [run["id"] for run in app.player.status()["active"]]

    # The app works before the integration is set up.
    await open_app()
    lights = {d["entity"]: d for d in await off(app.lights, include_models=True)}
    assert lights.keys() == bulbs.keys() and lights[A]["transition"], lights
    await play(design("draft", "Draft", "room", fixed(A), fixed(B)))
    await wait(lambda: color(A) == color(B) == RED)
    await stop("draft")
    assert color(A) == color(B) == [14, 56, 70] and bulbs[A].brightness == 150
    assert app.link.companion is None

    async def add_old(source):
        """An entry and a duplicate light, as created before version 0.4."""
        entry = ConfigEntry(version=1, minor_version=1, domain="led_studio", title="Old", source="user",
                            data={"source": source}, options={}, unique_id=source,
                            discovery_keys=MappingProxyType({}), subentries_data=None)
        hass.config_entries._entries[entry.entry_id] = entry
        registry.async_get_or_create("light", "led_studio", entry.entry_id, config_entry=entry)
        del hass.config_entries._entries[entry.entry_id]
        await hass.config_entries.async_add(entry)
        await hass.async_block_till_done()

    # The first old entry becomes the only setup. Others go away.
    await add_old(A)
    await add_old(B)
    entry, = hass.config_entries.async_entries("led_studio")
    assert dict(entry.data) == {} and entry.unique_id == "home"
    assert not er.async_entries_for_config_entry(registry, entry.entry_id)
    again = await hass.config_entries.flow.async_init("led_studio", context={"source": "user"})
    assert (again["type"], again["reason"]) == ("abort", "already_configured"), again
    await hass.config_entries.async_remove(entry.entry_id)
    first = await hass.config_entries.flow.async_init("led_studio", context={"source": "user"})
    entry = (await hass.config_entries.flow.async_configure(first["flow_id"], {}))["result"]
    await hass.async_block_till_done()
    assert "/led_studio_static/card.js" in hass.data[frontend.DATA_EXTRA_MODULE_URL].urls
    await wait(lambda: app.link.companion, 15)

    # Only an administrator, such as the Supervisor, can use the connection.
    admin = os.environ["SUPERVISOR_TOKEN"]
    os.environ["SUPERVISOR_TOKEN"] = await token("Guest", GROUP_ID_USER)
    try:
        await off(common.core, "led_studio/frame", dict(entity=A, service="turn_on", data={}))
    except common.Problem as exc:
        assert exc.code == 502, exc.code
    else:
        raise AssertionError("A regular user could use the connection")
    finally:
        os.environ["SUPERVISOR_TOKEN"] = admin

    # Saved designs become switches. Renaming keeps the entity.
    glow = design("glow", "Glow", "effect", fixed(A, GREEN))
    await off(app.items, dict(glow, hash="1"))
    await off(app.items, dict(design("den", "Den", "room", moving(A), moving(B)), hash="1"))
    await wait(lambda: switches() == {"Glow": "off", "Den": "off"})
    state = hass.states.get("switch.led_studio_glow")
    assert state.attributes["led_studio"] == "effect" and state.attributes["lights"] == [A], state
    await off(app.items, dict(glow, name="Shine", hash="2"))
    await wait(lambda: switches() == {"Shine": "off", "Den": "off"})
    shine, den = "switch.led_studio_glow", "switch.led_studio_den"

    # An effect waits under the room and returns after it.
    await service("switch", "turn_on", entity_id=shine)
    assert hass.states.get(shine).state == "on"
    await wait(lambda: color(A) == GREEN)
    await service("switch", "turn_on", entity_id=den)
    await wait(lambda: color(B)[2] == 200 and color(A)[2] == 200)
    await wait(lambda: len(bulbs[A].calls) > 5)
    assert switches() == {"Shine": "on", "Den": "on"}
    # A room takes its lights back.
    await service("light", "turn_off", entity_id=B)
    await wait(lambda: bulbs[B].is_on)
    assert "den" in active()
    await service("switch", "turn_off", entity_id=den)
    await wait(lambda: color(A) == GREEN and color(B) == [14, 56, 70])
    await service("switch", "turn_off", entity_id=shine)
    await wait(lambda: not bulbs[A].is_on)
    assert switches() == {"Shine": "off", "Den": "off"}

    # Anything else that changes the light stops an effect, and wins.
    both = design("both", "Both", "effect", moving(A), moving(C))
    await off(app.items, dict(both, hash="1"))
    for name, data in [("turn_on", dict(entity_id=A, rgb_color=BLUE)), ("turn_off", dict(entity_id=[A, B])),
                       ("toggle", dict(entity_id=f"{A}, {B}")), ("turn_on", dict(entity_id=A, color_temp_kelvin=3000)),
                       ("turn_off", dict(entity_id="all")), ("turn_off", dict(area_id=room.id))]:
        await service("light", "turn_on", entity_id=[A, B, C], rgb_color=[14, 56, 70], brightness=150)
        await play(both)
        await wait(lambda: color(A)[2] == color(C)[2] == 200)
        await wait(lambda: len(hass.data["led_studio"].lights) == 2)
        await service("light", "turn_on", entity_id=A)  # This changes nothing.
        await asyncio.sleep(.1)
        assert active() == ["both"], (name, data)
        await service("light", name, **data)
        kept = {k: (b.is_on, b.color_mode, b.rgb_color) for k, b in bulbs.items()}
        await wait(lambda: not app.player.status()["tracks"])
        assert not active()
        touched = {A, C} if data.get("entity_id") == "all" else {C} if "area_id" in data else {A}
        for key in (A, C):
            bulb = bulbs[key]
            if key in touched:
                assert (bulb.is_on, bulb.color_mode, bulb.rgb_color) == kept[key], (name, data, key)
            else:
                assert not bulb.is_on, (name, data, key)
        await wait(lambda: not hass.data["led_studio"].commands and switches()["Both"] == "off")

    # Turned off at the wall. Just after the start this may only be an old report.
    await service("light", "turn_on", entity_id=[A, C], rgb_color=[14, 56, 70])
    await play(both)
    await wait(lambda: A in hass.data["led_studio"].lights and color(A)[2] == 200)
    hub = hass.data["led_studio"]
    hub.lights[A]["since"] -= 60
    bulbs[A]._attr_is_on = False
    bulbs[A].async_write_ha_state()
    await wait(lambda: not app.player.status()["tracks"])
    assert not bulbs[A].is_on and not bulbs[C].is_on

    # The same for a light that is driven over LAN, as reported by its other integration.
    key, sent = "govee.0123456789abcdef", []
    app.lan.devices = {key: dict(entity=key, lanId="1", ip="10.0.0.2", model="H7075", name="Wall", mode="rgb",
                                  status=dict(on=True, color=[255, 200, 150]))}
    app.lan.last = float("inf")
    with patch.object(server.govee, "transmit", lambda ip, raw: sent.append(json.loads(raw)["msg"])):
        await service("light", "turn_on", entity_id=A)
        await play(design("lan", "Lan", "effect", dict(moving(key), alias=A)))
        await wait(lambda: hub.lights.get(A, {}).get("key") == key and len(sent) > 5)
        for age, ends in [(30, False), (60, True)]:
            hub.lights[A]["since"] = time.monotonic() - age - 1
            for on in (True, False):
                bulbs[A]._attr_is_on = on
                bulbs[A].async_write_ha_state()
            if ends:
                await wait(lambda: not app.player.status()["tracks"])
            else:
                await asyncio.sleep(.2)
                assert active() == ["lan"]
        # The app must not light it again.
        assert not app.player.baselines
        assert sent[-1]["cmd"] == "colorwc" and sent[-1]["data"]["color"]["b"] == 200, sent[-1]
        # Turned off in LED Studio, it does not go back to white.
        await play(design("lan", "Lan", "effect", dict(moving(key), alias=A)))
        await wait(lambda: app.player.baselines and len(sent) > 5)
        sent.clear()
        await stop("lan")
        assert sent[-1] == dict(cmd="turn", data=dict(value=0)), sent[-1]
        assert not any(m["data"].get("color") == dict(r=255, g=200, b=150) for m in sent)
    app.lan.devices = {}

    # Both sides restart while something is on.
    await service("light", "turn_on", entity_id=[A, C], rgb_color=[14, 56, 70])
    await service("switch", "turn_on", entity_id="switch.led_studio_both")
    await wait(lambda: color(A)[2] == 200 and hub.lights)
    await hass.config_entries.async_reload(entry.entry_id)
    await wait(lambda: switches().get("Both") == "on", 20)
    await off(app.close)
    await wait(lambda: set(switches().values()) == {"unavailable"})
    try:
        await service("switch", "turn_off", entity_id="switch.led_studio_both")
        assert not hub.commands
    except Exception as exc:
        assert type(exc).__name__ == "HomeAssistantError", exc
    assert color(A)[2] == 200
    await open_app()
    await wait(lambda: switches()["Both"] == "on")
    await service("switch", "turn_off", entity_id="switch.led_studio_both")
    await wait(lambda: not bulbs[A].is_on and not bulbs[C].is_on)

    # A crash is noticed after a while.
    hub.expired(None)
    assert set(switches().values()) == {"unavailable"}
    await off(app.items, dict(remove=True, id="both"))
    await wait(lambda: switches() == {"Shine": "off", "Den": "off"})
    assert not registry.async_get("switch.led_studio_both")

    # Removing the integration leaves the app playing on its own.
    await service("light", "turn_on", entity_id=A, rgb_color=[14, 56, 70])
    await play(design("draft", "Draft", "room", moving(A)))
    await wait(lambda: color(A)[2] == 200)
    await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert not hass.states.async_all("switch") and not hub.unsubscribe
    seen = len(bulbs[A].calls)
    await wait(lambda: len(bulbs[A].calls) > seen + 2)
    assert app.link.companion is None
    await stop("draft")
    assert color(A) == [14, 56, 70]
    await off(app.close)
    await hass.async_stop(force=True)
    print("Core passed setup, upgrade, switches, rooms, effects, outside changes and restarts")


async def run():
    with tempfile.TemporaryDirectory() as tmp, patch.object(common, "HTTPConnection", Direct):
        await smoke(Path(tmp))

if __name__ == "__main__":
    logging.basicConfig(level=logging.WARNING)
    asyncio.run(run())
