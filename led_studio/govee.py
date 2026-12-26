"""Govee local lighting transport. No client-supplied network destinations."""
import base64
from functools import reduce
from hashlib import sha256
from ipaddress import IPv4Address, IPv4Network
import json
from operator import xor
import re
import socket
import threading
import time

GROUP = "239.255.255.250"
LAN = tuple(map(IPv4Network, ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))
MAX_ZONES = 80


def packet(cmd, **data):
    return json.dumps({"msg": {"cmd": cmd, "data": data}}, separators=(",", ":")).encode()


def dream(op, payload):
    data = bytes([0xbb]) + len(payload).to_bytes(2, "big") + bytes([op]) + payload
    data += bytes([reduce(xor, data)])
    return packet("razer", pt=base64.b64encode(data).decode("ascii"))


def bands(colors, separate=False):
    # Mode 1 blends the colors along the light. Mode 0 gives each its own piece.
    # A light spreads fewer colors than it has segments over its whole length,
    # but can ignore a packet that has more.
    payload = bytes([0 if separate else 1, len(colors)]) + b"".join(bytes(rgb) for rgb in colors)
    return dream(0xb0, payload)


def controller_id(device):
    if not isinstance(device, str):
        return None
    serial = device.strip().replace(":", "").replace("-", "").upper()
    return serial if re.fullmatch("[0-9A-F]{12}|[0-9A-F]{16}", serial) else None


def lan_id(device):
    """Hide the full controller ID. Entries without a model are matched by this."""
    serial = controller_id(device)
    return serial and sha256(serial.encode()).hexdigest()[:16]


def device_key(sku, device):
    """Use the full controller ID on both transports. Never match on a suffix."""
    serial = controller_id(device)
    if not serial or not isinstance(sku, str) or not re.fullmatch("[BHR][A-Z0-9]{4,6}", sku):
        return None
    return "govee." + sha256((sku + "/" + serial).encode()).hexdigest()[:16]


def parse_reply(raw, source):
    try:
        ip = IPv4Address(source)
        if not any(ip in network for network in LAN):
            return None
        msg = json.loads(raw)["msg"]
        data = msg["data"]
        if not isinstance(data, dict):
            return None
        if msg["cmd"] == "devStatus":
            status, color = {}, data.get("color")
            if data.get("onOff") in (0, 1):
                status["on"] = bool(data["onOff"])
            if type(data.get("brightness")) is int and 1 <= data["brightness"] <= 100:
                status["brightness"] = data["brightness"]
            if isinstance(color, dict) and all(type(color.get(k)) is int and 0 <= color[k] <= 255
                                               for k in "rgb"):
                status["color"] = [color[k] for k in "rgb"]
            if type(data.get("colorTemInKelvin")) is int and 1000 <= data["colorTemInKelvin"] <= 20000:
                status["kelvin"] = data["colorTemInKelvin"]
            return "status", status
        if msg["cmd"] != "scan" or data["ip"] != source:
            return None
        serial = data["device"].replace(":", "").replace("-", "").upper()
        sku = data["sku"].strip().upper()
        key = device_key(sku, serial)
        if not key:
            return None
        return "scan", dict(entity=key, lanId=lan_id(serial), ip=source, model=sku, mode="rgb",
                            name=f"Govee {sku} · {serial[-4:]}", color_modes=["rgb"],
                            transition=False, effects=[], available=True, on=None, status=None)
    except (TypeError, AttributeError, ValueError, KeyError, RecursionError):
        return None


