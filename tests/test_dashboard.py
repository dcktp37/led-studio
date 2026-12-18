"""Exercise the dashboard controller with virtual time and a simulated HA service."""
import asyncio
import importlib.util
from pathlib import Path
import tempfile
import unittest

from test_server import FakeCore, row, s
from test_playback import track, request

# The clock and handoff run without a Home Assistant installation.
path = Path(__file__).parents[1] / "custom_components/led_studio/cycle.py"
spec = importlib.util.spec_from_file_location("cycle", path)
cycle = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cycle)


def rainbow():
    return dict(name="Rainbow", period_ms=8500, interval_ms=500,
                level=65, frames=track()["frames"])


def mirror():
    state = row("shower_dashboard", "rgb")
    state["attributes"]["led_studio_source"] = "light.wall"
    return state


class HandoffTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.now = 0
        self.sent = []
        self.pending = []

        async def send(action, params, context):
            self.sent.append((action, params))

        def schedule(delay, tick):
            self.pending.append(tick)
            return lambda: self.pending.remove(tick) if tick in self.pending else None

        self.player = cycle.Controller(send, lambda: None, schedule, lambda: self.now)
        self.effect = rainbow()

    async def test_warm_white_stays_until_follow(self):
        controller = self.player
        await controller.select(cycle.validate(self.effect), None, cycle=self.effect)
        self.assertEqual(self.sent[-1][1]["rgb_color"], [0, 0, 200])
        self.now = 4.25
        await self.pending.pop()(None)
        self.assertEqual(self.sent[-1][1]["rgb_color"], [128, 0, 200])
        stale_tick = self.pending[0]
        manual = ("turn_on", {"color_temp_kelvin": 2700})
        await controller.select(cycle.MANUAL, None, manual=manual)
        self.assertEqual(self.pending, [])
        await stale_tick(None)
        self.assertFalse(await controller.room({"rgb_color": [1, 0, 0]}, None))
        self.assertEqual(self.sent[-1], manual)
        await controller.select(cycle.FOLLOW, None)
        self.assertEqual(len(self.sent), 3)
        latest = {"rgb_color": [99, 33, 55]}
        self.assertTrue(await controller.room(latest, None))
        self.assertEqual(self.sent[-1], ("turn_on", latest))

    async def test_off_waits_for_in_flight_frame(self):
        entered, finish = asyncio.Event(), asyncio.Event()
        original = self.player.send

        async def slow(*args):
            entered.set()
            await finish.wait()
            await original(*args)

        self.player.send = slow
        play = asyncio.create_task(self.player.select("Rainbow", None, cycle=self.effect))
        await entered.wait()
        off = asyncio.create_task(self.player.select(cycle.MANUAL, None, manual=("turn_off", {})))
        await asyncio.sleep(0)
        self.assertFalse(off.done())
        finish.set()
        await asyncio.gather(play, off)
        self.assertEqual(self.sent[-1], ("turn_off", {}))
        self.assertFalse(self.pending)
        self.assertFalse(await self.player.room({}, None))

    async def test_independent_effect_blocks_room_and_unload_cancels(self):
        await self.player.select("Rainbow", None, cycle=self.effect)
        self.assertFalse(await self.player.room({}, None))
        await self.player.close()
        self.assertFalse(self.pending)
        self.assertEqual(len(self.sent), 1)

    async def test_timer_resets_on_second_manual_change(self):
        ctrl = self.player
        await ctrl.room({}, None, rule="15")
        await ctrl.outside("turn_on")
        self.now = 899
        self.assertEqual(ctrl.remaining(), 1)
        self.assertFalse(await ctrl.room({}, None, rule="15"))
        await ctrl.outside("turn_on")
        self.now = 900
        self.assertFalse(await ctrl.room({}, None))
        self.now = 1800
        self.assertTrue(await ctrl.room({}, None))

    async def test_power_and_scene_rejoin_rules(self):
        ctrl = self.player
        await ctrl.room({}, None, rule="power")
        await ctrl.outside("turn_off")
        self.assertFalse(await ctrl.room({}, None, rule="power"))
        await ctrl.outside("turn_on")
        self.assertTrue(await ctrl.room({}, None, scene="one", rule="next"))
        await ctrl.outside("turn_on")
        self.assertFalse(await ctrl.room({}, None, scene="one", rule="next"))
        self.assertTrue(await ctrl.room({}, None, scene="two", rule="always"))
        await ctrl.outside("turn_off")
        self.assertFalse(await ctrl.room({}, None, scene="three", rule="always"))
        await ctrl.select(cycle.MANUAL, None)
        self.assertFalse(await ctrl.room({}, None, rule="always"))

    async def test_bad_publication(self):
        for bad in ({"name": ""}, {"interval_ms": 50}, {"frames": [[1000, 0, 0]] * 256},
                    {"level": True}, {"period_ms": 0}, {"entity_id": "light.other"}):
            with self.assertRaises(ValueError):
                cycle.validate({**self.effect, **bad})


