"""Time-based, single RGB effect with serialized handoff to room or manual control."""
import asyncio
import logging
import math
from time import monotonic

_LOG = logging.getLogger(__name__)
FOLLOW = "Follow room"
MANUAL = "Manual"
PREFIX = "Studio · "
RULES = {"manual", "power", "next", "always", "15", "30", "60"}


def number(value, low, high):
    return type(value) is int and low <= value <= high


def rgb(value):
    return isinstance(value, list) and len(value) == 3 and all(number(c, 0, 255) for c in value)


def validate(cycle):
    if not isinstance(cycle, dict) or set(cycle) != {"name", "frames", "interval_ms", "period_ms", "level"}:
        raise ValueError("Invalid effect")
    name = cycle["name"]
    frames = cycle["frames"]
    if not (isinstance(name, str) and name.isprintable() and 1 <= len(name.strip()) <= 52
            and number(cycle["period_ms"], 2800, 85000)
            and number(cycle["level"], 1, 100)
            and type(cycle["interval_ms"]) is int
            and cycle["interval_ms"] in (500, 1000, 2000, 5000, 15000, 30000)
            and isinstance(frames, list) and len(frames) == 256 and all(map(rgb, frames))):
        raise ValueError("Invalid RGB effect")
    return PREFIX + name.strip()


class Controller:
    """Only one writer may command this source. Rejoining uses the next live room frame."""

    def __init__(self, send, changed, schedule, clock=monotonic):
        self.send, self.changed, self.schedule, self.clock = send, changed, schedule, clock
        self.lock = asyncio.Lock()
        self.mode = FOLLOW
        self.cancel = None
        self.generation = 0
        self.closed = False
        self.scene = None
        self.rule = "manual"
        self.held_scene = None
        self.hold_start = None
        self.held_rule = "manual"
        self.powered_off = False

    def _hold(self, action, explicit=False):
        # A deliberate release (e.g. TV sync) stays independent until Follow room.
        cycled = self.powered_off and action == "turn_on"
        self.powered_off = action == "turn_off"
        self._stop(MANUAL)
        self.held_scene = self.scene
        self.held_rule = "manual" if explicit else self.rule
        self.hold_start = self.clock()
        if cycled and self.held_rule == "power":
            self.mode = FOLLOW

    async def outside(self, action):
        """Yield to an exact source light command observed on the HA bus."""
        async with self.lock:
            if not self.closed:
                self._hold(action)
                self.changed()

    def remaining(self):
        if self.mode == MANUAL and self.held_rule.isdecimal() and not self.powered_off:
            return max(0, math.ceil(int(self.held_rule) * 60 - (self.clock() - self.hold_start)))
        return None

    def _stop(self, mode):
        self.generation += 1
        if self.cancel:
            self.cancel()
            self.cancel = None
        self.mode = mode

    async def close(self):
        self.closed = True
        async with self.lock:
            self._stop(MANUAL)

    async def select(self, mode, context, *, cycle=None, manual=None):
        async with self.lock:
            if self.closed:
                return
            self._stop(MANUAL)
            self.held_rule = "manual"
            try:
                if cycle is not None:
                    started = self.clock()
                    await self._step(self.generation, cycle, started, context)
                elif manual is not None:
                    action, params = manual
                    await self.send(action, params, context)
                if mode == MANUAL:
                    self._hold(manual[0] if manual else None, explicit=manual is None)
                else:
                    self.mode = mode
                    self.powered_off = False
            finally:
                self.changed()

    async def _step(self, generation, cycle, started, context):
        interval = cycle["interval_ms"] / 1000
        elapsed = self.clock() - started
        index = int((elapsed * 1000 % cycle["period_ms"]) * 256 / cycle["period_ms"])
        await self.send("turn_on", {"rgb_color": cycle["frames"][index],
                                    "brightness_pct": cycle["level"]}, context)

        async def tick(_now):
            async with self.lock:
                if self.closed or generation != self.generation:
                    return
                self.cancel = None
                try:
                    await self._step(generation, cycle, started, context)
                except Exception:
                    self._stop(MANUAL)
                    self.changed()
                    _LOG.exception("LED Studio stopped a dashboard effect after an output error")

        # Skip missed intervals instead of replaying queued colors after a slow call.
        elapsed = self.clock() - started
        delay = interval * (math.floor(elapsed / interval) + 1) - elapsed
        self.cancel = self.schedule(delay, tick)

    async def room(self, params, context, *, scene="draft", rule="manual"):
        async with self.lock:
            if self.closed:
                return False
            self.scene, self.rule = scene, rule
            if self.mode == MANUAL and not self.powered_off:
                if (self.remaining() == 0 or self.held_rule == "always" or
                        (self.held_rule == "next" and self.held_scene != scene)):
                    self.mode = FOLLOW
                    self.changed()
            if self.mode != FOLLOW:
                return False
            await self.send("turn_on", params, context)
            return True