def discover():
    # Hold the reply port only for this scan. Avoid stealing unicast replies
    # from another LAN integration running on the same HAOS host.
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.bind(("", 4002))
        sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 1)
        sock.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP,
                        socket.inet_aton(GROUP) + socket.inet_aton("0.0.0.0"))
        found, statuses = {}, {}
        start = time.monotonic()
        for end in (start + 1.1, start + 2.4):
            sock.sendto(packet("scan", account_topic="reserve"), (GROUP, 4001))
            while time.monotonic() < end:
                sock.settimeout(max(.001, end - time.monotonic()))
                try:
                    raw, (source, _) = sock.recvfrom(4096)
                except TimeoutError:
                    break
                reply = parse_reply(raw, source)
                if not reply:
                    continue
                kind, value = reply
                if kind == "status" and source in found:
                    statuses[source] = value
                elif kind == "scan" and source not in statuses and (source in found or len(found) < 128):
                    # A light answers both scans. Ask again if its status got lost.
                    found[source] = value
                    sock.sendto(packet("devStatus"), (source, 4003))
        devices = {}
        for source, item in found.items():
            status = statuses.get(source, {})
            # A light can leave out its color while it is off. One that is on
            # and reports no color has no color control.
            if "color" in status or not status.get("on"):
                item.update(on=status.get("on"), status=status)
                devices[item["entity"]] = item
        return devices


class Directory:
    def __init__(self):
        self.lock = threading.Lock()
        self.devices = {}
        self.last = float("-inf")

    def scan(self, age=5):
        with self.lock:
            if time.monotonic() - self.last >= age:
                self.devices = discover()
                self.last = time.monotonic()
            return self.devices


# Keep one socket, so that a light sees one steady sender.
SENDER = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)


def transmit(ip, data):
    SENDER.sendto(data, (ip, 4003))


class Output:
    """One session per light. Power and brightness are not sent with every frame."""
    def __init__(self, item):
        self.ip = item["ip"]
        self.armed = False
        self.reset()

    def reset(self):
        self.level = None
        self.repeats = 0
        self.refresh = 0
        self.gap = 1
        self.poll = 0

    def send(self, params):
        level = params["brightness_pct"]
        if "bands" in params:
            return self.stream(level, params["bands"], params.get("separate", False))
        if level != self.level:
            self.level, self.repeats = level, 2  # UDP can lose a packet.
        if self.repeats:
            transmit(self.ip, packet("turn", value=1))
            time.sleep(.05)
            transmit(self.ip, packet("brightness", value=level))
            time.sleep(.035)
            self.repeats -= 1
        self.close()
        self.color(params["rgb_color"])

    def stream(self, level, colors, separate=False):
        """The same startup and polling as SignalRGB, plus the brightness and repeats."""
        if not self.armed:
            self.gap = 1
            for _ in range(2):  # UDP can lose a packet. Later, this would end the stream.
                transmit(self.ip, packet("turn", value=1))
                time.sleep(.05)
                transmit(self.ip, packet("brightness", value=level))
                time.sleep(.25)
        elif level != self.level:
            transmit(self.ip, packet("brightness", value=level))
        self.level, self.repeats = level, 0
        now = time.monotonic()
        if not self.armed or now >= self.refresh:
            # Without this packet a light ignores the colors. Repeat it soon in case
            # it got lost, then now and then for a light that lost power.
            transmit(self.ip, dream(0xb1, b"\x01"))
            self.armed, self.refresh = True, now + self.gap
            self.gap = min(self.gap * 2, 40)
            time.sleep(.05)
        if now >= self.poll:
            transmit(self.ip, packet("status"))
            self.poll = now + 1
        transmit(self.ip, bands(colors, separate))

    def color(self, rgb, kelvin=0):
        transmit(self.ip, packet("colorwc", color=dict(zip("rgb", rgb)), colorTemInKelvin=kelvin))

    def restore(self, status):
        """Return to a status from discovery. It may be partial or empty."""
        self.close()
        self.reset()
        off = status.get("on") is False
        if off and status.get("brightness"):
            # While it is still on. Afterwards this could turn it on again.
            transmit(self.ip, packet("brightness", value=status["brightness"]))
        for _ in range(2):
            time.sleep(.1)
            if off:
                transmit(self.ip, packet("turn", value=0))
                continue
            if status.get("brightness"):
                transmit(self.ip, packet("brightness", value=status["brightness"]))
                time.sleep(.035)
            # A light reports black while it runs a scene from the Govee app.
            color, kelvin = status.get("color", [0, 0, 0]), status.get("kelvin", 0)
            if kelvin or any(color):
                self.color(color, kelvin)

    def close(self):
        if self.armed:
            transmit(self.ip, dream(0xb1, b"\x00"))
            self.armed = False
            self.refresh = 0
            time.sleep(.05)