class DashboardTest(unittest.TestCase):
    def setUp(self):
        self.ha = FakeCore()
        self.ha.states.append(mirror())
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.app = s.Studio(Path(tmp.name), self.ha)
        self.body = dict(target=track(), name="Rainbow", period_ms=8500)

    def test_home_wide_control_without_mirrors(self):
        self.ha.states.pop()
        self.ha.services = [{"domain":"led_studio","services":dict.fromkeys(
            ("control","describe","room_frame","publish_effect"))}]
        self.ha.states.append(row("new", "rgbw", "off"))
        devices = self.app.targets_for([track()])
        self.assertEqual(devices["light.wall"]["dashboard"], "light.wall")
        self.assertEqual(devices["light.new"]["dashboard"], "light.new")
        self.assertNotIn("dashboard", devices["light.lamp"])
        self.assertFalse(self.ha.calls)
        self.app.preview = False
        self.app.publish(self.body)
        self.assertEqual(self.ha.calls[-1][1]["source"], "light.wall")
        self.app.apply({"targets":[{"entity":"light.new","level":60,"rgb":[10,20,30]}]})
        self.assertEqual(self.ha.calls[-1], ("services/led_studio/control",
            {"source":"light.new", "manual":{"brightness_pct":60,"rgb_color":[10,20,30]}}))
        self.app.player = s.Playback(self.ha, *s.compile_tracks(request(track()), devices), devices=devices)
        self.app.playback({"action":"release","entity":"light.wall"})
        self.assertEqual(self.ha.calls[-1], ("services/led_studio/control",
            {"source":"light.wall","effect":"Manual"}))

    def test_publish_only_and_no_discovery_loop(self):
        lights = {d["entity"]: d for d in self.app.lights()}
        self.assertNotIn("light.shower_dashboard", lights)
        self.assertEqual(lights["light.wall"]["dashboard"], "light.shower_dashboard")
        with self.assertRaises(s.Problem):
            self.app.publish(self.body)
        self.app.preview = False
        for target in [track("lamp"), track("shower_dashboard"), track(interval=50),
                       dict(track(), frames=[[]]), dict(track(), entity="govee.1234")]:
            with self.assertRaises(s.Problem):
                self.app.publish({**self.body, "target": target})
        self.assertFalse(self.ha.calls)
        self.app.publish(self.body)
        self.assertEqual(len(self.ha.calls), 1)
        path, payload = self.ha.calls[0]
        self.assertEqual(path, "services/led_studio/publish_effect")
        self.assertEqual(payload["source"], "light.wall")
        self.assertEqual(cycle.validate(payload["cycle"]), "Studio · Rainbow")

    def test_apply_uses_dashboard_for_manual_handoff(self):
        self.app.preview = False
        self.app.apply({"targets": [{"entity": "light.wall", "level": 0}]})
        self.assertEqual(self.ha.calls, [("services/light/turn_off",
                                       {"entity_id": "light.shower_dashboard"})])

    def test_explicit_handoff_is_scoped_to_active_mirror(self):
        devices = self.app.targets_for([track()])
        self.app.preview = False
        self.app.player = s.Playback(self.ha, *s.compile_tracks(request(track()), devices), devices=devices)
        with self.assertRaises(s.Problem):
            self.app.playback({"action": "release", "entity": "light.lamp"})
        self.app.playback({"action": "release", "entity": "light.wall"})
        self.assertEqual(self.ha.calls[-1][1], {"entity_id":"light.shower_dashboard","effect":"Manual"})
        self.app.player.stats["light.wall"]["state"] = "overridden"
        self.app.playback({"action": "resume", "entity": "light.wall"})
        self.assertEqual(self.ha.calls[-1][1]["effect"], "Follow room")
        self.app.playback({"action":"stop"})
        with self.assertRaises(s.Problem):
            self.app.playback({"action":"resume","entity":"light.wall"})

    def test_room_held_then_resumes_current_phase(self):
        from unittest.mock import patch
        clock = [0]
        calls = []
        def frame(path, data):
            self.assertEqual(path, "services/led_studio/room_frame?return_response")
            self.assertNotIn("entity_id", data["params"])
            calls.append(data["params"]["rgb_color"][0])
            return {"service_response": {"accepted": len(calls) > 2}}

        devices = self.app.targets_for([track()])
        with patch.object(s.time, "monotonic", lambda: clock[0]):
            player = s.Playback(frame, *s.compile_tracks(request(track()), devices), devices=devices)
            def advance(dt):
                clock[0] += dt
                if len(calls) == 2:
                    self.assertEqual(player.status()["tracks"][0]["state"], "overridden")
            player.cancel.wait = advance
            player.worker("light.wall")
        self.assertEqual(calls[:3], [0, 15, 30])
        self.assertEqual(player.status()["tracks"][0]["accepted"], len(calls)-2)
