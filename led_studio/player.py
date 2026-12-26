"""Plays saved rooms and light effects.

At most one room plays at a time, next to any number of light effects. A light
follows the room if the room includes it, and otherwise its own effect. After a
room, each light goes back to what it was doing. After an effect it is off. One
worker thread per light makes every call for that light, so commands and the
final restore can never overlap.
"""
import json
import logging
import sqlite3
import threading
import time

if __package__:
    from . import govee
    from .common import ENTITY, Problem, event, integer
else:
    import govee
    from common import ENTITY, Problem, event, integer

SAMPLES = 256
MAX_LIGHTS = 24
KINDS = ("room", "effect")
# Regular lights share a budget. Cloud integrations have tight daily quotas.
CALLS_PER_SECOND = 6
CLOUD_INTERVAL = 15
# DreamView packets go straight to the light, so they can be much faster.
STREAM_INTERVAL = .04
STREAM_PER_SECOND = 250
# An unchanged color is repeated, in case the light lost power or missed it.
REPEAT = 60
RESTORE_LIMIT = 600
COLOR_FIELDS = {"hs": "hs_color", "xy": "xy_color", "rgb": "rgb_color", "rgbw": "rgbw_color",
                "rgbww": "rgbww_color", "color_temp": "color_temp_kelvin"}


def local_key(key):
    return isinstance(key, str) and key.startswith("govee.")


def triplet(color):
    if not isinstance(color, list) or len(color) != 3:
        raise Problem(400, "Invalid color")
    for value in color:
        integer(value, 0, 255)


def between(a, b, part):
    """The colors of all zones between two samples."""
    return [[round(x + (y - x) * part) for x, y in zip(*pair)] for pair in zip(a, b)]


def check_plan(plan):
    """Validate an animation sampled by the editor. Returns only known fields."""
    if not isinstance(plan, dict) or not isinstance(plan.get("targets"), list):
        raise Problem(400, "Invalid animation")
    targets = plan["targets"]
    if not 1 <= len(targets) <= MAX_LIGHTS:
        raise Problem(400, f"Choose 1 to {MAX_LIGHTS} lights")
    result, seen = [], set()
    for item in targets:
        key = item.get("entity") if isinstance(item, dict) else None
        local = local_key(key)
        if not isinstance(key, str) or not (local or ENTITY.fullmatch(key)) or key in seen:
            raise Problem(400, "Unknown or duplicate light")
        seen.add(key)
        # One frame is a fixed color. Otherwise the frames cover a full cycle.
        frames = item.get("frames")
        if not isinstance(frames, list) or len(frames) not in (1, SAMPLES):
            raise Problem(400, "Invalid animation frames")
        target = dict(entity=key, level=integer(item.get("level"), 1, 100), frames=frames)
        if item.get("zones") is not None:
            zones = integer(item["zones"], 2, govee.MAX_ZONES)
            if not local:
                raise Problem(400, "DreamView needs a direct Govee light")
            for frame in frames:
                if not isinstance(frame, list) or len(frame) != zones:
                    raise Problem(400, "Mismatched DreamView zone count")
                for color in frame:
                    triplet(color)
            target["zones"] = zones
            if item.get("separate") is True:
                target["separate"] = True
        elif item.get("white") is True and not local:
            for kelvin in frames:
                integer(kelvin, 1000, 20000)
            target["white"] = True
        else:
            for color in frames:
                triplet(color)
        for flag in ("cloud", "transition"):
            if item.get(flag) is True and not local:
                target[flag] = True
        # The Home Assistant entity of a light that is driven directly.
        alias = item.get("alias")
        if local and isinstance(alias, str) and ENTITY.fullmatch(alias):
            target["alias"] = alias
        result.append(target)
    return dict(period_ms=integer(plan.get("period_ms"), 2800, 85000), targets=result)


def check_item(body):
    key, name, kind = (body.get(k) for k in ("id", "name", "kind"))
    if not isinstance(key, str) or not 1 <= len(key) <= 64 or not key.isprintable():
        raise Problem(400, "Invalid design")
    if not isinstance(name, str) or not name.isprintable() or not 1 <= len(name.strip()) <= 52:
        raise Problem(400, "Enter a name of 1 to 52 characters")
    if kind not in KINDS:
        raise Problem(400, "Expected a room or a light effect")
    return key, name.strip(), kind, check_plan(body.get("plan"))


