"""LED Studio Ingress server. The Supervisor credential never leaves this process."""
from collections import deque
from datetime import datetime, timezone
from http.client import HTTPConnection, HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import errno
import json
import logging
import mimetypes
import os
from pathlib import Path
import re
import signal
import sqlite3
import threading
import time

if __package__:
    from . import govee
else:
    import govee

VERSION = "0.3.0-alpha.1"
WEB = Path(__file__).parent / "web"
INGRESS = "172.30.32.2"
LOG = logging.getLogger("ledstudio")
EVENTS = deque(maxlen=300)
LOG_LOCK = threading.Lock()
ENTITY = re.compile(r"light\.[a-z0-9_]+")
KEYS = {"ledExtras", "ledDraft2", "ledScenesV1", "ledPathsV1", "deviceProfilesV1", "bindings", "automationV1"}
RGB = {"hs", "xy", "rgb", "rgbw", "rgbww"}


def event(level, name, **fields):
    if not LOG.isEnabledFor(level):
        return
    row = dict(time=datetime.now(timezone.utc).isoformat(timespec="seconds"),
               level=logging.getLevelName(level), event=name, **fields)
    with LOG_LOCK:
        EVENTS.append(row)
        LOG.log(level, json.dumps(row, separators=(",", ":")))


class Problem(Exception):
    def __init__(self, code, msg):
        self.code, self.msg = code, msg
        super().__init__(msg)


def integer(v, low, high):
    if type(v) is not int or not low <= v <= high:
        raise Problem(400, "Invalid numeric setting")
    return v


def parse_light(row):
    key = row.get("entity_id", "")
    if not ENTITY.fullmatch(key):
        return None
    a = row.get("attributes") or {}
    if "led_studio_source" in a:
        return None  # Dashboard mirrors must never be selected as output devices.
    # A color bulb can be off, unavailable, or in white mode during discovery.
    # Current color and RGB attributes alone do not describe its controls.
    reported = a.get("supported_color_modes")
    modes = {v for v in reported if isinstance(v, str)} if isinstance(reported, list) else set()
    if modes & RGB:
        kind = "rgb"
    elif "color_temp" in modes:
        kind = "white"
    elif "brightness" in modes:
        kind = "dim"
    elif "onoff" in modes:
        kind = "binary"
    else:
        kind = "unknown"
    def temperature(name, fallback):
        value = a.get(name)
        return value if type(value) is int and 1000 <= value <= 20000 else fallback
    low = temperature("min_color_temp_kelvin", 2700)
    high = temperature("max_color_temp_kelvin", 6500)
    flags = a.get("supported_features", 0)
    flags = flags if type(flags) is int else 0
    effects = a.get("effect_list")
    effects = [v for v in effects if isinstance(v, str) and 0 < len(v) <= 150] if (
        flags & 4 and isinstance(effects, list)) else []
    model = " ".join(v for k in ("model", "model_id") if isinstance(v := a.get(k), str))
    return dict(model=model[:128], transition=bool(flags & 32), effects=effects, entity=key, name=str(a.get("friendly_name") or key)[:100],
                mode=kind, color_modes=sorted(modes & RGB), available=row.get("state") in ("on", "off"),
                on=row.get("state") == "on", minK=min(low, high), maxK=max(low, high))


REGISTRY_TEMPLATE = """{% set ns = namespace(rows=[]) %}
{% for s in states.light %}
{% set ce = config_entry_id(s.entity_id) %}
{% set links = device_attr(s.entity_id,'connections') or [] %}
{% set ns.rows = ns.rows + [[s.entity_id,device_attr(s.entity_id,'model') or '',
                              device_attr(s.entity_id,'model_id') or '',
                              device_id(s.entity_id) or '',
                              (device_attr(s.entity_id,'identifiers') or []) | list,
                              device_attr(s.entity_id,'serial_number') or '',
                              config_entry_attr(ce,'domain') if ce else '',
                              device_attr(s.entity_id,'manufacturer') or '',
                              links | map('first') | select('eq','bluetooth') | list | count > 0]] %}
{% endfor %}{{ ns.rows | to_json }}"""

# Names describe the reporting integration. A registry entry is not a
# live radio probe. Never send registry IDs or connection addresses to JS.
SOURCES = {
    "zha": "Zigbee · ZHA", "zwave_js": "Z-Wave JS", "zwave": "Z-Wave",
    "matter": "Matter", "wled": "WLED", "hue": "Hue", "esphome": "ESPHome",
    "shelly": "Shelly", "mqtt": "MQTT", "hubitat": "Hubitat",
    "bluetooth": "Bluetooth", "led_ble": "Bluetooth", "switchbot": "SwitchBot",
    "goveelife": "GoveeLife", "govee": "Govee", "govee_light_local": "Govee Local",
    "lifx": "LIFX", "tuya": "Tuya", "nanoleaf": "Nanoleaf", "wiz": "WiZ",
}


