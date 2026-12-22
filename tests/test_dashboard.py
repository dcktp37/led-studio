"""Exercise the companion controller with virtual time and a simulated HA service."""
import asyncio
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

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


COMPANION = ("publish_effect", "remove_effect", "control", "describe", "room_frame", "room_release")
RED = {"rgb_color": [255, 0, 0], "brightness_pct": 40}


class HandoffTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.now = 0
        self.sent = []
        self.pending = []

        async def send(action, params, context):
            self.sent.append((action, params))

        def schedule(delay, tick):
            job = (delay, tick)
            self.pending.append(job)
            return lambda: self.pending.remove(job) if job in self.pending else None

        self.player = cycle.Controller(send, schedule, lambda: self.now)
        self.effect = rainbow()
        self.name = cycle.validate(self.effect)

    def color(self):
        return self.sent[-1][1]["rgb_color"]

    async def fire(self):
        delay, tick = self.pending.pop()
        self.now += delay
        await tick(None)

    async def test_effect_follows_the_clock_and_stops_for_a_manual_color(self):
        await self.player.play(self.name, self.effect, None)
        self.assertEqual(self.color(), [0, 0, 200])
        self.now = 3.75
        await self.fire()
        self.assertEqual(self.color(), [128, 0, 200])
        stale = self.pending[0][1]
        manual = ("turn_on", {"color_temp_kelvin": 2700})
        await self.player.manual(*manual, None)
        self.assertFalse(self.pending)
        await stale(None)
        self.assertEqual(self.sent[-1], manual)
        self.assertEqual(self.player.mode, cycle.MANUAL)

    async def test_room_takes_over_and_the_effect_returns(self):
        await self.player.play(self.name, self.effect, None)
        self.assertTrue(await self.player.room(RED, None))
        self.assertEqual((self.player.mode, self.player.waiting), (cycle.ROOM, self.name))
        self.assertEqual(self.sent[-1], ("turn_on", RED))
        self.assertEqual([delay for delay, _ in self.pending], [cycle.LEASE])
        self.assertTrue(await self.player.room(RED, None))
        self.assertEqual(len(self.pending), 1)
        await self.player.release()
        self.assertEqual((self.player.mode, self.player.waiting), (self.name, None))
        self.assertEqual(self.color(), [0, 0, 200])
        self.assertEqual([delay for delay, _ in self.pending], [.5])
        await self.player.release()
        self.assertEqual(self.player.mode, self.name)

    async def test_room_without_an_effect_leaves_the_light_alone_afterward(self):
        await self.player.room(RED, None)
        await self.player.release()
        self.assertEqual(self.player.mode, cycle.MANUAL)
        self.assertEqual(len(self.sent), 1)
        self.assertFalse(self.pending)

    async def test_choices_during_the_room_apply_when_it_stops(self):
        await self.player.play(self.name, self.effect, None)
        await self.player.room(RED, None)
        await self.player.outside()
        self.assertEqual((self.player.mode, self.player.waiting), (cycle.ROOM, None))
        await self.player.play(self.name, self.effect, None)
        self.assertEqual(self.sent[-1], ("turn_on", RED))
        self.assertEqual(self.player.waiting, self.name)
        await self.player.manual("turn_off", {}, None)
        self.assertIsNone(self.player.waiting)
        await self.player.release()
        self.assertEqual(self.sent[-1], ("turn_off", {}))

    async def test_effect_returns_if_the_app_disappears(self):
        await self.player.play(self.name, self.effect, None)
        await self.player.room(RED, None)
        old = self.pending[0][1]
        await self.player.room(RED, None)
        await old(None)
        self.assertEqual(self.player.mode, cycle.ROOM)
        await self.fire()
        self.assertEqual(self.player.mode, self.name)

    async def test_off_waits_for_in_flight_frame(self):
        entered, finish = asyncio.Event(), asyncio.Event()
        original = self.player.send

        async def slow(*args):
            entered.set()
            await finish.wait()
            await original(*args)

        self.player.send = slow
        play = asyncio.create_task(self.player.play(self.name, self.effect, None))
        await entered.wait()
        off = asyncio.create_task(self.player.manual("turn_off", {}, None))
        await asyncio.sleep(0)
        self.assertFalse(off.done())
        finish.set()
        await asyncio.gather(play, off)
        self.assertEqual(self.sent[-1], ("turn_off", {}))
        self.assertFalse(self.pending)

    async def test_saving_updates_a_running_or_waiting_effect(self):
        blue = {**self.effect, "frames": [[0, 0, 255]] * 256}
        await self.player.update(self.name, blue)
        self.assertFalse(self.sent)
        await self.player.play(self.name, self.effect, None)
        await self.player.update(self.name, blue)
        self.assertEqual(self.color(), [0, 0, 255])
        self.assertEqual(len(self.pending), 1)
        await self.player.room(RED, None)
        await self.player.update(self.name, self.effect)
        self.assertEqual(self.sent[-1], ("turn_on", RED))
        await self.player.release()
        self.assertEqual(self.color(), [0, 0, 200])

    async def test_removing_an_effect_and_unloading_stop_it(self):
        await self.player.play(self.name, self.effect, None)
        await self.player.forget("Studio · Other")
        self.assertEqual(self.player.mode, self.name)
        await self.player.forget(self.name)
        self.assertEqual(self.player.mode, cycle.MANUAL)
        await self.player.play(self.name, self.effect, None)
        await self.player.close()
        self.assertFalse(self.pending)
        self.assertFalse(await self.player.room(RED, None))
        self.assertEqual(len(self.sent), 2)

    async def test_bad_publication(self):
        for bad in ({"name": ""}, {"interval_ms": 50}, {"frames": [[1000, 0, 0]] * 256},
                    {"level": True}, {"period_ms": 0}, {"entity_id": "light.other"}):
            with self.assertRaises(ValueError):
                cycle.validate({**self.effect, **bad})


