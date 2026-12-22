"""Logging, errors and the Home Assistant connection, shared by the app's modules."""
from collections import deque
from datetime import datetime, timezone
from http.client import HTTPConnection, HTTPException
import json
import logging
import os
import re
import threading

INGRESS = "172.30.32.2"
LOG = logging.getLogger("ledstudio")
EVENTS = deque(maxlen=300)
LOG_LOCK = threading.Lock()
ENTITY = re.compile(r"light\.[a-z0-9_]+")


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


def core(path, payload=None, timeout=7):
    """Call Home Assistant through the Supervisor. A payload makes it a POST."""
    token = os.environ.get("SUPERVISOR_TOKEN")
    if not token:
        raise Problem(503, "Supervisor token missing")
    conn = HTTPConnection(INGRESS, timeout=timeout)
    try:
        headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json"}
        conn.request("POST" if payload else "GET", "/core/api/" + path,
                     json.dumps(payload) if payload else None, headers)
        response = conn.getresponse()
        if not 200 <= response.status < 300:
            detail = f"HTTP {response.status}"
            if path.startswith("led_studio/"):
                try:
                    detail = str(json.load(response)["message"])[:200]
                except (ValueError, KeyError, TypeError):
                    pass
            raise Problem(404 if response.status == 404 else 502, "Home Assistant " + detail)
        return None if path.startswith("services/") else json.load(response)
    except (OSError, HTTPException, ValueError) as exc:
        raise Problem(502, "Home Assistant unavailable: " + type(exc).__name__) from None
    finally:
        conn.close()
