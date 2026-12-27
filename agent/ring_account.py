"""Ring login shared by the live viewer, chat and voice worker processes."""
import fcntl
import json
import os
from functools import lru_cache
from pathlib import Path
import tempfile
import uuid

from dotenv import dotenv_values

_PATH = Path(os.getenv("RING_ENV_FILE") or Path(__file__).with_name(".env.local"))
_KEYS = ("RING_ENABLED", "RING_TOKEN_JSON", "RING_LISTEN_CREDENTIALS", "RING_LINK_ID")


@lru_cache(maxsize=1)
def _load(path, inode, modified):
    values = dotenv_values(path, interpolate=False)
    return {k: values[k] for k in _KEYS if k in values}


def settings():
    """Pick up reconnects without restarting any long-running worker."""
    try:
        stat = _PATH.stat()
        values = _load(_PATH, stat.st_ino, stat.st_mtime_ns)
    except FileNotFoundError:
        values = {}
    return {k: values.get(k, os.getenv(k, "")) or "" for k in _KEYS}


def enabled():
    return settings()["RING_ENABLED"].strip().lower() in ("true", "1", "on", "yes")


def _save(changes, *, link_id=None):
    # Serialize token and notification callbacks across processes. A pending
    # refresh from an old login must never undo a disconnect or account switch.
    with _PATH.with_suffix(".ring.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if link_id is not None and settings()["RING_LINK_ID"] != link_id:
            return
        lines = _PATH.read_text().splitlines() if _PATH.exists() else []
        pending = changes.copy()
        for i, line in enumerate(lines):
            key = line.partition("=")[0].strip().removeprefix("export ")
            if key in changes:
                lines[i] = f"{key}={changes[key]}"
                pending.pop(key, None)
        lines.extend(f"{k}={v}" for k, v in pending.items())
        with tempfile.NamedTemporaryFile(mode="w", dir=_PATH.parent,
                                         prefix=".ring-tmp-", delete=False) as tmp:
            tmp.write("\n".join(lines) + "\n")
        os.replace(tmp.name, _PATH)
        os.environ.update(changes)


def replace(token: dict | None):
    _save({"RING_ENABLED": "true" if token else "false",
           "RING_TOKEN_JSON": json.dumps(token) if token else "",
           "RING_LISTEN_CREDENTIALS": "", "RING_LINK_ID": uuid.uuid4().hex})


def refresh(link_id, token):
    _save({"RING_TOKEN_JSON": json.dumps(token)}, link_id=link_id)


def save_listener(link_id, credentials):
    _save({"RING_LISTEN_CREDENTIALS": json.dumps(credentials)}, link_id=link_id)
