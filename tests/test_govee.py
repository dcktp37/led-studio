"""Exercise the local path with simulated lights and no LAN traffic."""
import base64
import errno
from functools import reduce
import io
import json
import operator
import os
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import MagicMock, patch

from test_server import s

g = s.govee
IP = "192.168.22.41"
SCAN = g.packet("scan", sku="H7075", ip=IP, device="AA:BB:CC:DD:EE:FF:01:02")
LIGHT = g.parse_reply(SCAN, IP)[1]
KEY = LIGHT["entity"]
RGB = [[255, 0, 0], [0, 255, 0], [0, 0, 255]]


def stream(**extra):
    return dict(dict(entity=KEY, level=33, zones=3, frames=[RGB]*256), **extra)


def start(*tracks):
    return dict(action="start", id="room", name="Room", kind="room", plan=dict(period_ms=5000, targets=list(tracks)))


def wait(check):
    end = time.monotonic() + 3
    while not check():
        assert time.monotonic() < end, "Timed out"
        time.sleep(.01)


class LocalTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ha = MagicMock(side_effect=AssertionError("Unexpected HA call"))
        self.app = s.Studio(Path(tmp.name), self.ha)
        self.app.preview, self.app.player.enabled = False, True
        self.addCleanup(self.app.player.close)

    def test_registry_identity_is_private_and_exact(self):
        lights = [dict(entity="light."+name, model="", mode="rgb") for name in ("front", "side", "other")]
        rows = [[d["entity"], "Govee Outdoor", "H7075", str(i),
                 [["goveelife", serial]], ""] for i, (d, serial) in enumerate(zip(
                     lights, ("AA:BB:CC:DD:EE:FF:01:02","BB:BB:CC:DD:EE:FF:01:02","0102")))]
        s.attach_registry(lights, rows)
        self.assertEqual(lights[0]["lanKey"], KEY)
        self.assertNotEqual(lights[1]["lanKey"], KEY)
        self.assertNotIn("lanKey", lights[2])
        self.assertNotIn("AA:BB", json.dumps(lights))
        self.assertNotIn("goveelife", json.dumps(lights))

    def test_missing_model_uses_only_unique_full_govee_identifier(self):
        serial = "AA:BB:CC:DD:EE:FF:01:02"
        lights = [dict(entity=f"light.fixture_{i}", model="", mode="rgb") for i in range(7)]
        rows = [[d["entity"], "", "", str(i), [["goveelife", serial]], ""] for i, d in enumerate(lights)]
        rows[1][4] = [["hubitat", serial]]
        rows[2][5] = "BB:BB:CC:DD:EE:FF:01:02"
        rows[3][4] = [["goveelife", "0102"]]
        rows[4][1] = "H7075 H61E0"
        rows[5][1] = "device_h7075_rgb"
        rows[6][4], rows[6][5] = [], serial
        s.attach_registry(lights, rows)
        self.assertEqual(lights[0]["lanId"], LIGHT["lanId"])
        self.assertNotIn("lanKey", lights[0])
        self.assertEqual(lights[5]["lanKey"], KEY)
        for i in (1, 2, 3, 4, 6):
            self.assertNotIn("lanKey", lights[i])
            self.assertNotIn("lanId", lights[i])
        self.assertNotIn("AA:BB", json.dumps(lights))

    def test_segment_order_and_identity(self):
        def registry(groups, numbers):
            lights = [dict(entity="light.strip"+suffix, model="", mode="rgb")
                      for suffix in [""]+["_segment_%03d" % n for n in numbers]]
            rows = [[d["entity"], "", "", key, [], ""] for d, key in zip(lights, groups)]
            s.attach_registry(lights, rows)
            return lights[0].get("segments")
        self.assertEqual(registry("aaaa", [2,3,1]), ["light.strip_segment_%03d"%i for i in (1,2,3)])
        self.assertIsNone(registry("aab", [0,1]))
        self.assertIsNone(registry("aaa", [0,2]))
        self.assertIsNone(registry(["","",""], [0,1]))

    def test_only_report_known_power(self):
        for value, expected in [(1,True), (0,False), ("0",None), (None,None)]:
            kind, status = g.parse_reply(g.packet("devStatus", onOff=value), IP)
            self.assertEqual((kind, status.get("on")), ("status", expected))
        full = dict(color=dict(r=1,g=2,b=3), onOff=1, brightness=40, colorTemInKelvin=2700)
        self.assertEqual(g.parse_reply(g.packet("devStatus", **full), IP)[1],
                         dict(on=True, brightness=40, color=[1,2,3], kelvin=2700))
        for bad in (dict(brightness=0), dict(brightness=True), dict(color=dict(r=1,g=2)),
                    dict(color=[1,2,3]), dict(colorTemInKelvin=0)):
            self.assertEqual(g.parse_reply(g.packet("devStatus", **bad), IP), ("status", {}))

    def test_parse(self):
        self.assertEqual(LIGHT['name'], 'Govee H7075 · 0102')
        self.assertTrue(KEY.startswith("govee."))
        self.assertIsNone(g.parse_reply(SCAN, "192.168.22.42"))
        for source in ("127.0.0.1", "198.51.100.1", "not an ip"):
            self.assertIsNone(g.parse_reply(g.packet("scan", sku="H7075", ip=source,
                                                   device="123456789012"), source))
        for raw in (b"{", b"null", b'{"msg":[]}', g.packet("scan", ip=IP, sku=2, device=None)):
            self.assertIsNone(g.parse_reply(raw, IP))
        ip = "10.0.0.2"
        for sku in ("B7080", "R618D"):
            reply = g.parse_reply(g.packet("scan", sku=sku, ip=ip, device="aabbccddeeff0102"), ip)
            self.assertEqual(reply[1]["model"], sku)
        other = g.packet("scan", sku="H7075", ip=ip, device="aabbccddeeff0102")
        self.assertEqual(g.parse_reply(other, ip)[1]['entity'], KEY)

    @patch.object(g.socket, 'socket')
    def test_any_color_model(self, mock_socket):
        # No list of models. Only a light that is on without a color is left out.
        sock = mock_socket.return_value.__enter__.return_value
        ips = [f"10.0.0.{i}" for i in range(1, 5)]
        replies = [(g.packet("scan", ip=ip, sku="H1234", device=f"12345678901{i}"), (ip, 4002))
                   for i, ip in enumerate(ips)]
        states = [dict(onOff=0), dict(onOff=1), dict(onOff=1, color=dict(r=0, g=1, b=0))]
        replies += [(g.packet("devStatus", **data), (ip, 4002)) for ip, data in zip(ips, states)]
        sock.recvfrom.side_effect = replies + [TimeoutError, TimeoutError]
        self.assertEqual([d["ip"] for d in g.discover().values()], [ips[0], ips[2], ips[3]])

    @patch.object(g.socket, 'socket')
    def test_lost_status_is_asked_for_again(self, mock_socket):
        sock = mock_socket.return_value.__enter__.return_value
        scan, status = (SCAN, (IP, 4002)), (g.packet("devStatus", onOff=0), (IP, 4002))
        sock.recvfrom.side_effect = [scan, TimeoutError, scan, status, TimeoutError]
        self.assertEqual(g.discover()[KEY]["status"], dict(on=False))
        self.assertEqual([c.args[1][0] for c in sock.sendto.call_args_list], [g.GROUP, IP, g.GROUP, IP])

    @patch.object(g.socket, 'socket')
    def test_multicast_and_status(self, mock_socket):
        sock = mock_socket.return_value.__enter__.return_value
        other = "10.0.0.3"
        unknown = g.packet("scan", ip=other, sku="H1234", device="123456789012")
        sock.recvfrom.side_effect = [(SCAN, (IP, 4002)), (unknown, (other, 4002)),
                                    (g.packet("devStatus", color=dict(r=0,g=1,b=0), onOff=0),
                                     (IP, 4002)),
                                    (g.packet("devStatus", onOff=1), (other, 4002)), TimeoutError, TimeoutError]
        lights = self.app.discover_lan()
        self.assertEqual(list(lights), [KEY])
        self.assertIs(lights[KEY]['on'], False)
        self.assertEqual(lights[KEY]['status'], dict(on=False, color=[0,1,0]))
        sock.bind.assert_called_once_with(("", 4002))
        self.assertEqual([c.args[1] for c in sock.sendto.call_args_list],
                         [(g.GROUP, 4001), (IP,4003), (other,4003), (g.GROUP,4001)])
        self.assertIs(self.app.discover_lan(), lights)

    @patch.object(g, 'transmit')
    @patch.object(g, 'discover', return_value={KEY: LIGHT})
    def test_preview_sends_nothing(self, discovery, send):
        self.app.preview, self.app.player.enabled = True, False
        for call in (lambda: self.app.test(dict(entity=KEY)), lambda: self.app.playback(start(stream()))):
            with self.assertRaises(s.Problem):
                call()
        discovery.assert_not_called()
        send.assert_not_called()

    def play(self, *targets, status=None, check=lambda sent: len(sent) > 10):
        """Play on a light that reports this status, then stop. Return what was sent while each lasted."""
        sent = []
        light = dict(LIGHT, status=status)
        with patch.object(g, 'discover', return_value={KEY: light}), \
                patch.object(g, 'transmit', lambda ip, raw: sent.append((ip, json.loads(raw)['msg']))):
            self.app.playback(start(*targets))
            wait(lambda: check(sent))
            self.route = self.app.player.status()["tracks"][0]["route"]
            self.app.playback(dict(action="stop", id="room"))
            wait(lambda: not self.app.player.status()["tracks"])
        self.assertEqual({ip for ip, _ in sent}, {IP})
        return [message for _, message in sent]

    def test_fixed_color_and_restore(self):
        sent = self.play(dict(entity=KEY, level=24, frames=[[12, 34, 56]]), check=lambda sent: len(sent) == 3,
                         status=dict(on=True, brightness=70, color=[9, 8, 7]))
        color = lambda r, g, b: dict(cmd="colorwc", data=dict(color=dict(r=r, g=g, b=b), colorTemInKelvin=0))
        self.assertEqual(sent[:3], [dict(cmd="turn", data=dict(value=1)),
                                    dict(cmd="brightness", data=dict(value=24)), color(12, 34, 56)])
        self.assertEqual(sent[3:], [dict(cmd="brightness", data=dict(value=70)), color(9, 8, 7)] * 2)
        self.assertEqual(self.route, "Govee LAN")
        self.ha.assert_not_called()

    def test_zones_and_release(self):
        sent = self.play(stream(), status=dict(on=False, brightness=70, color=[1, 1, 1]))
        packets = [base64.b64decode(m['data']['pt']) for m in sent if m['cmd'] == 'razer']
        self.assertEqual(packets[0].hex(), "bb0001b1010a")
        self.assertEqual(packets[1][:-1].hex(), "bb000bb00103ff000000ff000000ff")
        # Power and brightness come first, then only the stream and a status request each second.
        self.assertEqual([m['cmd'] for m in sent[:7]], ["turn", "brightness"] * 2 + ["razer", "status", "razer"])
        self.assertEqual({m['cmd'] for m in sent[7:-3]}, {"razer"})
        self.assertEqual([p[3] for p in packets], [0xb1] + [0xb0] * (len(packets) - 2) + [0xb1])
        self.assertEqual(packets[-1].hex(), "bb0001b1000b")
        self.assertTrue(all(reduce(operator.xor, p) == 0 for p in packets))
        self.assertEqual(sent[-3:], [dict(cmd="brightness", data=dict(value=70))] + [dict(cmd="turn", data=dict(value=0))] * 2)
        self.ha.assert_not_called()

    def test_separate_pieces(self):
        sent = self.play(stream(separate=True))
        packets = [base64.b64decode(m['data']['pt']) for m in sent if m['cmd'] == 'razer']
        self.assertEqual(packets[1][:-1].hex(), "bb000bb00003ff000000ff000000ff")

    def test_stream_upkeep(self):
        sent, clock = [], [100.0]
        out = g.Output(LIGHT)
        def play(level, seconds):
            clock[0] += seconds
            sent.clear()
            out.send(dict(brightness_pct=level, bands=[[1, 2, 3]] * 14))
            return [m["cmd"] if m["cmd"] != "razer" else base64.b64decode(m["data"]["pt"])[:6].hex() for m in sent]
        with patch.object(g, 'transmit', lambda ip, raw: sent.append(json.loads(raw)['msg'])), \
                patch.object(g.time, 'sleep'), patch.object(g.time, 'monotonic', lambda: clock[0]):
            enable, frame = "bb0001b1010a", "bb002cb0010e"
            self.assertEqual(play(50, 0), ["turn", "brightness"] * 2 + [enable, "status", frame])
            self.assertEqual(play(50, .04), [frame])
            self.assertEqual(play(20, .04), ["brightness", frame])
            # A lost packet must not leave the light without colors for long.
            enabled = [t for t in range(1, 151) if enable in play(20, 1)]
            self.assertEqual(enabled, [1, 3, 7, 15, 31, 63, 103, 143])
            self.assertEqual(play(20, 1), ["status", frame])
            out.close()
            self.assertEqual(play(20, 1), ["turn", "brightness"] * 2 + [enable, "status", frame])
            self.assertEqual(play(20, 1), [enable, "status", frame])

    @patch.object(g, 'transmit')
    @patch.object(g, 'discover', return_value={})
    def test_missing_never_falls_back(self, discovery, send):
        def error():
            return self.app.player.status()["tracks"][0].get("last_error")
        self.app.playback(start(stream(alias="light.wall")))
        wait(error)
        self.assertNotIn("4002", error())
        self.app.playback(dict(action="stop", id="room"))
        wait(lambda: not self.app.player.status()["tracks"])
        self.app.lan.last = float("-inf")
        discovery.side_effect = OSError(errno.EADDRINUSE, "busy")
        self.app.playback(start(stream()))
        wait(error)
        self.assertIn("4002", error())
        send.assert_not_called()
        self.ha.assert_not_called()

    def test_constraints(self):
        for invalid in [dict(entity='light.test'), dict(zones=2), dict(zones=81), dict(zones=1),
                        dict(frames=[RGB]*5), dict(frames=[[[300,0,0]]*3]*256)]:
            with self.subTest(invalid), self.assertRaises(s.Problem):
                self.app.playback(start(stream(**invalid)))

    @patch.dict(os.environ, {"SUPERVISOR_TOKEN": "test"})
    @patch.object(s, 'HTTPConnection')
    def test_ingress(self, http):
        body = io.BytesIO(b'{"data":{"ingress_port":63122}}')
        body.status = 200
        http.return_value.getresponse.return_value = body
        self.assertEqual(s.ingress_binding(), ("172.30.32.1", 63122))
        http.return_value.request.assert_called_with("GET", "/addons/self/info",
                                                   headers={"Authorization": "Bearer test"})
