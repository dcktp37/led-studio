"""LED Studio Ingress server. The Supervisor credential never leaves this process."""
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
import threading
import time

if __package__:
    from . import govee
    from .common import ENTITY, EVENTS, INGRESS, LOG, LOG_LOCK, Problem, core, event
    from .link import Link
    from .player import Database, Player
else:
    import govee
    from common import ENTITY, EVENTS, INGRESS, LOG, LOG_LOCK, Problem, core, event
    from link import Link
    from player import Database, Player

VERSION = "0.4.0-alpha.2"
WEB = Path(__file__).parent / "web"
KEYS = {"ledExtras", "ledDraft2", "ledScenesV1", "ledPathsV1", "deviceProfilesV1", "bindings", "effectDraftV1"}
RGB = {"hs", "xy", "rgb", "rgbw", "rgbww"}


def parse_light(row):
    key = row.get("entity_id", "")
    if not ENTITY.fullmatch(key):
        return None
    a = row.get("attributes") or {}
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
    members = a.get("entity_id")
    members = [v for v in members if isinstance(v, str)] if isinstance(members, list) else []
    return dict(model=model[:128], transition=bool(flags & 32), effects=effects, entity=key, name=str(a.get("friendly_name") or key)[:100],
                mode=kind, color_modes=sorted(modes & RGB), available=row.get("state") in ("on", "off"),
                on=row.get("state") == "on", minK=min(low, high), maxK=max(low, high),
                **({"members": members} if members else {}))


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
                              links | list,
                              area_id(s.entity_id) or '',
                              is_hidden_entity(s.entity_id)]] %}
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


def registry_pairs(value):
    return [(p[0], p[1]) for p in value if isinstance(p, list) and len(p) == 2
            and all(isinstance(v, str) for v in p)] if isinstance(value, list) else []


def registry_source(domain, identifiers, connections):
    pairs = registry_pairs(identifiers)
    if not isinstance(domain, str) or not domain:
        domains = {key for key, _ in pairs if key in SOURCES}
        domain = domains.pop() if len(domains) == 1 else ""
    if domain in ("group", "template", "led_studio", "demo", "switch_as_x"):
        return None
    if domain == "mqtt" and any(k == "mqtt" and v.lower().startswith("zigbee2mqtt_")
                                for k, v in pairs):
        return "Zigbee · Zigbee2MQTT"
    if domain.endswith("_ble") or any(k == "bluetooth" for k, _ in registry_pairs(connections)):
        return "Bluetooth"
    return SOURCES.get(domain, "Home Assistant")


MAC = re.compile(r"(?!(?:00[:-])+00$|(?:ff[:-])+ff$)[0-9a-f]{2}(?:[:-][0-9a-f]{2}){5}(?:(?:[:-][0-9a-f]{2}){2})?", re.I)
# Used when two entries for one light work equally well. Matter is local.
# Hubitat passes on lights that Home Assistant often also reaches directly.
SOURCE_RANK = {"Matter": 0, "Hubitat": 2}


def find_twins(lights, facts):
    """Link entries that different integrations made for the same light.

    Home Assistant merges devices only if integrations report the same address
    or identifier. Hubs and cloud services often report an ID of their own. The
    name is then the only thing that two entries have in common.
    """
    by_key = {d["entity"]: d for d in lights}
    cluster = {key: {key} for key in facts}

    def link(keys):
        keys = set().union(*(cluster[key] for key in keys))
        # One integration with several matching lights means several outputs.
        if len({facts[key]["domain"] for key in keys}) == len(keys) > 1:
            for key in keys:
                cluster[key] = keys

    shared, named = {}, {}
    for key, fact in facts.items():
        for proof in fact["proofs"]:
            shared.setdefault(proof, []).append(key)
        d = by_key[key]
        named.setdefault((" ".join(d["name"].casefold().split()), d["mode"]), []).append(key)
    for keys in shared.values():
        link(keys)
    for keys in named.values():
        if len({facts[key]["area"] for key in keys} - {""}) < 2:
            link(keys)
    for key, keys in cluster.items():
        if len(keys) > 1:
            by_key[key]["twins"] = sorted(keys, key=lambda k: (
                "hidden" in by_key[k], not by_key[k]["available"], SOURCE_RANK.get(by_key[k]["source"], 1), k))


def attach_registry(lights, rows):
    """Enrich the UI directory. Never export raw registry IDs or serial numbers."""
    by_key = {d["entity"]: d for d in lights}
    groups, facts = {}, {}
    for row in rows:
        if not isinstance(row, list) or len(row) < 3 or not all(isinstance(v, str) for v in row[:3]):
            continue
        d = by_key.get(row[0])
        if d is None:
            continue
        d["model"] = " ".join(dict.fromkeys(v for v in row[1:3] + [d["model"]] if v))[:128]
        if len(row) not in (6, 11):
            continue
        registry, identifiers, serial = row[3:6]
        domain, manufacturer, links, area, hidden = row[6:] if len(row) == 11 else ("", "", [], "", False)
        if domain == "led_studio":
            lights.remove(d)  # Never offer our own output as a light.
            continue
        if hidden is True:
            d["hidden"] = True
        if isinstance(registry, str) and registry:
            source = registry_source(domain, identifiers, links)
            if source:
                d["source"] = source
                if isinstance(domain, str) and domain and "members" not in d:
                    pairs = registry_pairs(identifiers) + registry_pairs(links)
                    macs = {value.lower().replace("-", ":") for _, value in pairs if MAC.fullmatch(value)}
                    facts[d["entity"]] = dict(domain=domain, area=area, proofs=macs | {registry})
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
                facts.pop(key, None)
            facts.pop(parent, None)
    find_twins(lights, facts)


