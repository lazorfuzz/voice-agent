"""Async announcement queue: things that happened while no voice session was live
(dream-loop decisions, finished daily briefs, automation runs worth mentioning).

Producers append at any time (dream job, automations runner — separate processes, hence
the fcntl lock); the voice worker drains the queue right after the greeting on the next
session start and speaks the items naturally.
"""
import fcntl
import json
import os
import time

_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "announce_queue.json")


class _flocked:
    def __enter__(self):
        self._f = open(_PATH + ".lock", "w")
        fcntl.flock(self._f, fcntl.LOCK_EX)
        return self

    def __exit__(self, *exc):
        fcntl.flock(self._f, fcntl.LOCK_UN)
        self._f.close()
        return False


def _read():
    try:
        with open(_PATH) as f:
            data = json.load(f)
        assert isinstance(data, list)
        return data
    except Exception:
        return []


def _write(items):
    tmp = _PATH + ".tmp"
    with open(tmp, "w") as f:
        json.dump(items, f, indent=1)
    os.replace(tmp, _PATH)


def add(text: str, source: str = ""):
    """Queue one spoken-ready announcement."""
    if not (text or "").strip():
        return
    with _flocked():
        items = _read()
        items.append({"text": text.strip(), "source": source, "ts": time.time()})
        _write(items[-30:])          # bounded: nobody wants 30+ queued announcements


def drain(max_age_days: float = 3.0):
    """Pop everything (oldest first), dropping stale items nobody cares about anymore."""
    cutoff = time.time() - max_age_days * 86400
    with _flocked():
        items = _read()
        if not items:
            return []
        _write([])
    return [i for i in items if i.get("ts", 0) >= cutoff]


def peek() -> int:
    return len(_read())
