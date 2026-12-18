import http.client
import json
import logging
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
    def __init__(self):
        self.calls = []
        self.states = [row("wall", "xy"), row("lamp", "color_temp", "off"),
                       row("desk", "brightness"), row("porch", "onoff"),
                       row("missing", "rgb", "unavailable"),
                       {"entity_id": "sensor.motion", "state": "on"}]

    def __call__(self, path, payload=None):
        if path == "services":
            return getattr(self, "services", [])
        if path == "states":
            return self.states
        if path == "template":
            return getattr(self, "models", [])
        self.calls.append((path, payload))
        if payload.get("entity_id") == "light.porch":
            raise s.Problem(502, "Home Assistant HTTP 500")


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
                                     [[domain, identifier]], "", domain, "Example", ble],
                                    ["light.desk", "", "", "", [], "", domain, "", False]]
                lights = {d["entity"]: d for d in self.app.lights(include_models=True)}
                self.assertEqual(lights["light.wall"].get("source"), expected)
                self.assertNotIn("source", lights["light.desk"])
                self.assertNotIn("private", json.dumps(lights))
                self.assertFalse(self.core.calls)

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
        def restricted(path, payload=None):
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

    def test_legacy_targets_are_separate_from_discovery(self):
        self.app.preview = False
        self.core.states.extend([row("old_switch", "onoff"), row("no_modes", "unknown")])
        visible = {light["entity"] for light in self.app.lights()}
        self.assertFalse(visible & {"light.old_switch", "light.no_modes"})
        result = self.app.apply({"targets":[{"entity":"light.old_switch","level":90},
                                            {"entity":"light.no_modes","level":90}]})
        self.assertEqual(self.core.calls, [("services/light/turn_on", {"entity_id":"light.old_switch"})])
        self.assertEqual(sum("error" in r for r in result["results"]), 1)

    def test_default_preview(self):
        with self.assertRaisesRegex(s.Problem, "Preview only"):
            self.app.apply({"targets": [{"entity": "light.porch", "level": 50}]})
        self.assertFalse(self.core.calls)

    def test_batch_validation(self):
        self.app.preview = False
        target = {"entity": "light.desk", "level": 40}
        for bad in [target, {"entity": "switch.test"}, {"entity": "light.all"},
                    {"entity": "light.wall", "level": 90, "rgb": [256, 2, 3]},
                    {"entity": "light.porch", "level": True}]:
            with self.assertRaises(s.Problem):
                self.app.apply({"targets": [target, bad]})
        self.assertFalse(self.core.calls)

    def test_apply(self):
        (self.root / "options.json").write_text('{"preview_only":false,"log_level":"debug"}')
        app = s.Studio(self.root, self.core)
        body = {"targets": [{"entity": "light.wall", "level": 30, "rgb": [255, 80, 0]},
                            {"entity": "light.lamp", "level": 55, "kelvin": 7200},
                            {"entity": "light.porch", "level": 30},
                            {"entity": "light.desk", "level": 0},
                            {"entity": "light.missing", "level": 100}]}
        result = app.apply(body)
        self.assertEqual(sum("error" in r for r in result["results"]), 2)
        self.assertEqual(len(self.core.calls), 4)
        self.assertEqual(self.core.calls[0][1]["rgb_color"], [255, 80, 0])
        self.assertEqual(self.core.calls[1][1]["color_temp_kelvin"], 5900)
        self.assertEqual(self.core.calls[2][1], {"entity_id": "light.porch"})
        self.assertEqual(self.core.calls[3], ("services/light/turn_off", {"entity_id": "light.desk"}))
        self.assertIn("service_accepted", [r["event"] for r in app.status()["events"]])
        with self.assertRaisesRegex(s.Problem, "Wait"):
            app.apply(body)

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
        with patch.dict(s.os.environ, SUPERVISOR_TOKEN="dummy_token"), patch.object(s, "HTTPConnection") as conn:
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
            for route in ["/", "/api/workspace", "/api/lights", "/api/logs", "/ha.js", "/layout.css"]:
                self.assertEqual(status(route), 200, route)
            self.assertEqual(status("/../server.py"), 404)
            self.assertEqual(status("/api/workspace", "{}"), 403)
            headers = {"X-LED-Studio":"1", "Content-Type":"application/json"}
            self.assertEqual(status("/api/workspace", "{", headers), 400)
            self.assertEqual(status("/api/workspace", '{"rev":0,"data":{}}', headers), 200)
            self.assertEqual(status("/api/apply", "{}", headers), 403)