def registry_source(domain, identifiers, bluetooth):
    pairs = [(p[0], p[1]) for p in identifiers if isinstance(p, list) and len(p) == 2
             and all(isinstance(v, str) for v in p)] if isinstance(identifiers, list) else []
    if not isinstance(domain, str) or not domain:
        domains = {key for key, _ in pairs if key in SOURCES}
        domain = domains.pop() if len(domains) == 1 else ""
    if domain in ("group", "template", "led_studio", "demo", "switch_as_x"):
        return None
    if domain == "mqtt" and any(k == "mqtt" and v.lower().startswith("zigbee2mqtt_")
                                for k, v in pairs):
        return "Zigbee · Zigbee2MQTT"
    if bluetooth is True or domain.endswith("_ble"):
        return "Bluetooth"
    return SOURCES.get(domain, "Home Assistant")


def attach_registry(lights, rows):
    """Enrich the UI directory. Never export raw registry IDs or serial numbers."""
    by_key = {d["entity"]: d for d in lights}
    groups = {}
    for row in rows:
        if not isinstance(row, list) or len(row) < 3 or not all(isinstance(v, str) for v in row[:3]):
            continue
        d = by_key.get(row[0])
        if d is None:
            continue
        d["model"] = " ".join(dict.fromkeys(v for v in row[1:3] + [d["model"]] if v))[:128]
        if len(row) not in (6, 9):
            continue
        registry, identifiers, serial = row[3:6]
        if isinstance(registry, str) and registry:
            domain, manufacturer, bluetooth = row[6:] if len(row) == 9 else ("", "", False)
            source = registry_source(domain, identifiers, bluetooth)
            if source:
                d["source"] = source
                if isinstance(manufacturer, str) and manufacturer:
                    d["manufacturer"] = manufacturer[:80]
            if d["mode"] == "rgb":
                groups[d["entity"]] = registry
        if d["mode"] != "rgb":
            continue
        models = set(re.findall(r"\bH[0-9][A-Z0-9]{3,5}\b", d["model"].upper().replace("_", " ")))
        if len(models) > 1 or not isinstance(identifiers, list):
            continue
        ids = [v[1] for v in identifiers if isinstance(v, list) and len(v) == 2 and
               v[0] in ("goveelife", "govee_light_local", "govee")]
        trusted = {key for value in ids if (key := govee.controller_id(value))}
        identities = (trusted | {govee.controller_id(serial)}) - {None}
        if len(identities) != 1:
            continue
        identity = identities.pop()
        if models:
            d["lanKey"] = govee.device_key(models.pop(), identity)
        elif trusted:
            # Intersect opaque full-ID keys with the current LAN scan. An
            # unqualified serial number alone is insufficient without a model.
            d["lanCandidates"] = [govee.device_key(sku, identity)
                                  for sku in sorted(govee.COLOR_MODELS)]

    # A common name alone cannot prove two lights belong to the same fixture.
    parts = {}
    for entity, group in groups.items():
        match = re.fullmatch(r"(.+)_segment_(\d{1,4})", entity)
        if match and groups.get(match[1]) == group:
            parts.setdefault(match[1], []).append((int(match[2]), entity))
    for parent, pairs in parts.items():
        pairs.sort()
        first = pairs[0][0]
        if (2 <= len(pairs) <= 32 and first in (0, 1) and
                all(n == i + first for i, (n, _) in enumerate(pairs))):
            by_key[parent]["segments"] = [key for _, key in pairs]
            for _, key in pairs:
                by_key[key]["segmentOf"] = parent
                by_key[key].pop("lanKey", None)
                by_key[key].pop("lanCandidates", None)


def command(source, device):
    if not device["available"]:
        raise Problem(409, "Unavailable")
    target = {"entity_id": device["entity"]}
    level = integer(source.get("level"), 0, 100)
    if level == 0:
        return "turn_off", target
    if device["mode"] != "binary":
        target["brightness_pct"] = level
    if "effect" in source:
        if source["effect"] not in device["effects"]:
            raise Problem(400, "Unsupported device effect")
        target["effect"] = source["effect"]
        return "turn_on", target
    if device["mode"] == "rgb":
        color = source.get("rgb")
        if not isinstance(color, list) or len(color) != 3:
            raise Problem(400, "Invalid RGB")
        target["rgb_color"] = [integer(x, 0, 255) for x in color]
    if device["mode"] == "white":
        k = integer(source.get("kelvin"), 1000, 20000)
        target["color_temp_kelvin"] = max(device["minK"], min(device["maxK"], k))
    return "turn_on", target


