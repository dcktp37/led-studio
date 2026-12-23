import copy
import http.client
import json
import os
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

from led_studio import server as s


def row(name, mode, state="on"):
    return {"entity_id": "light." + name, "state": state, "attributes": {
            "friendly_name": "Fixture & <" + name + ">",
            "supported_color_modes": [mode], "min_color_temp_kelvin": 2800,
            "max_color_temp_kelvin": 5900}}


class FakeCore:
    """Home Assistant without the companion integration. Lights keep what they are sent."""
    def __init__(self):
        self.calls = []
        self.states = [row("wall", "xy"), row("lamp", "color_temp", "off"),
                       row("desk", "brightness"), row("porch", "onoff"),
                       row("missing", "rgb", "unavailable"),
                       {"entity_id": "sensor.motion", "state": "on"}]

    def light(self, entity):
        return next((r for r in self.states if r["entity_id"] == entity), None)

    def __call__(self, path, payload=None, timeout=7):
        if path == "states":
            return self.states
        if path == "template":
            return getattr(self, "models", [])
        if path.startswith("states/"):
            if light := self.light(path[7:]):
                return copy.deepcopy(light)
            raise s.Problem(404, "Home Assistant HTTP 404")
        if path.startswith("led_studio/"):
            raise s.Problem(404, "Home Assistant HTTP 404")
        self.calls.append((path, payload))
        light = self.light(payload["entity_id"])
        light["state"] = "off" if path.endswith("turn_off") else "on"
        for field, mode in (("rgb_color", "rgb"), ("color_temp_kelvin", "color_temp")):
            if field in payload:
                light["attributes"].update({field: payload[field], "color_mode": mode})


class AppTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.core = FakeCore()
        s.EVENTS.clear()
        self.app = s.Studio(self.root, self.core)

    def test_discovery(self):
        lights = self.app.lights()
        self.assertEqual([l["mode"] for l in lights], ["dim", "white", "rgb", "rgb"])
        self.assertFalse(lights[2]["available"])
        self.assertTrue(lights[1]["available"])
        self.assertEqual(self.core.calls, [])

    def test_network_sources(self):
        cases = [
            ("mqtt", "zigbee2mqtt_private", False, "Zigbee · Zigbee2MQTT"),
            ("mqtt", "private", False, "MQTT"),
            ("zha", "private", False, "Zigbee · ZHA"),
            ("zwave_js", "private", False, "Z-Wave JS"),
            ("matter", "private", False, "Matter"),
            ("light_ble", "private", False, "Bluetooth"),
            ("other", "private", True, "Bluetooth"),
            ("wled", "private", False, "WLED"),
            ("other", "private", False, "Home Assistant"),
            ("template", "private", False, None),
        ]
        for domain, identifier, ble, expected in cases:
            with self.subTest(domain=domain):
                self.core.models = [["light.wall", "Color strip", "", "private-id",
                                     [[domain, identifier]], "", domain, "Example",
                                     [["bluetooth", "private"]] if ble else [], "", False],
                                    ["light.desk", "", "", "", [], "", domain, "", [], "", False]]
                lights = {d["entity"]: d for d in self.app.lights(include_models=True)}
                self.assertEqual(lights["light.wall"].get("source"), expected)
                self.assertNotIn("source", lights["light.desk"])
                self.assertNotIn("private", json.dumps(lights))
                self.assertFalse(self.core.calls)

    def twins(self, *lights):
        """Discover lights given as name, integration, identifiers, connections, area, hidden."""
        self.core.states, self.core.models = [], []
        for i, (name, domain, ids, links, area, hidden) in enumerate(lights):
            state = row(f"l{i}", "rgb")
            state["attributes"]["friendly_name"] = name
            self.core.states.append(state)
            self.core.models.append([f"light.l{i}", "", "", f"device{i}", [[domain, v] for v in ids], "",
                                     domain, "", links, area, hidden])
        found = {d["entity"][6:]: d for d in self.app.lights(include_models=True)}
        self.assertNotIn("c8:47", json.dumps(found).lower())
        return {key: [t[6:] for t in d["twins"]] for key, d in found.items() if "twins" in d}

    def test_twins(self):
        mac, other = "C8:47:80:58:26:4B", "C8:47:80:58:26:4C"
        def light(name, domain, ids=(), links=(), area="", hidden=False):
            return name, domain, list(ids), list(links), area, hidden
        same = {"l0": ["l0", "l1"], "l1": ["l0", "l1"]}
        # The address matches, though names and notation differ.
        self.assertEqual(self.twins(light("A", "one", [mac]),
                                    light("B", "two", links=[["bluetooth", mac.lower().replace(":", "-")]])), same)
        self.assertEqual(self.twins(light("A", "one", [mac]), light("B", "two", [other])), {})
        self.assertEqual(self.twins(light("A", "one", ["00:00:00:00:00:00"]),
                                    light("B", "two", ["00:00:00:00:00:00"])), {})
        # Hubs do not report an address. A name is enough across integrations only.
        self.assertEqual(self.twins(light("TV  lights", "hue"), light("TV Lights", "hubitat")), same)
        # Cloud entries go last because they update slowly. No other source is preferred.
        self.assertEqual(self.twins(light("TV", "goveelife"), light("TV", "matter")),
                         {"l0": ["l1", "l0"], "l1": ["l1", "l0"]})
        self.assertEqual(self.twins(light("TV", "hubitat"), light("TV", "matter")), same)
        self.assertEqual(self.twins(light("TV", "hue"), light("TV", "hue")), {})
        self.assertEqual(self.twins(light("TV", "hue"), light("TV", "hue"), light("TV", "hubitat")), {})
        self.assertEqual(self.twins(light("TV", "hue", area="a"), light("TV", "hubitat", area="b")), {})
        self.assertEqual(self.twins(light("TV", "hue", area="a"), light("TV", "hubitat")), same)
        self.assertEqual(self.twins(light("TV", "template"), light("TV", "hubitat")), {})
        # A strip with several outputs on one address is not a duplicate of either.
        self.assertEqual(self.twins(light("A", "one", [mac]), light("B", "one", [mac]), light("C", "two", [mac])), {})
        self.assertEqual(self.twins(light("TV", "hue", hidden=True), light("TV", "hubitat")),
                         {"l0": ["l1", "l0"], "l1": ["l1", "l0"]})

    def test_groups_hidden_and_own_lights(self):
        def group(name, *members):
            light = row(name, "rgb")
            light["attributes"]["entity_id"] = ["light."+m for m in members]
            return light
        self.core.states = [row("bulb", "rgb", "unavailable"), row("secret", "rgb"), row("ours", "rgb"),
                            group("room", "bulb", "secret"), group("orphan", "disabled"), group("mix", "secret")]
        self.core.models = [["light."+key, "", "", "", [], "", domain, "", [], "", hidden]
                            for key, domain, hidden in (("secret", "hue", True), ("ours", "led_studio", False))]
        lights = {d["entity"][6:]: d for d in self.app.lights(include_models=True)}
        self.assertNotIn("ours", lights)
        self.assertTrue(lights["secret"]["hidden"])
        self.assertEqual({k: d["members"] for k, d in lights.items() if "members" in d}, {"room": ["light.bulb"]})

    def test_optional_models(self):
        self.core.models = [["light.wall", "Outdoor Wall Light", "H7075"],
                            ["light.porch", "Excluded", ""], [None, 42, {}]]
        self.core.states[1]["attributes"]["model"] = "H6076"
        lights = {d["entity"]: d for d in self.app.lights(include_models=True)}
        self.assertEqual(lights["light.wall"]["model"], "Outdoor Wall Light H7075")
        self.assertEqual(lights["light.lamp"]["model"], "H6076")
        self.assertNotIn("light.porch", lights)
        self.assertFalse(self.core.calls)

    def test_template_access_denied(self):
        def restricted(path, payload=None, timeout=7):
            if path == "template":
                raise s.Problem(502, "Home Assistant HTTP 403")
            return self.core(path, payload)
        self.app.ha = restricted
        self.assertEqual(self.app.lights(include_models=True), self.app.lights())

    def test_reported_color_modes(self):
        for mode in ("rgb", "rgbw", "rgbww", "hs", "xy"):
            for state in ("off", "on", "unavailable"):
                with self.subTest(mode=mode, state=state):
                    light = row("test", mode, state)
                    light["attributes"].update(supported_color_modes=["color_temp", mode],
                                               color_mode="color_temp")
                    d = s.parse_light(light)
                    self.assertEqual(d["mode"], "rgb")
                    self.assertEqual(d["color_modes"], [mode])
                    self.assertEqual(d["available"], state != "unavailable")

    def test_hide_switch_and_unknown(self):
        switch = row("rgb_strip", "onoff")
        switch["attributes"].update(rgb_color=[255, 0, 0], color_mode="rgb")
        self.core.states = [switch, {"entity_id": "light.empty", "state": "off"},
                            row("unknown", "unknown"), row("future", "new_type"),
                            row("rgb", "rgbw", "off"),
                            {"entity_id":"switch.color", "attributes":{"supported_color_modes":["rgb"]}}]
        lights = self.app.lights()
        self.assertEqual([d["entity"] for d in lights], ["light.rgb"])
        self.assertEqual(lights[0]["color_modes"], ["rgbw"])
        log = self.app.status()["events"][-1]
        self.assertEqual((log["color"], log["power_only"], log["unknown"]), (1, 1, 3))
        self.assertEqual(self.core.calls, [])

    def test_workspace(self):
        data = {"bindings": '{"14":"light.test"}', "ledScenesV1": "[]"}
        self.assertEqual(self.app.workspace({"rev": 0, "data": data}), {"rev": 1})
        fresh = s.Studio(self.root, self.core)
        self.assertEqual(fresh.workspace()["data"], data)
        with self.assertRaisesRegex(s.Problem, "Another editor"):
            fresh.workspace({"rev": 0, "data": {}})
        for doc in [{"token":"{}"}, {"ledScenesV1":"{}"}]:
            with self.assertRaises(s.Problem):
                fresh.workspace({"rev": 1, "data": doc})
        self.assertEqual(fresh.workspace()["data"], data)

    def test_error_redaction(self):
        with patch.dict(os.environ, SUPERVISOR_TOKEN="dummy_token"), patch("led_studio.common.HTTPConnection") as conn:
            conn.return_value.request.side_effect = OSError("dummy_token")
            with self.assertRaises(s.Problem):
                s.Studio(self.root).lights()
            self.assertNotIn("dummy_token", json.dumps(self.app.status()))
            self.assertIn("discovery_failed", json.dumps(self.app.status()))

    def test_ingress(self):
        server = s.ThreadingHTTPServer(("127.0.0.1", 0), s.Handler)
        server.studio = self.app
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)

        def status(path, data=None, headers=None):
            from contextlib import closing
            with closing(http.client.HTTPConnection(*server.server_address, timeout=3)) as con:
                con.request("POST" if data else "GET", path, data, headers or {})
                res = con.getresponse()
                res.read()
                return res.status

        self.assertEqual(status("/", headers={"X-Forwarded-For": s.INGRESS}), 403)
        with patch.object(s, "INGRESS", "127.0.0.1"):
            for route in ["/", "/api/workspace", "/api/lights", "/api/logs", "/api/playback", "/ha.js", "/layout.css"]:
                self.assertEqual(status(route), 200, route)
            self.assertEqual(status("/../server.py"), 404)
            self.assertEqual(status("/api/workspace", "{}"), 403)
            headers = {"X-LED-Studio":"1", "Content-Type":"application/json"}
            self.assertEqual(status("/api/workspace", "{", headers), 400)
            self.assertEqual(status("/api/workspace", '{"rev":0,"data":{}}', headers), 200)
            self.assertEqual(status("/api/apply", "{}", headers), 404)
            self.assertEqual(status("/api/playback", '{"action":"stop","id":"none"}', headers), 200)
            # Nothing may reach a light in preview.
            self.assertEqual(status("/api/test", '{"entity":"govee.1"}', headers), 403)

    def test_core_errors(self):
        for code, path, body, expected in [
                (404, "states/light.x", b"404: Not Found", (404, "Home Assistant HTTP 404")),
                (502, "led_studio/frame", b'{"message":"could not change the light: Offline"}',
                 (502, "Home Assistant could not change the light: Offline")),
                (400, "services/light/turn_on", b"400: Bad Request", (502, "Home Assistant HTTP 400")),
                (200, "states", b"<html>", (502, "Home Assistant unavailable: JSONDecodeError"))]:
            with self.subTest(path), patch.dict(os.environ, SUPERVISOR_TOKEN="t"), \
                    patch("led_studio.common.HTTPConnection") as conn:
                reply = conn.return_value.getresponse.return_value
                reply.status, reply.read.return_value = code, body
                with self.assertRaises(s.Problem) as caught:
                    s.core(path)
                self.assertEqual((caught.exception.code, caught.exception.msg), expected)
