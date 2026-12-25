"""Recent results for the web UI. Reads never consume an entry."""
import fcntl
import json
import os
from pathlib import Path
import tempfile
import time
import uuid

# Reuse the previous queue so any undelivered updates remain visible.
_PATH = Path(__file__).with_name("announce_queue.json")
_LIMIT = 200
_TITLES = {"dream": "Overnight learning", "brief": "Scheduled brief",
           "rec_watch": "Ticket watch", "automation": "Automation"}


def _read():
    try:
        return json.loads(_PATH.read_text())
    except FileNotFoundError:
        return []


def add(text, source="automation", *, title="", status="", tool=""):
    """Append under the scheduler/worker lock and publish a complete snapshot."""
    with open(str(_PATH) + ".lock", "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        items = _read()
        items.append({"id": uuid.uuid4().hex, "ts": time.time(), "source": source,
                      "title": title or _TITLES[source], "text": str(text).strip(),
                      "status": status, "tool": tool})
        with tempfile.NamedTemporaryFile(mode="w", dir=_PATH.parent, delete=False) as tmp:
            json.dump(items[-_LIMIT:], tmp)
        os.replace(tmp.name, _PATH)


def recent():
    items = _read()
    for item in items:
        if "id" in item:
            continue
        # Legacy announcements had only a timestamp, source and spoken text.
        item["id"] = f"legacy-{item['ts']}"
        item["title"] = _TITLES.get(item.get("source"), "Automation")
        if item["text"].startswith("[") and "] " in item["text"]:
            item["title"], item["text"] = item["text"][1:].split("] ", 1)
    return items[::-1]
