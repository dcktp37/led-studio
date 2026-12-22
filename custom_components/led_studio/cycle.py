"""Time-based, single RGB effect with serialized handoff to and from the room."""
import asyncio
import logging
import math
from time import monotonic

_LOG = logging.getLogger(__name__)
ROOM = "Room"
MANUAL = "Manual"
PREFIX = "Studio · "
# Room frames arrive at least every 30 seconds. If the app disappears without
# releasing the light, its own effect returns after this many seconds.
LEASE = 65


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
    """Only one writer may command this source. The room owns it until released."""

    def __init__(self, send, schedule, clock=monotonic):
        self.send, self.schedule, self.clock = send, schedule, clock
        self.lock = asyncio.Lock()
        self.mode = MANUAL
        self.effect = None  # (name, cycle) playing now, or waiting for the room to stop
        self.cancel = None
        self.lease = None
        self.generation = 0
        self.closed = False

    @property
    def waiting(self):
        return self.effect[0] if self.mode == ROOM and self.effect else None

    def _stop(self, mode, effect=None):
        self.generation += 1
        for cancel in (self.cancel, self.lease):
            if cancel:
                cancel()
        self.cancel = self.lease = None
        self.mode = mode
        self.effect = effect

    async def close(self):
        self.closed = True
        async with self.lock:
            self._stop(MANUAL)

    async def outside(self):
        """Yield to an exact source light command observed on the HA bus."""
        async with self.lock:
            if self.closed:
                return
            if self.mode == ROOM:
                self.effect = None
            else:
                self._stop(MANUAL)

    async def manual(self, action, params, context):
        """Stop the light's own effect, then send one command."""
        async with self.lock:
            if self.closed:
                return
            if self.mode == ROOM:
                self.effect = None
            else:
                self._stop(MANUAL)
            if action:
                await self.send(action, params, context)

    async def play(self, name, cycle, context):
        """Start a saved effect. During a room animation it waits for the room to stop."""
        async with self.lock:
            if self.closed:
                return
            if self.mode == ROOM:
                self.effect = (name, cycle)
            else:
                await self._play(name, cycle, context)

    async def update(self, name, cycle):
        """Use a newly saved version of an effect that is already in use."""
        async with self.lock:
            if self.closed or not self.effect or self.effect[0] != name:
                return
            if self.mode == ROOM:
                self.effect = (name, cycle)
                return
            try:
                await self._play(name, cycle, None)
            except Exception:  # The effect is saved even if the light didn't respond.
                _LOG.exception("LED Studio could not restart an updated effect")

    async def forget(self, name):
        async with self.lock:
            if self.effect and self.effect[0] == name:
                if self.mode == ROOM:
                    self.effect = None
                else:
                    self._stop(MANUAL)

    async def _play(self, name, cycle, context):
        self._stop(name, (name, cycle))
        try:
            await self._step(self.generation, cycle, self.clock(), context)
        except Exception:
            self._stop(MANUAL)
            raise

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
                    _LOG.exception("LED Studio stopped a light effect after an output error")

        # Skip missed intervals instead of replaying queued colors after a slow call.
        elapsed = self.clock() - started
        delay = interval * (math.floor(elapsed / interval) + 1) - elapsed
        self.cancel = self.schedule(delay, tick)

    async def room(self, params, context):
        """Take the light for the room, remembering an effect that was playing."""
        async with self.lock:
            if self.closed:
                return False
            if self.mode != ROOM:
                self._stop(ROOM, self.effect)
            self._renew()
            await self.send("turn_on", params, context)
            return True

    def _renew(self):
        if self.lease:
            self.lease()
        generation = self.generation

        async def expire(_now):
            async with self.lock:
                if self.closed or generation != self.generation or self.lease is not lease:
                    return
                self.lease = None
                try:
                    await self._release()
                except Exception:
                    _LOG.exception("LED Studio could not resume a light effect")

        self.lease = lease = self.schedule(LEASE, expire)

    async def release(self):
        """The room stopped. Return to the light's own effect, if it had one."""
        async with self.lock:
            if not self.closed and self.mode == ROOM:
                await self._release()

    async def _release(self):
        effect = self.effect
        self._stop(MANUAL)
        if effect:
            await self._play(*effect, None)