def home_light(target):
    """The Home Assistant entity of a target, if it has one."""
    return target.get("alias") if local_key(target["entity"]) else target["entity"]


def home_lights(plan):
    return [name for t in plan["targets"] if (name := home_light(t))]


class Run:
    """One room or effect that is on."""
    def __init__(self, key, name, kind, plan, start=None):
        self.id, self.name, self.kind, self.plan = key, name, kind, plan
        self.period = plan["period_ms"] / 1000
        self.tracks = {t["entity"]: t for t in plan["targets"]}
        self.start = time.monotonic() if start is None else start


class HomeLight:
    def __init__(self, key, ha, link):
        self.key, self.ha, self.link = key, ha, link

    def read(self):
        """Describe the light so that it can be put back later."""
        try:
            state = self.ha("states/" + self.key)
        except Problem as exc:
            if exc.code == 404:
                raise Problem(409, "Not in Home Assistant") from None
            raise
        if not isinstance(state, dict) or state.get("state") not in ("on", "off"):
            raise Problem(409, "Unavailable in Home Assistant")
        a = state.get("attributes") or {}
        data = {}
        if isinstance(a.get("brightness"), int):
            data["brightness"] = a["brightness"]
        effect, field = a.get("effect"), COLOR_FIELDS.get(a.get("color_mode"))
        if isinstance(effect, str) and effect.lower() not in ("off", "none", "solid") and effect in (
                a.get("effect_list") or []):
            data["effect"] = effect
        elif a.get("color_mode") == "white" and "brightness" in data:
            data = {"white": data["brightness"]}
        elif field and a.get(field) is not None:
            data[field] = a[field]
        return {"on": state["state"] == "on", "data": data}

    def send(self, track, frame, interval):
        data = {"brightness_pct": track["level"],
                "color_temp_kelvin" if track.get("white") else "rgb_color": frame}
        if track.get("transition"):
            data["transition"] = min(5, interval) if len(track["frames"]) > 1 else 1
        return self.link.call(self.key, "turn_on", data)

    def restore(self, before):
        self.read()  # Home Assistant silently ignores commands to unavailable lights.
        if before["on"]:
            return self.link.call(self.key, "turn_on", before["data"])
        return self.link.call(self.key, "turn_off", {})

    def reset(self):
        pass

    def close(self):
        pass


class LanLight:
    def __init__(self, key, scan):
        self.key, self.scan, self.output = key, scan, None

    def read(self):
        item = self.scan(age=4).get(self.key)
        if not item:
            raise Problem(409, "Govee light not found on the network")
        if not self.output or self.output.ip != item["ip"]:
            self.output = govee.Output(item)
        return dict(item["status"] or {})

    def send(self, track, frame, interval):
        if not self.output:
            self.read()
        field = "bands" if "zones" in track else "rgb_color"
        self.output.send({"brightness_pct": track["level"], field: frame,
                          "separate": track.get("separate", False)})
        return True

    def restore(self, before):
        if not self.output:
            self.read()
        self.output.restore(before)

    def reset(self):
        """Something else changed the light, so send its power and level again."""
        if self.output:
            self.output.reset()

    def close(self):
        if self.output:
            self.output.close()


