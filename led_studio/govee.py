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
# Known color fixtures can be off and omit the color field in their status.
COLOR_MODELS = {"H7075", "H6076", "H6167", "H61E0", "H707C", "H6199"}
MAX_ZONES = 64


def packet(cmd, **data):
    return json.dumps({"msg": {"cmd": cmd, "data": data}}, separators=(",", ":")).encode()


def dream(op, payload):
    data = bytes([0xbb]) + len(payload).to_bytes(2, "big") + bytes([op]) + payload
    data += bytes([reduce(xor, data)])
    return packet("razer", pt=base64.b64encode(data).decode("ascii"))


def bands(colors):
    payload = bytes([0, len(colors)]) + b"".join(bytes(rgb) for rgb in colors)
    return dream(0xb0, payload)


def controller_id(device):
    if not isinstance(device, str):
        return None
    serial = device.strip().replace(":", "").replace("-", "").upper()
    return serial if re.fullmatch("[0-9A-F]{12}|[0-9A-F]{16}", serial) else None


def device_key(sku, device):
    """Use the full controller ID on both transports. Never match on a suffix."""
    serial = controller_id(device)
    if not serial or not isinstance(sku, str) or not re.fullmatch("H[A-Z0-9]{4,6}", sku):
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
            color = data.get("color")
            if isinstance(color, dict) and all(type(color.get(k)) is int for k in "rgb"):
                power = data.get("onOff")
                return "status", bool(power) if power in (0, 1) else None
        if msg["cmd"] != "scan" or data["ip"] != source:
            return None
        serial = data["device"].replace(":", "").replace("-", "").upper()
        sku = data["sku"].strip().upper()
        key = device_key(sku, serial)
        if not key:
            return None
        return "scan", dict(entity=key, ip=source, model=sku, mode="rgb",
                            name=f"Govee {sku} · {serial[-4:]}", color_modes=["rgb"],
                            transition=False, effects=[], available=True, on=None)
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
                elif kind == "scan" and len(found) < 128 and source not in found:
                    found[source] = value
                    sock.sendto(packet("devStatus"), (source, 4003))
        devices = {}
        for source, item in found.items():
            if source in statuses or item["model"] in COLOR_MODELS:
                item["on"] = statuses.get(source)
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


def transmit(ip, data):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.sendto(data, (ip, 4003))


class Output:
    """One session per target. Avoid resending power and brightness each frame."""
    def __init__(self, item):
        self.ip = item["ip"]
        self.initialized = False
        self.armed = False
        self.refresh = 0

    def send(self, params):
        if not params.get("brightness_pct"):
            transmit(self.ip, packet("turn", value=0))
            return
        if not self.initialized:
            transmit(self.ip, packet("turn", value=1))
            time.sleep(.05)
            transmit(self.ip, packet("brightness", value=params["brightness_pct"]))
            time.sleep(.035)
            self.initialized = True
        if "bands" in params:
            if time.monotonic() >= self.refresh:
                transmit(self.ip, dream(0xb1, b"\x01"))
                self.armed = True
                self.refresh = time.monotonic() + 30
                time.sleep(.05)
            transmit(self.ip, bands(params["bands"]))
        else:
            r, g, b = params["rgb_color"]
            transmit(self.ip, packet("colorwc", color=dict(r=r, g=g, b=b), colorTemInKelvin=0))

    def close(self):
        if self.armed:
            transmit(self.ip, dream(0xb1, b"\x00"))
            self.armed = False
