import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from test_server import FakeCore, row, s


def track(name="wall", interval=500):
    return dict(entity="light." + name, level=50, interval_ms=interval,
                frames=[[i, 0, 200] for i in range(256)])


def request(*tracks):
    return dict(action="start", duration=30, period_ms=8500, targets=list(tracks))


class PlayerTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.ha = FakeCore()
        self.ha.states[0]["attributes"].update(supported_features=36, effect_list=["Flow"])
        self.app = s.Studio(Path(temp.name), self.ha)
        self.app.preview = False
        self.addCleanup(self.stop)

    def stop(self):
        self.app.playback({"action":"stop"})
        timeout = time.monotonic() + 2
        while self.app.playback_status()["active"] and time.monotonic() < timeout:
            time.sleep(.01)
        self.assertFalse(self.app.playback_status()["active"])

    def test_preview_and_validation(self):
        self.app.preview = True
        with self.assertRaisesRegex(s.Problem, "Preview"):
            self.app.playback(request(track()))
        self.app.preview = False
        self.ha.states.extend(row("extra"+str(i), "rgb") for i in range(4))
        for args in [request(), request(track(), track()), request(track("missing")),
                     request(track("porch")), request(track("desk")), request(track(interval=50)),
                     request(dict(track(), frames=[])), request(dict(track(), level=0)),
                     request(dict(track(), frames=[[0,0,256]]*256)),
                     request(*(track("extra"+str(i)) for i in range(4)))]:
            with self.assertRaises(s.Problem):
                self.app.playback(args)
        self.assertFalse(self.ha.calls)

    def test_native_effect(self):
        target = {"entity":"light.wall", "level":40, "effect":"Unknown"}
        with self.assertRaises(s.Problem):
            self.app.apply({"targets":[target]})
        target["effect"] = "Flow"
        self.app.apply({"targets":[target]})
        self.assertEqual(self.ha.calls, [("services/light/turn_on",
            {"effect":"Flow","brightness_pct":40,"entity_id":"light.wall"})])

    def test_background_and_stop(self):
        white = dict(track("lamp",1000),frames=[8500]*256)
        self.app.playback(request(track(),white))
        with self.assertRaisesRegex(s.Problem,"Stop playback"):
            self.app.playback(request(track()))
        with self.assertRaisesRegex(s.Problem,"Stop playback"):
            self.app.apply({"targets":[{"entity":"light.wall","level":0}]})
        timeout=time.monotonic()+3
        while len(self.ha.calls)<3 and time.monotonic()<timeout:
            time.sleep(.02)
        self.stop()
        colors = [p for _,p in self.ha.calls if p["entity_id"]=="light.wall"]
        self.assertNotEqual(colors[0]["rgb_color"], colors[1]["rgb_color"])
        self.assertEqual(colors[0]["transition"], .5)
        white = [p for _,p in self.ha.calls if p["entity_id"]=="light.lamp"]
        self.assertEqual(len(white),1)
        self.assertEqual(white[0]["color_temp_kelvin"],5900)
        self.assertNotIn("transition", white[0])
        self.assertEqual(self.app.playback_status()["tracks"][0]["state"],"stopped")

    def test_no_overlap_on_stop(self):
        entered,release = threading.Event(),threading.Event()
        def slow(path,payload=None):
            if payload:
                entered.set()
                release.wait(1)
            return self.ha(path,payload)
        self.app.ha = slow
        self.app.playback(request(track()))
        try:
            self.assertTrue(entered.wait(1))
            status = self.app.playback({"action":"stop"})
            self.assertTrue(status["stopping"])
            with self.assertRaises(s.Problem):
                self.app.playback(request(track()))
        finally:
            release.set()
        self.stop()
        self.assertEqual(len(self.ha.calls),1)

    def run_clock(self, service):
        # One worker on a virtual monotonic clock, including HTTP response time.
        now = [0]
        def advance(n):
            now[0] += n
        def send(path,payload):
            advance(1.2)
            service(path,payload)
        with patch.object(s.time, "monotonic", lambda:now[0]):
            p = s.Playback(send,8.5,30,{"light.wall":(.5,list(range(256)))})
            p.cancel.wait=advance
            p.worker("light.wall")
            return p.status()

    def test_slow_backend_skips_ticks_and_stops_at_deadline(self):
        result=self.run_clock(lambda *args:None)
        self.assertEqual(result["elapsed"],30)
        self.assertEqual(result["tracks"][0]["accepted"],20)
        self.assertEqual(result["tracks"][0]["skipped"],40)
        self.assertEqual(result["tracks"][0]["state"],"finished")

    def test_failure_cutoff(self):
        def fail(*args):
            raise s.Problem(502,"Timeout")
        result=self.run_clock(fail)
        self.assertEqual(result["tracks"][0]["failed"],3)
        self.assertEqual(result["tracks"][0]["state"],"failed")
        self.assertEqual(result["tracks"][0]["last_error"],"Timeout")