class Player:
    def __init__(self, file, ha, scan, link, enabled=True):
        self.file, self.ha, self.scan, self.link = file, ha, scan, link
        self.enabled = enabled  # Preview only never touches a light.
        self.cond = threading.Condition()
        self.closing = False
        self.rev = 0  # Increases whenever the companion needs to know something.
        self.playing = {}  # id -> Run
        self.owned = {}  # light -> (Run, track, interval)
        self.lit = set()  # Lights with an effect, even while a room covers it.
        self.workers, self.rows, self.pokes = {}, {}, set()
        self.recent = {}  # light -> (time, state) of the last restore
        with self.db() as db:
            db.execute("CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY, name, kind, hash, plan)")
            db.execute("CREATE TABLE IF NOT EXISTS playing(id TEXT PRIMARY KEY, name, kind, plan)")
            db.execute("CREATE TABLE IF NOT EXISTS baselines(entity TEXT PRIMARY KEY, state)")
            self.items = {key: dict(name=name, kind=kind, hash=digest, lights=home_lights(json.loads(plan)))
                          for key, name, kind, digest, plan
                          in db.execute("SELECT id,name,kind,hash,plan FROM items ORDER BY rowid")}
            self.baselines = {key: json.loads(state) for key, state
                              in db.execute("SELECT entity,state FROM baselines")}

    def db(self):
        return Database(self.file)

    # Saved rooms and effects

    def save(self, body):
        key, name, kind, plan = check_item(body)
        digest = body.get("hash")
        if not isinstance(digest, str) or len(digest) > 64:
            raise Problem(400, "Invalid design")
        with self.cond:
            with self.db() as db:
                db.execute("INSERT INTO items VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET "
                           "name=excluded.name,kind=excluded.kind,hash=excluded.hash,plan=excluded.plan",
                           (key, name, kind, digest, json.dumps(plan)))
            self.items[key] = dict(name=name, kind=kind, hash=digest, lights=home_lights(plan))
            if key in self.playing:
                self._play(key, name, kind, plan)
            else:
                self._refresh()
        event(logging.INFO, "saved", id=key, kind=kind, lights=len(plan["targets"]))

    def remove(self, key):
        with self.cond:
            if self.items.pop(key, None) is None:
                return
            with self.db() as db:
                db.execute("DELETE FROM items WHERE id=?", (key,))
            self._end([key])
        event(logging.INFO, "removed", id=key)

    # Turning things on and off

    def start(self, body):
        """Play a saved design by its ID, or an unsaved one from the editor."""
        if "plan" in body:
            item = check_item(body)
        else:
            key = body.get("id")
            with self.cond, self.db() as db:
                row = db.execute("SELECT id,name,kind,plan FROM items WHERE id=?", (key,)).fetchone() if (
                    isinstance(key, str)) else None
            if not row:
                raise Problem(404, "This design is not saved yet")
            item = (*row[:3], json.loads(row[3]))
        with self.cond:
            if not self.enabled:
                raise Problem(403, "Preview only is enabled in app configuration")
            if self.closing:
                raise Problem(503, "LED Studio is shutting down")
            self._play(*item)
        event(logging.INFO, "started", id=item[0], kind=item[2], lights=len(item[3]["targets"]))

    def _play(self, key, name, kind, plan, store=True):
        old = self.playing.get(key)
        run = Run(key, name, kind, plan, old and old.start)
        replaced = [r.id for r in self.playing.values() if r.id != key and r.kind == kind and
                    (kind == "room" or r.tracks.keys() & run.tracks.keys())]
        for other in replaced:
            del self.playing[other]
        self.playing[key] = run
        if store:
            with self.db() as db:
                db.executemany("DELETE FROM playing WHERE id=?", [(k,) for k in replaced])
                db.execute("INSERT OR REPLACE INTO playing VALUES(?,?,?,?)",
                           (key, name, kind, json.dumps(plan)))
        self._refresh()

    def stop(self, key):
        with self.cond:
            if key in self.playing:
                event(logging.INFO, "stopped", id=key)
            self._end([key])

    def _end(self, keys):
        with self.db() as db:
            db.executemany("DELETE FROM playing WHERE id=?", [(k,) for k in keys])
        for key in keys:
            self.playing.pop(key, None)
        self._refresh()

    def outside(self, changes):
        """Something other than LED Studio changed these lights during these runs."""
        with self.cond:
            ended = {}
            for light, start in changes:
                claim = self.owned.get(light)
                if claim and claim[0].kind == "room":
                    self.pokes.add(light)  # A room keeps its lights until it stops.
                    continue
                if claim and claim[0].start != start:
                    continue  # Turned on again since then.
                # An effect gives way, and leaves this light as it is now.
                self._forget(light)
                self.recent.pop(light, None)
                if claim:
                    ended[claim[0].id] = light
            for key, light in ended.items():
                event(logging.INFO, "stopped", id=key, entity=light, reason="light changed")
            self._end(ended)

    def _turn_off(self, lights):
        """An effect works like a switch, so its lights are off after it."""
        with self.db() as db:
            for key in lights & self.baselines.keys():
                self.baselines[key] = dict(self.baselines[key], on=False)
                db.execute("UPDATE baselines SET state=? WHERE entity=?", (json.dumps(self.baselines[key]), key))

    def _forget(self, light):
        if self.baselines.pop(light, None) is not None:
            with self.db() as db:
                db.execute("DELETE FROM baselines WHERE entity=?", (light,))

    def resume(self):
        """Continue what was on before a restart, and finish pending restores."""
        if not self.enabled:
            return
        with self.cond:
            with self.db() as db:
                rows = db.execute("SELECT id,name,kind,plan FROM playing ORDER BY rowid").fetchall()
            for key, name, kind, plan in rows:
                self._play(key, name, kind, json.loads(plan), store=False)
            self._refresh()
        if rows:
            event(logging.INFO, "resumed", count=len(rows))

    def _refresh(self):
        """Decide who drives each light and how often. Call with the lock held."""
        owned = {}
        for run in sorted(self.playing.values(), key=lambda r: r.kind == "room"):
            owned.update((key, (run, track)) for key, track in run.tracks.items())
        streams = {k: STREAM_INTERVAL if len(t["frames"]) > 1 else .2 for k, (_, t) in owned.items() if "zones" in t}
        crowded = max(1, sum(1 / v for v in streams.values()) / STREAM_PER_SECOND)
        moving = [t for k, (_, t) in owned.items() if k not in streams and len(t["frames"]) > 1]
        cloud = sum("cloud" in t for t in moving)
        shared = max(.5, (len(moving) - cloud) / (CALLS_PER_SECOND - min(3, cloud / CLOUD_INTERVAL)))
        def interval(key, track):
            if key in streams:
                return streams[key] * crowded
            if len(track["frames"]) == 1:
                return 5
            return CLOUD_INTERVAL if "cloud" in track else shared
        self.owned = {k: (run, track, interval(k, track)) for k, (run, track) in owned.items()}
        lit = {key for run in self.playing.values() if run.kind == "effect" for key in run.tracks}
        self._turn_off(self.lit - lit)
        self.lit = lit
        needed = {*self.owned, *self.baselines} if self.enabled and not self.closing else set()
        for key in needed - self.workers.keys():
            self.rows[key] = dict(entity=key, state="starting", accepted=0, failed=0, latency_ms=None,
                                  since=time.monotonic())
            self.workers[key] = threading.Thread(target=self._work, args=(key,), daemon=True)
            self.workers[key].start()
        for key in needed - self.owned.keys():
            self.rows[key]["state"] = "restoring"
        self.rev += 1
        self.cond.notify_all()

    # One light

    def _work(self, key):
        light = LanLight(key, self.scan) if local_key(key) else HomeLight(key, self.ha, self.link)
        row = self.rows[key]
        previous = track = None
        due = sent = failures = 0
        give_up = None
        clean = True  # Nothing to release before this worker ends.
        while True:
            with self.cond:
                if self.closing:
                    break
                claim = self.owned.get(key)
                before = self.baselines.get(key)
                if not claim and before is None and clean:
                    del self.workers[key], self.rows[key]
                    break
                if (claim and claim[1]) is not track:
                    track = claim and claim[1]
                    due = failures = 0
                    give_up = None if claim else time.monotonic() + RESTORE_LIMIT
                if key in self.pokes:
                    self.pokes.discard(key)
                    light.reset()
                    previous, due = None, 0
                wait = due - time.monotonic()
                if wait > 0:
                    self.cond.wait(wait)
                    continue
            now = time.monotonic()
            try:
                if not claim:
                    light.close()
                    clean = True
                    if before is None:
                        continue
                    self._note(row, state="restoring")
                    restored = light.restore(before)
                    with self.cond:
                        # Somebody else may have changed the light first.
                        if restored is not False and key in self.baselines:
                            self.recent[key] = (time.monotonic(), before)
                        self._forget(key)
                        self.rev += 1
                        self.cond.notify_all()
                    previous, failures = None, 0
                    continue
                run, track, interval = claim
                if before is None:
                    if not self._capture(key, light, track):
                        continue
                    now = time.monotonic()
                frames = track["frames"]
                position = (now - run.start) % run.period / run.period * len(frames)
                index = min(int(position), len(frames) - 1)
                frame = frames[index]
                if "zones" in track and len(frames) > 1:
                    frame = between(frame, frames[(index + 1) % len(frames)], position - index)
                command = (frame, track["level"])
                due = run.start + (int((now - run.start) / interval) + 1) * interval
                if command == previous and now - sent < REPEAT and "zones" not in track:
                    continue
                clean = False
                if light.send(track, frame, interval) is False:
                    # Someone just changed the light. Word of it is on its way.
                    due = time.monotonic() + .5
                    continue
                end = time.monotonic()
                previous, sent, failures = command, now, 0
                if end >= due:
                    due = run.start + (int((end - run.start) / interval) + 1) * interval
                with self.cond:
                    row["accepted"] += 1
                self._note(row, state="playing", item=run.id, latency_ms=round((end - now) * 1000))
            except Exception as exc:
                if not isinstance(exc, (Problem, OSError)):
                    event(logging.ERROR, "worker_failure", entity=key, reason=type(exc).__name__)
                reason = exc.msg if isinstance(exc, Problem) else type(exc).__name__
                failures += 1
                with self.cond:
                    row["failed"] += 1
                self._note(row, last_error=reason, **(dict(state="retrying", item=claim[0].id) if claim
                                                      else dict(state="restoring")))
                event(logging.WARNING if failures == 1 else logging.DEBUG, "light_error", entity=key,
                      reason=reason, consecutive=failures)
                now = time.monotonic()
                due = now + min(60, 2 ** failures)
                if give_up and now >= give_up:
                    event(logging.WARNING, "restore_abandoned", entity=key, reason=reason)
                    with self.cond:
                        self._forget(key)
        try:
            light.close()
        except OSError:
            event(logging.WARNING, "dreamview_release_failed", entity=key)

    def _note(self, row, **fields):
        with self.cond:
            if row["state"] == "retrying" and fields["state"] == "playing":
                row.pop("last_error", None)
            row.update(fields)

    def _capture(self, key, light, track):
        """Remember how the light looks now, before its first command."""
        when, state = self.recent.pop(key, (0, None))
        # Some lights keep reporting the previous animation for a while.
        lagging = "cloud" in track or local_key(key)
        if state is None or not lagging or time.monotonic() - when > 30:
            state = light.read()
        with self.cond:
            if self.closing or key not in self.owned:
                return False
            self.baselines[key] = state
            with self.db() as db:
                db.execute("INSERT OR REPLACE INTO baselines VALUES(?,?)", (key, json.dumps(state)))
            return True

    # Reporting

    def status(self):
        with self.cond:
            now = time.monotonic()
            rows = []
            for row in self.rows.values():
                seconds = max(1, now - row["since"])
                rows.append(dict({k: v for k, v in row.items() if k != "since"},
                                 hz=round(row["accepted"] / seconds, 2),
                                 route="Govee LAN" if local_key(row["entity"]) else "Home Assistant"))
            active = [dict(id=r.id, name=r.name, kind=r.kind, elapsed=round(now - r.start, 3),
                           period_ms=r.plan["period_ms"],
                           lights=list(r.tracks)) for r in self.playing.values()]
            return dict(active=active, tracks=rows, items={k: v["hash"] for k, v in self.items.items()})

    def shared(self):
        """What the companion shows in Home Assistant."""
        with self.cond:
            items = [dict(id=key, name=item["name"], kind=item["kind"], lights=item["lights"],
                          on=key in self.playing)
                     for key, item in self.items.items()]
            # A light that is about to be put back still belongs to LED Studio.
            lights = {key: dict(key=key, kind="restore", run=None, grace=60) for key in self.baselines
                      if not local_key(key)}
            for key, (run, track, _) in self.owned.items():
                if name := home_light(track):
                    # A light that was just turned on may still report that it is off.
                    # A direct light can have a cloud integration in Home Assistant.
                    lights[name] = dict(key=key, kind=run.kind, run=run.start,
                                        grace=60 if "cloud" in track or local_key(key) else 15)
            return dict(rev=self.rev, items=items, lights=lights)

    def close(self, timeout=2):
        with self.cond:
            self.closing = True
            self.cond.notify_all()
            workers = list(self.workers.values())
        deadline = time.monotonic() + timeout
        for worker in workers:
            worker.join(max(0, deadline - time.monotonic()))


class Database:
    """A short transaction that also closes its connection."""
    def __init__(self, file):
        self.file = file

    def __enter__(self):
        self.conn = sqlite3.connect(self.file, timeout=5)
        return self.conn

    def __exit__(self, kind, *_):
        try:
            self.conn.rollback() if kind else self.conn.commit()
        finally:
            self.conn.close()