class DashboardTest(unittest.TestCase):
    def setUp(self):
        self.ha = FakeCore()
        self.ha.states.append(row("new", "rgbw", "off"))
        self.ha.services = [{"domain": "led_studio", "services": dict.fromkeys(COMPANION)}]
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.app = s.Studio(Path(tmp.name), self.ha)
        self.body = dict(target=track(), name="Rainbow", period_ms=8500)

    def test_companion_is_offered_for_color_lights_only(self):
        lights = {d["entity"]: d for d in self.app.lights()}
        self.assertTrue(lights["light.wall"]["companion"])
        self.assertTrue(lights["light.new"]["companion"])
        self.assertNotIn("companion", lights["light.lamp"])
        self.assertFalse(self.ha.calls)

    def test_duplicate_lights_from_older_companions_are_hidden(self):
        old = row("shower_dashboard", "rgb")
        old["attributes"]["led_studio_source"] = "light.wall"
        self.ha.states.append(old)
        self.assertNotIn("light.shower_dashboard", {d["entity"] for d in self.app.lights()})

    def test_publish_and_remove(self):
        with self.assertRaises(s.Problem):
            self.app.publish(self.body)
        self.app.preview = False
        for target in [track("lamp"), track("unknown"), track(interval=50),
                       dict(track(), frames=[[]]), dict(track(), entity="govee.1234")]:
            with self.assertRaises(s.Problem):
                self.app.publish({**self.body, "target": target})
        self.assertFalse(self.ha.calls)
        self.assertEqual(self.app.publish(self.body), {"name": "Rainbow"})
        (path, payload), = self.ha.calls
        self.assertEqual(path, "services/led_studio/publish_effect")
        self.assertEqual(payload["source"], "light.wall")
        self.assertEqual(cycle.validate(payload["cycle"]), "Studio · Rainbow")
        self.app.publish({"name": "Rainbow", "remove": True, "target": {"entity": "light.wall"}})
        self.assertEqual(self.ha.calls[-1], ("services/led_studio/remove_effect",
                                             {"source": "light.wall", "name": "Studio · Rainbow"}))

    def test_apply_goes_through_the_companion(self):
        self.app.preview = False
        self.app.apply({"targets": [{"entity": "light.new", "level": 60, "rgb": [10, 20, 30]},
                                    {"entity": "light.wall", "level": 0}]})
        self.assertEqual(self.ha.calls, [
            ("services/led_studio/control",
             {"source": "light.new", "manual": {"brightness_pct": 60, "rgb_color": [10, 20, 30]}}),
            ("services/led_studio/control", {"source": "light.wall", "manual": {"power": "off"}})])

    def test_older_companion_plays_with_plain_light_commands(self):
        self.ha.services = [{"domain": "led_studio", "services": dict.fromkeys(
            ("control", "describe", "room_frame", "publish_effect", "remove_effect"))}]
        self.app.preview = False
        with self.assertRaises(s.Problem):
            self.app.publish(self.body)
        devices = self.app.targets_for([track()])
        self.assertFalse(s.Playback(self.ha, *s.compile_tracks(request(track()), devices), devices=devices).managed)

    def run_room(self, reply, stop):
        clock, calls = [0], []

        def ha(path, data):
            calls.append((path, data))
            return reply

        devices = self.app.targets_for([track()])
        with patch.object(s.time, "monotonic", lambda: clock[0]):
            player = s.Playback(ha, *s.compile_tracks(request(track()), devices), devices=devices)

            def advance(delay):
                clock[0] += delay
                return len(calls) >= stop

            player.cancel.wait = advance
            player.worker("light.wall")
        return player.status(), calls

    def test_room_frames_then_release(self):
        status, calls = self.run_room({"service_response": {"accepted": True}}, 3)
        for path, data in calls[:3]:
            self.assertEqual(path, "services/led_studio/room_frame?return_response")
            self.assertNotIn("entity_id", data["params"])
        self.assertEqual([data["params"]["rgb_color"][0] for _, data in calls[:3]], [0, 15, 30])
        self.assertEqual(calls[3:], [("services/led_studio/room_release", {"source": "light.wall"})])
        self.assertFalse(status["active"])
        self.assertEqual(status["tracks"][0]["accepted"], 3)

    def test_unexpected_companion_reply_ends_the_track(self):
        status, calls = self.run_room({}, 99)
        self.assertEqual(status["tracks"][0]["state"], "failed")
        self.assertIn("integration", status["tracks"][0]["last_error"])
        self.assertEqual(calls[-1][0], "services/led_studio/room_release")

    def test_only_start_and_stop(self):
        for action in ("release", "resume", None):
            with self.assertRaises(s.Problem):
                self.app.playback({"action": action, "entity": "light.wall"})