def ingress_binding():
    token = os.environ.get("SUPERVISOR_TOKEN")
    if not token:
        return "127.0.0.1", 8099  # isolated container smoke test
    # Host networking is for Govee multicast. Only bind HTTP on the
    # Supervisor bridge, never on the LAN or an externally supplied address.
    for attempt in range(5):
        conn = HTTPConnection(INGRESS, timeout=4)
        try:
            conn.request("GET", "/addons/self/info", headers={"Authorization": "Bearer " + token})
            response = conn.getresponse()
            if response.status == 200:
                data = json.load(response)["data"]
                port = data["ingress_port"]
                if type(port) is int and 62000 <= port <= 65500:
                    return "172.30.32.1", port
        except (OSError, HTTPException, TypeError, KeyError, ValueError):
            pass
        finally:
            conn.close()
        time.sleep(1)
    raise RuntimeError("Supervisor ingress port unavailable. Check Supervisor and retry.")


def core(path, payload=None):
    token = os.environ.get("SUPERVISOR_TOKEN")
    if not token:
        raise Problem(503, "Supervisor token missing")
    conn = HTTPConnection(INGRESS, timeout=2 if path == "template" else 7)
    try:
        headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json"}
        conn.request("POST" if payload else "GET", "/core/api/" + path,
                     json.dumps(payload) if payload else None, headers)
        response = conn.getresponse()
        if not 200 <= response.status < 300:
            raise Problem(502, f"Home Assistant HTTP {response.status}")
        if payload and path != "template" and not path.endswith("?return_response"):
            return None
        return json.load(response)
    except (OSError, HTTPException, ValueError) as exc:
        raise Problem(502, "Home Assistant unavailable: " + type(exc).__name__) from None
    finally:
        conn.close()


# The browser samples one periodic cycle using the same renderer as the canvas.
# One worker per light allows slow integrations to miss ticks without queuing work.
INTERVALS = (500, 1000, 2000, 5000, 15000, 30000)
DURATIONS = (30, 300, 900, 3600, 0)
SAMPLES = 256


def local_key(key):
    return isinstance(key, str) and key.startswith("govee.")


def send_local(output, params):
    try:
        output.send(params)
    except OSError as exc:
        raise Problem(502, f"Govee LAN send failed ({type(exc).__name__})") from None


def compile_tracks(body, devices):
    period = integer(body.get("period_ms"), 2800, 85000) / 1000
    duration = integer(body.get("duration"), 0, 3600)
    targets = body.get("targets")
    if duration not in DURATIONS or not isinstance(targets, list) or not 1 <= len(targets) <= 8:
        raise Problem(400, "Choose a playback timer and 1 to 8 lights")
    tracks = {}
    regular_rate = stream_rate = 0
    for item in targets:
        if not isinstance(item, dict):
            raise Problem(400, "Invalid track")
        key = item.get("entity")
        if not isinstance(key, str) or key not in devices or key in tracks:
            raise Problem(400, "Unknown or duplicate light")
        device = devices[key]
        if not device["available"] or device["mode"] not in ("rgb", "white"):
            raise Problem(409, "Light unavailable or incompatible. Refresh discovery.")
        interval = integer(item.get("interval_ms"), 50, 30000)
        frames = item.get("frames")
        stream = item.get("dreamview") is True
        if stream:
            if not local_key(key) or interval not in (50, 100, 200):
                raise Problem(400, "DreamView needs a direct Govee light at 5, 10 or 20 fps")
            zones = integer(item.get("zones"), 2, govee.MAX_ZONES)
            stream_rate += 1000 / interval
        elif interval in INTERVALS:
            regular_rate += 1000 / interval
        else:
            raise Problem(400, "Invalid sampling rate or cycle")
        if not isinstance(frames, list) or len(frames) != SAMPLES:
            raise Problem(400, "Invalid sampling rate or cycle")
        level = integer(item.get("level"), 1, 100)
        field = "rgb" if device["mode"] == "rgb" else "kelvin"
        commands = []
        for frame in frames:
            if stream:
                if not isinstance(frame, list) or len(frame) != zones:
                    raise Problem(400, "Mismatched DreamView zone count")
                for color in frame:
                    if not isinstance(color, list) or len(color) != 3:
                        raise Problem(400, "Invalid DreamView RGB triplet")
                    for value in color:
                        integer(value, 0, 255)
                commands.append(dict(entity_id=key, brightness_pct=level, bands=frame))
                continue
            _, params = command({"level": level, field: frame}, device)
            if device["transition"]:
                params["transition"] = min(5, interval / 1000)
            commands.append(params)
        tracks[key] = (interval / 1000, commands)
    if stream_rate > 80:
        raise Problem(400, "Reduce DreamView to a combined 80 frames per second or less")
    if regular_rate > 6.000001:
        raise Problem(400, "Reduce update rates to a combined 6 commands per second or less")
    return period, duration, tracks


