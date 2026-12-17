"""Time-based, single RGB effect with serialized handoff to room or manual control."""
import asyncio
import logging
import math
from time import monotonic

_LOG = logging.getLogger(__name__)
FOLLOW = "Follow room"
MANUAL = "Manual"
PREFIX = "Studio · "


def number(value, low, high):
    return type(value) is int and low <= value <= high


def rgb(value):
    return isinstance(value, list) and len(value) == 3 and all(number(c, 0, 255) for c in value)


def validate(cycle):
    if not isinstance(cycle, dict) or set(cycle) != {"name", "frames", "interval_ms", "period_ms", "level"}:
        raise ValueError("Invalid effect")
    name = cycle["name"]
    frames = cycle["frames"]
    if not (isinstance(name, str) and name.isprintable() and 1 <= len(name.strip()) <= 48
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
            try:
                if cycle is not None:
                    started = self.clock()
                    await self._step(self.generation, cycle, started, context)
                elif manual is not None:
                    action, params = manual
                    await self.send(action, params, context)
                self.mode = mode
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

    async def room(self, params, context):
        async with self.lock:
            if self.closed or self.mode != FOLLOW:
                return False
            await self.send("turn_on", params, context)
            return True