def settle_groups(lights):
    """Keep the members of a group that can be used directly. Without any, it counts as a light."""
    usable = {d["entity"] for d in lights if "hidden" not in d}
    for d in lights:
        members = [key for key in d.pop("members", []) if key in usable and key != d["entity"]]
        if members:
            d["members"] = members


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
        self.last_scan = None
        self.count = 0
        with Database(self.file) as db:
            db.execute("CREATE TABLE IF NOT EXISTS workspace(id INTEGER PRIMARY KEY, rev INT, data TEXT)")
            db.execute("INSERT OR IGNORE INTO workspace VALUES(1,0,'{}')")
        self.link = Link(ha, VERSION)
        self.player = Player(self.file, ha, self.discover_lan, self.link, enabled=not self.preview)
        event(logging.INFO, "startup", version=VERSION, log_level=self.level, preview_only=self.preview)

    def begin(self):
        self.player.resume()
        self.link.run(self.player)

    def close(self):
        """Stop without restoring. Whatever is on continues after a restart."""
        self.player.close()
        self.link.close()

    def workspace(self, update=None):
        with self.lock, Database(self.file) as db:
            rev, data = db.execute("SELECT rev,data FROM workspace WHERE id=1").fetchone()
            if update is None:
                known = {k: v for k, v in json.loads(data).items() if k in KEYS}
                return {"rev": rev, "data": known, "preview": self.preview, "version": VERSION}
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
            rows = self.ha("template", {"template": REGISTRY_TEMPLATE}, 2)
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

    def lights(self, *, include_models=False):
        start = time.monotonic()
        try:
            states = self.ha("states")
            if not isinstance(states, list):
                raise Problem(502, "Invalid states response")
            all_lights = [v for row in states if (v := parse_light(row))]
            lights = [d for d in all_lights if d["mode"] in ("rgb", "white", "dim")]
        except Problem as ex:
            self.last_scan = ex.msg
            event(logging.ERROR, "discovery_failed", reason=ex.msg)
            raise
        if include_models and lights:
            self.attach_models(lights)
        settle_groups(lights)
        self.count, self.last_scan = len(lights), "OK"
        event(logging.INFO, "discovery", lights=len(lights),
              color=sum(d["mode"] == "rgb" for d in lights),
              power_only=sum(d["mode"] == "binary" for d in all_lights),
              unknown=sum(d["mode"] == "unknown" for d in all_lights),
              unavailable=sum(not l["available"] for l in lights),
              ms=round((time.monotonic()-start)*1000))
        return sorted(lights, key=lambda x: x["entity"])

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

    def playback(self, body):
        if body.get("action") == "start":
            self.player.start(body)
        elif body.get("action") == "stop":
            self.player.stop(body.get("id"))
        else:
            raise Problem(400, "Expected start or stop")
        return self.playback_status()

    def items(self, body):
        """Store a saved room or effect together with its sampled animation."""
        if body.get("remove") is True:
            self.player.remove(body.get("id"))
        else:
            self.player.save(body)
        return self.playback_status()

    def playback_status(self):
        return dict(self.player.status(), companion=self.link.companion)

    def test(self, body):
        """Turn one direct Govee light blue, to find out which one it is."""
        if self.preview:
            raise Problem(403, "Preview only is enabled in app configuration")
        key = body.get("entity")
        item = self.discover_lan(age=15).get(key) if isinstance(key, str) else None
        if not item:
            raise Problem(409, "Govee light missing. Scan again in Devices.")
        if any(row["entity"] == key for row in self.player.status()["tracks"]):
            raise Problem(409, "This light is playing. Stop it first.")
        try:
            govee.Output(item).send(dict(brightness_pct=35, rgb_color=[0, 0, 255]))
        except OSError as exc:
            raise Problem(502, f"Govee LAN send failed ({type(exc).__name__})") from None
        return {"sent": True}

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
        if self.command == "POST" and route in {"/api/workspace", "/api/items", "/api/playback", "/api/govee", "/api/test"}:
            if self.headers.get("X-LED-Studio") != "1" or self.headers.get_content_type() != "application/json":
                raise Problem(403, "Expected an editor request")
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 8_000_000:
                raise Problem(413, "Invalid request size")
            payload = json.loads(self.rfile.read(length))
            if not isinstance(payload, dict):
                raise Problem(400, "Expected JSON object")
            if route == "/api/govee":
                age = 0 if payload.get("refresh") is True else 5
                return self.reply(200, list(app.discover_lan(age=age).values()))
            action = dict(workspace=app.workspace, items=app.items, playback=app.playback, test=app.test)
            return self.reply(200, action[route[5:]](payload))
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
    server.studio.begin()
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
        server.studio.close()
        server.server_close()