class Playback:
    def __init__(self, ha, period, duration, tracks, *, devices=None):
        self.managed = {key for key in tracks if (devices or {}).get(key, {}).get("dashboard")}
        self.dashboard = {k: devices[k]["dashboard"] for k in self.managed}
        self.policy = {k: devices[k].get("policy", {}) for k in self.managed}
        self.outputs = {k: govee.Output(devices[k]) for k in tracks if local_key(k)}
        self.ha = ha
        self.period = period
        self.duration = duration
        self.tracks = tracks
        self.lock = threading.Lock()
        self.cancel = threading.Event()
        self.start_time = time.monotonic()
        self.ended = None
        self.remaining = len(tracks)
        self.stats = {key: dict(entity=key, interval_ms=round(interval * 1000),
                                accepted=0, failed=0, skipped=0, unchanged=0,
                                latency_ms=None, state="playing")
                      for key, (interval, _) in tracks.items()}
        for key, row in self.stats.items():
            row["managed"] = key in self.managed
            row["route"] = ("DreamView" if local_key(key) and "bands" in tracks[key][1][0] else
                            "Govee LAN" if local_key(key) else "Home Assistant")

    def start(self):
        event(logging.INFO, "playback_started", lights=len(self.tracks),
              duration_s=self.duration, period_s=self.period,
              routes=[row["route"] for row in self.stats.values()])
        for key in self.tracks:
            threading.Thread(target=self.worker, args=(key,), daemon=True).start()

    def status(self):
        with self.lock:
            elapsed = (self.ended or time.monotonic()) - self.start_time
            rows = [dict(v, hz=round(v["accepted"] / max(elapsed, 1), 2))
                    for v in self.stats.values()]
            return dict(active=self.ended is None, stopping=self.cancel.is_set() and self.ended is None,
                        elapsed=round(elapsed), duration=self.duration, tracks=rows)

    def worker(self, key):
        interval, frames = self.tracks[key]
        row = self.stats[key]
        output = self.outputs.get(key)
        previous = None
        failures = 0
        due = self.start_time
        reason = "finished"
        try:
            while not self.cancel.is_set():
                deadline = self.start_time + self.duration if self.duration else float("inf")
                if self.cancel.wait(max(0, min(deadline, due) - time.monotonic())):
                    break
                now = time.monotonic()
                if now >= deadline or self.cancel.is_set():
                    break
                index = int(((now - self.start_time) % self.period) / self.period * SAMPLES)
                params = frames[min(index, SAMPLES - 1)]
                due = now + interval
                if key not in self.managed and params == previous and (not output or "bands" not in params):
                    with self.lock:
                        row["unchanged"] += 1
                    continue
                try:
                    if output:
                        send_local(output, params)
                    elif key in self.managed:
                        # Keep the room clock running during a dashboard override.
                        # The companion serializes this check with manual commands.
                        reply = self.ha("services/led_studio/room_frame?return_response", {
                            "source": key, "params": {**self.policy[key], **{k: v for k, v in params.items() if k != "entity_id"}}})
                        accepted = (reply or {}).get("service_response", {}).get("accepted")
                        if type(accepted) is not bool:
                            raise Problem(502, "Missing dashboard acknowledgement")
                        with self.lock:
                            state = "playing" if accepted else "overridden"
                            info = reply["service_response"]
                            if row["state"] != state:
                                event(logging.INFO, "room_handoff", entity=key, state=state)
                            row.update(state=state, mode=info.get("mode"), rule=info.get("rule"),
                                       remaining=info.get("remaining"))
                        if not accepted:
                            failures = 0
                            due = max(due, time.monotonic() + .1)
                            continue
                    else:
                        self.ha("services/light/turn_on", params)
                except Problem as exc:
                    failures += 1
                    with self.lock:
                        row["failed"] += 1
                        row["last_error"] = exc.msg
                    event(logging.WARNING, "playback_error", entity=key, reason=exc.msg,
                          consecutive=failures)
                    if failures >= 3:
                        reason = "failed"
                        break
                    due = time.monotonic() + max(interval, 2 ** failures)
                    continue
                previous, failures = params, 0
                end = time.monotonic()
                skipped = 0
                if end >= due:
                    skipped = int((end - due) // interval) + 1
                    due += skipped * interval
                ms = round((end - now) * 1000)
                with self.lock:
                    row["accepted"] += 1
                    row["skipped"] += skipped
                    row["latency_ms"] = ms
                if row["accepted"] == 1 or row["accepted"] % 30 == 0:
                    event(logging.INFO if row["accepted"] == 1 else logging.DEBUG, "playback_sample", entity=key, latency_ms=ms,
                          route=row["route"], updates=row["accepted"], skipped=row["skipped"])
        except Exception as exc:
            reason = "failed"
            with self.lock:
                row["failed"] += 1
                row["last_error"] = type(exc).__name__
            event(logging.ERROR, "playback_failure", entity=key, reason=type(exc).__name__)
        finally:
            if output:
                try:
                    output.close()
                except OSError:
                    reason = "failed"
                    event(logging.WARNING, "dreamview_release_failed", entity=key)
            with self.lock:
                row["state"] = "stopped" if self.cancel.is_set() else reason
                self.remaining -= 1
                if not self.remaining:
                    self.ended = time.monotonic()
                    event(logging.INFO, "playback_ended", elapsed_s=round(self.ended - self.start_time),
                          accepted=sum(v["accepted"] for k,v in self.stats.items() if not local_key(k)),
                          lan_sent=sum(v["accepted"] for k,v in self.stats.items() if local_key(k)),
                          failed=sum(v["failed"] for v in self.stats.values()))


class Studio:
    def __init__(self, directory, ha=core):
        self.ha = ha
        self.lan = govee.Directory()
        self.started = time.monotonic()
        directory.mkdir(parents=True, exist_ok=True)
        opts = directory / "options.json"
        settings = json.loads(opts.read_text()) if opts.exists() else {}
        self.preview = settings.get("preview_only") is not False
        self.level = settings.get("log_level", "info")
        LOG.setLevel(self.level.upper())
        self.file = directory / "studio.sqlite"
        self.lock = threading.Lock()
        self.applying = threading.Lock()
        self.player = None
        self.last = -100
        self.last_scan = None
        self.count = 0
        with sqlite3.connect(self.file) as db:
            db.execute("CREATE TABLE IF NOT EXISTS workspace(id INTEGER PRIMARY KEY, rev INT, data TEXT)")
            db.execute("INSERT OR IGNORE INTO workspace VALUES(1,0,'{}')")
        event(logging.INFO, "startup", version=VERSION, log_level=self.level, preview_only=self.preview)

    def workspace(self, update=None):
        with self.lock, sqlite3.connect(self.file) as db:
            rev, data = db.execute("SELECT rev,data FROM workspace WHERE id=1").fetchone()
            if update is None:
                return {"rev": rev, "data": json.loads(data), "preview": self.preview, "version": VERSION}
            if update.get("rev") != rev:
                raise Problem(409, "Another editor saved changes. Reload before editing.")
            doc = update.get("data")
            if not isinstance(doc, dict) or not set(doc).issubset(KEYS):
                raise Problem(400, "Invalid workspace")
            for key, value in doc.items():
                if not isinstance(value, str):
                    raise Problem(400, "Invalid workspace entry")
                decoded = json.loads(value)
                expected = list if key in {"ledExtras", "ledScenesV1"} else dict
                if not isinstance(decoded, expected):
                    raise Problem(400, "Invalid workspace structure")
            new = json.dumps(doc, ensure_ascii=False)
            db.execute("UPDATE workspace SET rev=?,data=? WHERE id=1", (rev + 1, new))
        event(logging.DEBUG, "workspace_saved", revision=rev+1, size=len(new))
        return {"rev": rev+1}

    def attach_models(self, lights):
        # One fixed, read-only query per UI scan. No user input enters Jinja.
        # Some installations restrict template access. Color discovery still works.
        try:
            rows = self.ha("template", {"template": REGISTRY_TEMPLATE})
        except Problem as err:
            event(logging.DEBUG, "model_lookup_unavailable", reason=err.msg)
            return
        if not isinstance(rows, list):
            return
        attach_registry(lights, rows)
        sources = {}
        for d in lights:
            if d.get("source") and d["available"]:
                sources[d["source"]] = sources.get(d["source"], 0) + 1
        event(logging.INFO, "registry_profiles", sources=sources,
              identities=sum("lanKey" in d for d in lights),
              segmented=sum("segments" in d for d in lights))

    def lights(self, *, for_output=False, include_models=False):
        start = time.monotonic()
        try:
            states = self.ha("states")
            if not isinstance(states, list):
                raise Problem(502, "Invalid states response")
            all_lights = [v for row in states if (v := parse_light(row))]
            mirrors = {row["attributes"]["led_studio_source"]: row["entity_id"] for row in states
                       if str(row.get("entity_id", "")).startswith("light.")
                       and isinstance((row.get("attributes") or {}).get("led_studio_source"), str)}
            # The home-wide companion accepts original entities. Older installs
            # expose only per-light mirrors. Check once per discovery or action,
            # never per animation frame.
            try:
                services = self.ha("services")
                shared = any(item.get("domain") == "led_studio"
                             and {"describe", "control", "room_frame", "publish_effect"}
                             <= set(item.get("services", {})) for item in services)
            except (Problem, TypeError, AttributeError):
                shared = False
                event(logging.WARNING, "companion_lookup_failed")
            for d in all_lights:
                if shared and d["mode"] == "rgb":
                    d["dashboard"] = d["entity"]
                elif d["entity"] in mirrors:
                    d["dashboard"] = mirrors[d["entity"]]
            lights = [d for d in all_lights if d["mode"] in ("rgb", "white", "dim")]
        except Problem as ex:
            self.last_scan = ex.msg
            event(logging.ERROR, "discovery_failed", reason=ex.msg)
            raise
        if include_models and lights:
            self.attach_models(lights)
        self.count, self.last_scan = len(lights), "OK"
        event(logging.INFO, "discovery", lights=len(lights),
              color=sum(d["mode"] == "rgb" for d in lights),
              power_only=sum(d["mode"] == "binary" for d in all_lights),
              unknown=sum(d["mode"] == "unknown" for d in all_lights),
              unavailable=sum(not l["available"] for l in lights),
              ms=round((time.monotonic()-start)*1000))
        # Keep previously saved power-only targets usable for confirmed frames.
        # They are never offered for new links or for background playback.
        return sorted(all_lights if for_output else lights, key=lambda x: x["entity"])

    def discover_lan(self, age=5):
        try:
            devices = self.lan.scan(age)
        except OSError as exc:
            problem = ("UDP 4002 is busy. Another Govee LAN listener may be using it."
                       if exc.errno == errno.EADDRINUSE
                       else "LAN discovery failed. Check the local network and try again.")
            event(logging.WARNING, "govee_scan_failed", reason=problem, errno=exc.errno)
            raise Problem(503, problem) from None
        event(logging.INFO, "govee_scan", lights=len(devices),
              models=sorted(item["model"] for item in devices.values()))
        return devices

    def targets_for(self, items, *, include_legacy=False):
        if not isinstance(items, list) or not items or not all(isinstance(t, dict) for t in items):
            raise Problem(400, "Invalid targets")
        keys = [t.get("entity") for t in items]
        devices = {}
        if any(local_key(k) for k in keys):
            devices.update(self.discover_lan(age=15))
            if any(local_key(k) and k not in devices for k in keys):
                raise Problem(409, "Linked Govee light missing. Scan again in Devices. No fallback sent.")
        if any(not local_key(k) for k in keys):
            devices.update((d["entity"], d) for d in self.lights(for_output=include_legacy))
        return devices

    def playback_status(self):
        player = self.player
        return player.status() if player else {"active": False, "tracks": []}

    def require_idle(self):
        if self.playback_status()["active"]:
            raise Problem(409, "Stop playback before sending a new scene")

    def playback(self, body):
        action = body.get("action")
        if action == "stop":
            with self.applying:
                if self.player:
                    self.player.cancel.set()
                return self.playback_status()
        if action in ("resume", "release"):
            key = body.get("entity")
            with self.applying:
                player = self.player
                expected = "overridden" if action == "resume" else "playing"
                if (self.preview or not player or not isinstance(key, str)
                        or key not in player.dashboard or player.cancel.is_set()
                        or not any(row["entity"] == key and row["state"] == expected
                                   for row in player.status()["tracks"])):
                    raise Problem(409, "Dashboard playback changed. Refresh and try again.")
                effect = "Follow room" if action == "resume" else "Manual"
                if player.dashboard[key] == key:
                    self.ha("services/led_studio/control", {"source": key, "effect": effect})
                else:
                    self.ha("services/light/turn_on", {"entity_id": player.dashboard[key], "effect": effect})
                event(logging.INFO, "handoff_requested", entity=key, effect=effect)
                return player.status()
        if action != "start":
            raise Problem(400, "Expected start, release, resume or stop")
        if self.preview:
            raise Problem(403, "Preview only is enabled in app configuration")
        if not self.applying.acquire(False):
            raise Problem(429, "Another command is in progress")
        try:
            self.require_idle()
            devices = self.targets_for(body.get("targets"))
            compiled = compile_tracks(body, devices)
            scene = body.get("scene", "draft")
            if not isinstance(scene, str) or not 1 <= len(scene) <= 80:
                raise Problem(400, "Invalid scene identifier")
            for target in body["targets"]:
                device = devices[target["entity"]]
                rule = target.get("rejoin", "manual")
                if rule not in ("manual", "power", "next", "always", "15", "30", "60"):
                    raise Problem(400, "Unknown rejoin rule")
                if target.get("dashboard") and device.get("dashboard") != target["dashboard"]:
                    raise Problem(409, "Dashboard light changed. Refresh discovery first.")
                if device.get("dashboard"):
                    device["policy"] = {"scene": scene, "rejoin": rule}
            self.player = Playback(self.ha, *compiled, devices=devices)
            self.player.start()
            return self.playback_status()
        finally:
            self.applying.release()

    def publish(self, body):
        if self.preview:
            raise Problem(403, "Preview only is enabled in app configuration")
        name = body.get("name")
        if not isinstance(name, str) or not name.isprintable() or not 1 <= len(name.strip()) <= 52:
            raise Problem(400, "Enter an effect name of 1 to 52 characters")
        target = body.get("target")
        key = target.get("entity") if isinstance(target, dict) else None
        if not isinstance(key, str) or not ENTITY.fullmatch(key):
            raise Problem(400, "Choose one Home Assistant light")
        source = next((d for d in self.lights() if d["entity"] == key), None)
        if not source or source["mode"] != "rgb" or not source.get("dashboard"):
            raise Problem(409, "Set up the LED Studio integration and refresh discovery")
        if body.get("remove") is True:
            self.ha("services/led_studio/remove_effect", {"source": key, "name": "Studio · " + name.strip()})
            event(logging.INFO, "effect_removed", entity=key)
            return {"removed": True}
        period = body.get("period_ms")
        compile_tracks({"period_ms": period, "duration": 0, "targets": [target]}, {key: source})
        cycle = {field: target[field] for field in ("interval_ms", "level", "frames")}
        cycle.update(name=name.strip(), period_ms=period)
        self.ha("services/led_studio/publish_effect", {"source": key, "cycle": cycle})
        event(logging.INFO, "effect_published", entity=key)
        return {"dashboard": source["dashboard"], "name": cycle["name"]}

    def apply(self, body):
        if self.preview:
            raise Problem(403, "Preview only is enabled in app configuration")
        targets = body.get("targets")
        if not isinstance(targets, list) or not 1 <= len(targets) <= 32:
            raise Problem(400, "Select 1 to 32 linked lights")
        if not self.applying.acquire(False):
            raise Problem(429, "Another frame is being applied")
        try:
            self.require_idle()
            if time.monotonic() - self.last < 1:
                raise Problem(429, "Wait one second between frames")
            devices = self.targets_for(targets, include_legacy=True)
            seen, work, results = set(), [], []
            for src in targets:
                if not isinstance(src, dict):
                    raise Problem(400, "Invalid target")
                key = src.get("entity")
                if not isinstance(key, str) or key not in devices or key in seen:
                    raise Problem(400, "Unknown or duplicate light. Refresh Devices.")
                seen.add(key)
                if not devices[key]["available"]:
                    event(logging.WARNING, "service_skipped", entity=key, reason="Unavailable")
                    results.append(dict(entity=key, error="Unavailable"))
                    continue
                if devices[key]["mode"] == "unknown":
                    event(logging.WARNING, "service_skipped", entity=key, reason="Unknown capabilities")
                    results.append(dict(entity=key, error="Unknown capabilities"))
                    continue
                action, params = command(src, devices[key])
                if devices[key].get("dashboard", key) != key and "effect" in params:
                    raise Problem(409, "Select Manual and start native effects on the original light")
                work.append((action, params))
            self.last = time.monotonic()
            event(logging.INFO, "apply_start", requested=len(targets))
            for action, params in work:
                key = params["entity_id"]
                start = time.monotonic()
                try:
                    if local_key(key):
                        send_local(govee.Output(devices[key]), params)
                        results.append(dict(entity=key, sent=True))
                        event(logging.INFO, "govee_datagram_sent", entity=key, action=action)
                        continue
                    # Snapshots also take manual control from a dashboard effect.
                    destination = devices[key].get("dashboard", key)
                    if devices[key].get("dashboard") == key:
                        manual = {k: v for k, v in params.items() if k != "entity_id"}
                        if action == "turn_off":
                            manual = {"power": "off"}
                        self.ha("services/led_studio/control", {"source": key, "manual": manual})
                    else:
                        self.ha("services/light/" + action, {**params, "entity_id": destination})
                    results.append(dict(entity=key, accepted=True))
                    event(logging.DEBUG, "service_accepted", entity=key, action=action,
                          ms=round((time.monotonic()-start)*1000))
                except Problem as ex:
                    results.append(dict(entity=key, error=ex.msg))
                    event(logging.WARNING, "service_failed", entity=key, reason=ex.msg)
            failed = sum("error" in r for r in results)
            event(logging.WARNING if failed else logging.INFO, "apply_complete",
                  accepted=sum(bool(r.get("accepted")) for r in results),
                  lan_sent=sum(bool(r.get("sent")) for r in results), failed=failed)
            return {"results": results}
        finally:
            self.applying.release()

    def status(self):
        with LOG_LOCK:
            return dict(version=VERSION, uptime=round(time.monotonic()-self.started),
                        level=self.level, preview=self.preview, discovery=self.last_scan,
                        lights=self.count, events=list(EVENTS))


class Handler(BaseHTTPRequestHandler):
    server_version = "LEDStudio"
    sys_version = ""
    timeout = 12

    def log_message(self, *args):
        pass  # Ingress URLs and incoming headers must never appear in logs.

    def reply(self, status, body, mime="application/json"):
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def handle_route(self):
        app = self.server.studio
        if self.client_address[0] != INGRESS:
            raise Problem(403, "Ingress required")
        route = self.path.split("?", 1)[0]
        if self.command == "GET":
            if route == "/api/workspace":
                return self.reply(200, app.workspace())
            if route == "/api/playback":
                return self.reply(200, app.playback_status())
            if route == "/api/lights":
                return self.reply(200, app.lights(include_models=True))
            if route == "/api/logs":
                return self.reply(200, app.status())
            file = "index.html" if route == "/" else route[1:]
            if re.fullmatch(r"[a-z]+\.(js|html|css)", file) and (WEB / file).is_file():
                return self.reply(200, (WEB / file).read_bytes(), mimetypes.guess_type(file)[0])
        if self.command == "POST" and route in {"/api/workspace", "/api/apply", "/api/playback", "/api/govee", "/api/publish"}:
            if self.headers.get("X-LED-Studio") != "1" or self.headers.get_content_type() != "application/json":
                raise Problem(403, "Expected an editor request")
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 4_000_000:
                raise Problem(413, "Invalid request size")
            payload = json.loads(self.rfile.read(length))
            if not isinstance(payload, dict):
                raise Problem(400, "Expected JSON object")
            if route == "/api/publish":
                return self.reply(200, app.publish(payload))
            if route == "/api/govee":
                age = 0 if payload.get("refresh") is True else 5
                return self.reply(200, list(app.discover_lan(age=age).values()))
            if route == "/api/playback":
                return self.reply(200, app.playback(payload))
            return self.reply(200, app.workspace(payload) if route.endswith("workspace") else app.apply(payload))
        raise Problem(404, "Not found")

    def dispatch(self):
        try:
            self.handle_route()
        except Problem as err:
            event(logging.WARNING, "request_rejected", status=err.code, reason=err.msg)
            self.reply(err.code, {"error": err.msg})
        except (ValueError, RecursionError):
            self.reply(400, {"error": "Malformed request"})
        except (ConnectionError, TimeoutError):
            event(logging.WARNING, "connection_interrupted")
        except Exception as exc:
            event(logging.ERROR, "request_failure", reason=type(exc).__name__)
            self.reply(500, {"error": "Internal failure. See app logs."})

    do_GET = do_POST = dispatch


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    os.umask(0o077)
    server = ThreadingHTTPServer(ingress_binding(), Handler)
    server.studio = Studio(Path("/data"))
    event(logging.INFO, "ingress_ready", port=server.server_port)
    try:
        server.studio.lights()
    except Problem:
        pass
    def terminate(*_):
        raise SystemExit

    signal.signal(signal.SIGTERM, terminate)
    try:
        server.serve_forever()
    finally:
        player = server.studio.player
        if player:
            player.cancel.set()
            deadline = time.monotonic() + 2
            while player.status()["active"] and time.monotonic() < deadline:
                time.sleep(.02)
        server.server_close()
