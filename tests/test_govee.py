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
import threading
import unittest
from unittest.mock import MagicMock, patch

from test_server import s

g = s.govee
IP = "192.168.22.41"
SCAN = g.packet("scan", sku="H7075", ip=IP, device="AA:BB:CC:DD:EE:FF:01:02")
LIGHT = g.parse_reply(SCAN, IP)[1]
KEY = LIGHT["entity"]
RGB = [[255, 0, 0], [0, 255, 0], [0, 0, 255]]


def stream():
    return dict(entity=KEY, level=33, dreamview=True, zones=3,
                interval_ms=100, frames=[RGB]*256)


def start(*tracks):
    return dict(action="start", duration=30, period_ms=5000, targets=list(tracks))


class LocalTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ha = MagicMock(side_effect=AssertionError("Unexpected HA call"))
        self.app = s.Studio(Path(tmp.name), self.ha)
        self.app.preview = False
        self.frame = dict(targets=[dict(entity=KEY, level=24, rgb=[12, 34, 56])])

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
        self.assertIn(KEY, lights[0]["lanCandidates"])
        self.assertEqual(lights[5]["lanKey"], KEY)
        for i in (1, 2, 3, 4, 6):
            self.assertNotIn("lanKey", lights[i])
            self.assertNotIn("lanCandidates", lights[i])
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
            data = g.packet("devStatus", color=dict(r=1,g=2,b=3), onOff=value)
            self.assertEqual(g.parse_reply(data, IP), ("status",expected))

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
        other = g.packet("scan", sku="H7075", ip=ip, device="aabbccddeeff0102")
        self.assertEqual(g.parse_reply(other, ip)[1]['entity'], KEY)

    @patch.object(g.socket, 'socket')
    def test_multicast_and_status(self, mock_socket):
        sock = mock_socket.return_value.__enter__.return_value
        other = "10.0.0.3"
        unknown = g.packet("scan", ip=other, sku="H1234", device="123456789012")
        sock.recvfrom.side_effect = [(SCAN, (IP, 4002)), (unknown, (other, 4002)),
                                    (g.packet("devStatus", color=dict(r=0,g=1,b=0), onOff=0),
                                     (IP, 4002)), TimeoutError, TimeoutError]
        lights = self.app.discover_lan()
        self.assertEqual(list(lights), [KEY])
        self.assertIs(lights[KEY]['on'], False)
        sock.bind.assert_called_once_with(("", 4002))
        self.assertEqual([c.args[1] for c in sock.sendto.call_args_list],
                         [(g.GROUP, 4001), (IP,4003), (other,4003), (g.GROUP,4001)])
        self.assertIs(self.app.discover_lan(), lights)

    @patch.object(g, 'transmit')
    @patch.object(g, 'discover', return_value={KEY: LIGHT})
    def test_apply_and_preview(self, discovery, send):
        self.app.preview = True
        with self.assertRaises(s.Problem):
            self.app.apply(self.frame)
        with self.assertRaises(s.Problem):
            self.app.playback(start(stream()))
        discovery.assert_not_called()
        send.assert_not_called()
        self.app.preview = False
        self.assertEqual(self.app.apply(self.frame)['results'], [dict(entity=KEY, sent=True)])
        messages = [json.loads(c.args[1])['msg'] for c in send.call_args_list]
        self.assertTrue(all(c.args[0] == IP for c in send.call_args_list))
        self.assertEqual([m['cmd'] for m in messages], ['turn', 'brightness', 'colorwc'])
        self.assertEqual(messages[2]['data'], dict(color=dict(r=12,g=34,b=56), colorTemInKelvin=0))
        self.app.last = 0
        self.frame['targets'][0]['level'] = 0
        self.app.apply(self.frame)
        send.assert_called_with(IP, g.packet('turn', value=0))
        self.ha.assert_not_called()

    @patch.object(g, 'transmit')
    @patch.object(g, 'discover', return_value={})
    def test_missing_never_falls_back(self, discovery, send):
        self.frame['targets'].append(dict(entity='light.wall', level=88, rgb=RGB[0]))
        with self.assertRaisesRegex(s.Problem, "No fallback"):
            self.app.apply(self.frame)
        self.app.lan.last = float("-inf")
        discovery.side_effect = OSError(errno.EADDRINUSE, "busy")
        with self.assertRaisesRegex(s.Problem, "4002"):
            self.app.playback(start(stream()))
        send.assert_not_called()
        self.ha.assert_not_called()

    def test_constraints(self):
        ha = dict(LIGHT, entity='light.test')
        fixtures = {KEY:LIGHT, 'light.test':ha}
        for invalid in [dict(entity='light.test'), dict(interval_ms=20), dict(zones=2),
                        dict(zones=65), dict(dreamview=False), dict(frames=[[[300,0,0]]*3]*256)]:
            with self.assertRaises(s.Problem):
                s.compile_tracks(start({**stream(), **invalid}), fixtures)
        many = {KEY+str(i):LIGHT for i in range(5)}
        with self.assertRaises(s.Problem):
            s.compile_tracks(start(*(dict(stream(), entity=k, interval_ms=50) for k in many)), many)

    @patch.object(g, 'discover', return_value={KEY:LIGHT})
    def test_stream_and_release(self, discovery):
        packets = []
        got_frame = threading.Event()
        released = threading.Event()

        def transmit(ip, raw):
            msg = json.loads(raw)["msg"]
            if msg["cmd"] == "razer":
                p = base64.b64decode(msg['data']['pt'])
                packets.append(p)
                if p[3] == 0xb0:
                    got_frame.set()
                if p[3:5] == b"\xb1\x00":
                    released.set()

        with patch.object(g, 'transmit', transmit):
            result = self.app.playback(start(stream()))
            try:
                self.assertTrue(got_frame.wait(2))
                self.assertEqual(result["tracks"][0]["route"], "DreamView")
            finally:
                self.app.playback(dict(action="stop"))
                self.assertTrue(released.wait(2))
        self.assertEqual(packets[0].hex(), "bb0001b1010a")
        self.assertEqual(packets[1][:-1].hex(), "bb000bb00003ff000000ff000000ff")
        self.assertEqual(packets[-1].hex(), "bb0001b1000b")
        self.assertTrue(all(reduce(operator.xor, p) == 0 for p in packets))
        self.ha.assert_not_called()

    @patch.dict(os.environ, {"SUPERVISOR_TOKEN": "test"})
    @patch.object(s, 'HTTPConnection')
    def test_ingress(self, http):
        body = io.BytesIO(b'{"data":{"ingress_port":63122}}')
        body.status = 200
        http.return_value.getresponse.return_value = body
        self.assertEqual(s.ingress_binding(), ("172.30.32.1", 63122))
        http.return_value.request.assert_called_with("GET", "/addons/self/info",
                                                   headers={"Authorization": "Bearer test"})
