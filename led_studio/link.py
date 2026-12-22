"""Keeps the companion integration up to date and carries out its requests.

The companion shows saved rooms and effects as switches. It answers a request
when somebody uses one, or changes a light that LED Studio is driving, so
nothing here has to poll Home Assistant.
"""
from itertools import groupby
import logging
import threading
import uuid

if __package__:
    from .common import Problem, event
else:
    from common import Problem, event

WAIT = 25


class Link:
    def __init__(self, ha, version):
        self.ha, self.version = ha, version
        self.session = uuid.uuid4().hex
        self.companion = None  # The version of the companion, once it answers.
        self.direct = 0  # Light commands on their way without the companion.
        self.player = None
        self.boot, self.ack = None, 0
        self.lock = threading.Lock()
        self.stopped = threading.Event()

    def run(self, player):
        self.player = player
        for loop in (self._listen, self._push):
            threading.Thread(target=loop, daemon=True).start()

    def call(self, entity, service, data):
        """Command a light. Returns False if somebody else just changed it."""
        if self.companion:
            try:
                reply = self.ha("led_studio/frame", dict(entity=entity, service=service, data=data), 12)
                return reply.get("accepted") is not False
            except Problem as exc:
                if exc.code != 404:
                    raise
                self.companion = None
        with self.lock:
            self.direct += 1
        try:
            self.ha("services/light/" + service, dict(data, entity_id=entity), 12)
        finally:
            with self.lock:
                self.direct -= 1
        return True

    def settled(self):
        """The companion would take a direct command for somebody else's."""
        return bool(self.companion) and not self.direct

    def _listen(self):
        while not self.stopped.is_set():
            pause = 0
            try:
                settled = self.settled()
                self.sync(WAIT if settled else 0)
                pause = 0 if settled or self.settled() else .2
            except Problem as exc:
                pause = 10 if exc.code == 404 else 5
                if exc.code == 404 and self.companion:
                    self.companion = None
                    event(logging.INFO, "companion_gone")
            except Exception as exc:
                pause = 10
                event(logging.ERROR, "companion_failure", reason=type(exc).__name__)
            self.stopped.wait(pause)

    def _push(self):
        """Report changes at once, while the other request is still waiting."""
        seen = None
        player = self.player
        while not self.stopped.is_set():
            with player.cond:
                player.cond.wait_for(lambda: self.stopped.is_set() or
                                     (player.rev, self.ack) != seen, 30)
                seen = (player.rev, self.ack)
            if self.companion and not self.stopped.is_set():
                try:
                    self.sync(0)
                except Exception as exc:
                    event(logging.DEBUG, "companion_push_failed", reason=type(exc).__name__)

    def sync(self, wait, ready=True, timeout=None):
        # Read the receipt first. It must never be newer than the state next to it.
        with self.lock:
            receipt = dict(boot=self.boot, ack=self.ack)
        body = dict(receipt, **self.player.shared(), version=self.version, session=self.session,
                    ready=ready and self.player.enabled and self.settled(), wait=wait)
        reply = self.ha("led_studio/sync", body, timeout or wait + 10)
        with self.lock:
            if reply["boot"] != self.boot:
                self.boot, self.ack = reply["boot"], 0
            if self.companion != reply["version"]:
                self.companion = reply["version"]
                event(logging.INFO, "companion_connected", version=self.companion)
            commands = [c for c in reply["commands"] if c["seq"] > self.ack]
            # Lights that changed together must be handled together. Otherwise
            # stopping an effect for the first one would restore the others.
            for outside, group in groupby(commands, lambda c: "outside" in c):
                group = list(group)
                if outside:
                    self.player.outside([(c["outside"], c["run"]) for c in group])
                else:
                    for command in group:
                        self._obey(command)
                self.ack = group[-1]["seq"]
        if commands:
            with self.player.cond:
                self.player.cond.notify_all()

    def _obey(self, command):
        try:
            if command["on"]:
                self.player.start({"id": command["id"]})
            else:
                self.player.stop(command["id"])
        except Problem as exc:
            event(logging.WARNING, "switch_failed", id=command.get("id"), reason=exc.msg)

    def close(self):
        self.stopped.set()
        if self.companion:
            try:
                self.sync(0, ready=False, timeout=1)
            except Exception as exc:
                event(logging.DEBUG, "companion_push_failed", reason=type(exc).__name__)
