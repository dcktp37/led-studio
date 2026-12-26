"""What plays, who owns a light, and what is left behind afterward."""
import json
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

from led_studio import player as p
from test_server import FakeCore, row, s

RED, BLUE, GREEN = [255, 0, 0], [0, 0, 255], [0, 255, 0]


def fixed(name, color=RED, **extra):
    return dict(entity="light." + name, level=50, frames=[color], **extra)


def moving(name, **extra):
    return dict(entity="light." + name, level=50, frames=[[i, 0, 200] for i in range(256)], **extra)


def design(key, *targets, kind="room", name=None):
    return dict(id=key, name=name or key, kind=kind, plan=dict(period_ms=8500, targets=list(targets)))


class Base(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.ha = FakeCore()
        self.ha.states[1]["state"] = "on"
        for name in ("a", "b"):
            self.ha.states.append(row(name, "rgb"))
            self.light(name)["attributes"].update(brightness=90, color_mode="rgb", rgb_color=[1, 2, 3])
        self.app = self.open()

    def open(self):
        app = s.Studio(self.root, self.ha)
        app.preview, app.player.enabled = False, True
        self.addCleanup(app.player.close)
        return app

    def light(self, name):
        return self.ha.light("light." + name)

    def color(self, name):
        return self.light(name)["attributes"].get("rgb_color")

    def on(self, name):
        return self.light(name)["state"] == "on"

    def sent(self, name):
        return [data for _, data in self.ha.calls if data["entity_id"] == "light." + name]

    def wait(self, check, seconds=3):
        end = time.monotonic() + seconds
        while not check():
            self.assertLess(time.monotonic(), end, self.app.player.status())
            time.sleep(.01)

    def idle(self):
        self.wait(lambda: not self.app.player.status()["tracks"])

    def start(self, *args, **kwargs):
        self.app.playback(dict(design(*args, **kwargs), action="start"))

    def stop(self, key):
        self.app.playback(dict(action="stop", id=key))

    def outside(self, *names):
        lights = self.app.player.shared()["lights"]
        self.app.player.outside([("light." + name, lights["light." + name]["run"]) for name in names])

    def active(self):
        return [run["id"] for run in self.app.player.status()["active"]]


class PlayTest(Base):
    def test_stop_puts_every_light_back(self):
        self.light("b")["state"] = "off"
        self.light("lamp")["attributes"].update(color_mode="color_temp", color_temp_kelvin=3000, brightness=20)
        self.light("wall")["attributes"].update(supported_features=4, effect_list=["Flow", "None"], effect="Flow",
                                                brightness=70, color_mode="xy", xy_color=[.1, .2])
        self.start("room", fixed("a"), fixed("b", BLUE), fixed("wall"),
                   dict(entity="light.lamp", level=30, frames=[6500], white=True))
        self.wait(lambda: len(self.ha.calls) == 4)
        self.assertEqual(self.sent("a"), [dict(entity_id="light.a", brightness_pct=50, rgb_color=RED)])
        self.assertEqual(self.sent("lamp")[0]["color_temp_kelvin"], 6500)
        self.ha.calls.clear()
        self.stop("room")
        self.idle()
        self.assertEqual(sorted(self.ha.calls, key=lambda c: c[1]["entity_id"]), [
            ("services/light/turn_on", dict(entity_id="light.a", brightness=90, rgb_color=[1, 2, 3])),
            ("services/light/turn_off", dict(entity_id="light.b")),
            ("services/light/turn_on", dict(entity_id="light.lamp", brightness=20, color_temp_kelvin=3000)),
            ("services/light/turn_on", dict(entity_id="light.wall", brightness=70, effect="Flow"))])
        self.assertFalse(self.app.player.baselines)

    def test_animation_moves_and_a_fixed_color_is_sent_once(self):
        self.start("room", moving("a", transition=True), fixed("b"))
        self.wait(lambda: len(self.sent("a")) >= 3)
        reds = [data["rgb_color"][0] for data in self.sent("a")]
        self.assertEqual(sorted(set(reds)), reds)
        self.assertEqual(self.sent("a")[0]["transition"], .5)
        self.assertEqual(len(self.sent("b")), 1)
        tracks = {t["entity"]: t for t in self.app.playback_status()["tracks"]}
        self.assertEqual(tracks["light.a"]["state"], "playing")
        self.assertEqual(tracks["light.a"]["item"], "room")

    def test_effect_waits_under_a_room(self):
        self.start("glow", fixed("a", GREEN), kind="effect")
        self.wait(lambda: self.color("a") == GREEN)
        self.start("room", fixed("a"), fixed("b"))
        self.wait(lambda: self.color("a") == RED and self.color("b") == RED)
        self.assertEqual(self.active(), ["glow", "room"])
        self.stop("room")
        self.wait(lambda: self.color("a") == GREEN and self.color("b") == [1, 2, 3])
        self.stop("glow")
        self.idle()
        self.assertEqual((self.on("a"), self.on("b")), (False, True))

    def test_effect_can_be_turned_off_or_on_during_a_room(self):
        self.start("glow", fixed("a", GREEN), kind="effect")
        self.wait(lambda: self.color("a") == GREEN)
        self.start("room", fixed("a"))
        self.wait(lambda: self.color("a") == RED)
        self.stop("glow")
        time.sleep(.1)
        self.assertEqual(self.color("a"), RED)
        self.start("glow", fixed("a", GREEN), kind="effect")
        self.stop("room")
        self.wait(lambda: self.color("a") == GREEN)
        self.stop("glow")
        self.idle()
        self.assertFalse(self.on("a"))

    def test_effect_turned_off_during_a_room_stays_off(self):
        self.start("glow", fixed("a", GREEN), kind="effect")
        self.wait(lambda: self.color("a") == GREEN)
        self.start("room", fixed("a"))
        self.wait(lambda: self.color("a") == RED)
        self.stop("glow")
        self.stop("room")
        self.idle()
        self.assertFalse(self.on("a"))

    def test_replacing(self):
        self.start("one", fixed("a"), fixed("b"))
        self.start("glow", fixed("wall"), kind="effect")
        self.wait(lambda: self.color("b") == RED and self.sent("wall"))
        self.start("two", fixed("a", BLUE))
        self.wait(lambda: self.color("a") == BLUE and self.color("b") == [1, 2, 3])
        self.assertEqual(self.active(), ["glow", "two"])
        self.start("shine", fixed("wall", BLUE), kind="effect")
        self.wait(lambda: self.color("wall") == BLUE)
        self.assertEqual(self.active(), ["two", "shine"])
        self.stop("two")
        self.wait(lambda: self.color("a") == [1, 2, 3])

    def test_saved_designs(self):
        glow = dict(design("glow", fixed("a"), kind="effect", name=" Glow "), hash="1")
        self.assertEqual(self.app.items(glow)["items"], {"glow": "1"})
        self.assertFalse(self.ha.calls)
        with self.assertRaises(s.Problem):
            self.app.playback(dict(action="start", id="other"))
        self.app.playback(dict(action="start", id="glow"))
        self.wait(lambda: self.color("a") == RED)
        # Saving changes what is playing now. Another process keeps the designs.
        self.app.items(dict(design("glow", fixed("a", BLUE), kind="effect"), hash="2"))
        self.wait(lambda: self.color("a") == BLUE)
        self.assertEqual(self.open().player.shared()["items"],
                         [dict(id="glow", name="glow", kind="effect", lights=["light.a"], on=False)])
        self.assertEqual(self.app.items(dict(remove=True, id="glow"))["items"], {})
        self.idle()
        self.assertFalse(self.on("a"))

    def test_validation(self):
        good = design("x", fixed("a"))
        for change in [dict(id=""), dict(id=5), dict(id="a\n"), dict(name=" "), dict(name="n" * 53),
                       dict(kind="scene"), dict(plan=None)]:
            with self.subTest(change), self.assertRaises(s.Problem):
                self.app.playback({**good, **change, "action": "start"})
        many = [fixed(f"n{i}") for i in range(p.MAX_LIGHTS + 1)]
        for targets in [[], [fixed("a"), fixed("a")], [dict(fixed("a"), entity="switch.a")], many,
                        [dict(fixed("a"), level=0)], [dict(fixed("a"), level=True)], [None],
                        [dict(fixed("a"), frames=[RED] * 5)], [fixed("a", [0, 0, 256])],
                        [dict(fixed("a"), white=True)], [dict(fixed("a"), zones=3)]]:
            with self.subTest(targets), self.assertRaises(s.Problem):
                self.start("x", *targets)
        for body in [dict(action="release"), dict(good, action="start", plan=dict(good["plan"], period_ms=1))]:
            with self.assertRaises(s.Problem):
                self.app.playback(body)
        self.assertFalse(self.app.player.workers)

    def test_preview_never_touches_a_light(self):
        self.app.player.enabled = False
        self.app.items(dict(design("glow", fixed("a"), kind="effect"), hash="1"))
        for body in (dict(action="start", id="glow"), dict(design("x", fixed("a")), action="start")):
            with self.assertRaisesRegex(s.Problem, "Preview"):
                self.app.playback(body)
        self.assertFalse(self.ha.calls)


class OutsideTest(Base):
    def test_effect_stops_and_leaves_the_light(self):
        self.start("glow", fixed("a"), fixed("b"), kind="effect")
        self.wait(lambda: self.color("a") == RED and self.color("b") == RED)
        self.light("a")["attributes"]["rgb_color"] = GREEN
        self.outside("a")
        self.idle()
        self.assertFalse(self.active())
        self.assertEqual((self.color("a"), self.on("a"), self.on("b")), (GREEN, True, False))

    def test_lights_that_change_together(self):
        self.start("glow", fixed("a"), fixed("b"), kind="effect")
        self.wait(lambda: self.color("a") == RED and self.color("b") == RED)
        self.outside("b", "a")
        self.idle()
        self.assertEqual((self.color("a"), self.color("b")), (RED, RED))
        self.assertTrue(self.on("a") and self.on("b"))

    def test_change_before_the_effect_was_turned_on_again(self):
        self.start("glow", fixed("a"), kind="effect")
        old = self.app.player.shared()["lights"]["light.a"]["run"]
        self.stop("glow")
        self.start("glow", fixed("a"), kind="effect")
        self.app.player.outside([("light.a", old)])
        self.assertEqual(self.active(), ["glow"])

    def test_room_takes_the_light_back(self):
        self.start("room", fixed("a"))
        self.wait(lambda: self.color("a") == RED)
        self.light("a")["attributes"]["rgb_color"] = GREEN
        self.outside("a")
        self.wait(lambda: self.color("a") == RED)
        self.stop("room")
        self.idle()
        self.assertEqual(self.color("a"), [1, 2, 3])

    def test_change_while_restoring_is_kept(self):
        self.start("glow", fixed("a"), kind="effect")
        self.wait(lambda: self.color("a") == RED)
        self.light("a")["state"] = "unavailable"
        self.stop("glow")
        self.wait(lambda: self.app.player.status()["tracks"][0]["failed"])
        self.outside("a")
        self.idle()
        self.assertEqual(self.color("a"), RED)
        self.assertFalse([path for path, _ in self.ha.calls if path.endswith("turn_off")])


class RecoveryTest(Base):
    def test_unavailable_light_joins_later(self):
        self.light("a")["state"] = "unavailable"
        self.start("room", fixed("a"), fixed("b"), fixed("gone"))
        self.wait(lambda: self.color("b") == RED)
        self.wait(lambda: sum(t["failed"] > 0 for t in self.app.player.status()["tracks"]) == 2)
        errors = {t["entity"]: t.get("last_error") for t in self.app.player.status()["tracks"]}
        self.assertEqual(errors, {"light.a": "Unavailable in Home Assistant", "light.b": None,
                                  "light.gone": "Not in Home Assistant"})
        self.light("a")["state"] = "on"
        self.wait(lambda: self.color("a") == RED, 5)
        track = next(t for t in self.app.player.status()["tracks"] if t["entity"] == "light.a")
        self.assertNotIn("last_error", track)
        self.stop("room")
        self.idle()
        self.assertEqual(self.color("a"), [1, 2, 3])

    def test_restart_continues_and_still_restores(self):
        self.app.items(dict(design("glow", fixed("b", BLUE), kind="effect"), hash="1"))
        self.app.playback(dict(action="start", id="glow"))
        self.start("draft-room", fixed("a"))
        self.wait(lambda: self.color("a") == RED and self.color("b") == BLUE)
        self.app.close()
        self.assertEqual((self.color("a"), self.color("b")), (RED, BLUE))
        self.assertFalse(any(t.is_alive() for t in self.app.player.workers.values()))
        self.ha.calls.clear()
        self.app = self.open()
        self.app.player.resume()
        self.wait(lambda: len(self.ha.calls) == 2)
        self.assertEqual(self.active(), ["glow", "draft-room"])
        self.stop("glow")
        self.stop("draft-room")
        self.idle()
        self.assertEqual((self.color("a"), self.on("b")), ([1, 2, 3], False))

    def test_restart_finishes_a_restore(self):
        self.start("room", fixed("a"))
        self.wait(lambda: self.color("a") == RED)
        self.light("a")["state"] = "unavailable"
        self.stop("room")
        self.wait(lambda: self.app.player.status()["tracks"][0]["failed"])
        self.app.close()
        self.light("a")["state"] = "on"
        self.app = self.open()
        self.app.player.resume()
        self.idle()
        self.assertEqual(self.color("a"), [1, 2, 3])

    def test_gives_up_restoring(self):
        with patch.object(p, "RESTORE_LIMIT", 0):
            self.start("room", fixed("a"))
            self.wait(lambda: self.color("a") == RED)
            self.light("a")["state"] = "unavailable"
            self.stop("room")
            self.idle()
        self.assertFalse(self.open().player.baselines)

    def test_commands_never_overlap(self):
        entered, release = threading.Event(), threading.Event()
        original, running = self.ha, []

        def slow(path, payload=None, timeout=7):
            if path.startswith("services/"):
                running.append(1)
                self.assertEqual(len(running), 1)
                entered.set()
                release.wait(2)
                running.pop()
            return original(path, payload, timeout)

        self.app = s.Studio(self.root, slow)
        self.app.player.enabled = True
        self.addCleanup(self.app.player.close)
        self.start("room", fixed("a"))
        self.assertTrue(entered.wait(2))
        self.stop("room")
        time.sleep(.1)
        self.assertEqual(self.color("a"), [1, 2, 3])
        release.set()
        self.idle()
        self.assertEqual([data["rgb_color"] for data in self.sent("a")], [RED, [1, 2, 3]])


class PaceTest(Base):
    def intervals(self, *targets):
        self.app.player.enabled = False
        with self.app.player.cond:
            self.app.player._play("x", "x", "room", p.check_plan(dict(period_ms=8500, targets=list(targets))))
        return [interval for *_, interval in self.app.player.owned.values()]

    def test_lights_share_the_budget(self):
        self.assertEqual(self.intervals(moving("a"), fixed("b")), [.5, 5])
        self.assertEqual(self.intervals(*(moving(f"n{i}") for i in range(12))), [2] * 12)
        self.assertEqual(self.intervals(moving("a", cloud=True), moving("b")), [15, .5])

    def test_direct_zones_share_the_network(self):
        def lan(i):
            return dict(entity=f"govee.{i}", level=50, zones=2, frames=[[[i, 0, 0], RED] for i in range(256)])
        self.assertEqual(self.intervals(lan(1)), [.04])
        self.assertEqual(self.intervals(*(lan(i) for i in range(20))), [.08] * 20)

    def test_zones_fade_between_samples(self):
        self.assertEqual(p.between([[0, 0, 0], RED], [[100, 50, 10], RED], .25), [[25, 12, 2], RED])


class FakeCompanion(FakeCore):
    """The integration, reduced to its side of the protocol."""
    def __init__(self):
        super().__init__()
        self.boot, self.commands, self.synced, self.frames = "boot", [], [], []
        self.wake, self.accept, self.installed = threading.Event(), True, True

    def ask(self, **command):
        self.commands.append(dict(command, seq=len(self.synced) + len(self.commands) + 1))
        self.wake.set()

    def __call__(self, path, payload=None, timeout=7):
        if not path.startswith("led_studio/") or not self.installed:
            return super().__call__(path, payload, timeout)
        if path.endswith("frame"):
            self.frames.append(payload)
            if self.accept:
                super().__call__("services/light/" + payload["service"], dict(payload["data"], entity_id=payload["entity"]))
                return dict(accepted=True)
            return dict(accepted=False)
        json.dumps(payload)
        self.synced.append(payload)
        self.commands = [c for c in self.commands if payload["boot"] != self.boot or c["seq"] > payload["ack"]]
        if payload["wait"] and not self.commands:
            self.wake.clear()
            self.wake.wait(5)
        return dict(boot=self.boot, version=s.VERSION, commands=list(self.commands))


class LinkTest(Base):
    def setUp(self):
        with patch("test_playback.FakeCore", FakeCompanion):
            super().setUp()
        self.app.items(dict(design("glow", fixed("a"), kind="effect"), hash="1"))
        self.addCleanup(self.app.close)
        self.addCleanup(self.ha.wake.set)
        self.app.begin()
        self.wait(lambda: self.app.link.companion)

    def reported(self):
        return {item["id"]: item["on"] for item in self.ha.synced[-1]["items"]}

    def test_switches(self):
        self.assertEqual(self.app.playback_status()["companion"], s.VERSION)
        self.ha.ask(id="glow", on=True)
        self.wait(lambda: self.color("a") == RED and self.reported() == {"glow": True})
        self.assertEqual(self.ha.synced[-1]["lights"], {"light.a": dict(
            key="light.a", kind="effect", grace=15, run=self.app.player.playing["glow"].start)})
        self.assertEqual(self.ha.frames[0]["data"], dict(brightness_pct=50, rgb_color=RED))
        self.wait(lambda: not self.ha.commands)
        self.ha.ask(id="missing", on=True)
        self.ha.ask(id="glow", on=False)
        self.wait(lambda: self.reported() == {"glow": False})
        self.idle()
        self.assertFalse(self.on("a"))

    def test_outside_change_wins_from_the_next_frame(self):
        self.app.playback(dict(action="start", id="glow"))
        self.wait(lambda: self.color("a") == RED)
        self.light("a")["attributes"]["rgb_color"] = GREEN
        self.ha.accept = False
        self.assertEqual(self.ha.synced[-1]["lights"]["light.a"]["kind"], "effect")
        self.ha.ask(outside="light.a", run=self.ha.synced[-1]["lights"]["light.a"]["run"])
        self.idle()
        self.assertEqual(self.color("a"), GREEN)
        self.assertFalse(self.active())

    def test_plays_without_the_integration(self):
        self.ha.installed = False
        self.app.playback(dict(action="start", id="glow"))
        self.wait(lambda: self.color("a") == RED)
        self.assertIsNone(self.app.link.companion)
        self.stop("glow")
        self.idle()
        self.assertFalse(self.on("a"))

    def test_shutdown_reports_not_ready(self):
        self.app.close()
        self.assertFalse(self.ha.synced[-1]["ready"])
