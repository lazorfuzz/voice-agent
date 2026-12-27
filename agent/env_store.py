"""Atomic settings shared by onboarding, token refresh and long-running workers."""
import fcntl
from functools import lru_cache
import os
from pathlib import Path
import tempfile

from dotenv import dotenv_values

PATH = Path(os.getenv("RING_ENV_FILE") or Path(__file__).with_name(".env.local"))


@lru_cache(maxsize=2)
def _load(path, inode, modified):
    return dotenv_values(path, interpolate=False)


def settings(path=None):
    path = path or PATH
    try:
        stat = path.stat()
        return _load(path, stat.st_ino, stat.st_mtime_ns)
    except FileNotFoundError:
        return {}


def get(key, default=""):
    # Respect existing environment overrides until the first browser edit.
    values = settings()
    if values.get(key.partition("_")[0] + "_LINK_ID"):
        return values.get(key, os.getenv(key, default)) or ""
    return os.getenv(key, default)


def save(changes, *, path=None, expected=None):
    """Replace a complete link under one lock. Reject stale token callbacks."""
    path = path or PATH
    if any(len(v.splitlines()) > 1 or any(c in v for c in ("\n", "\r", "\0", "${"))
           or v != v.strip() or v.startswith(("'", '"')) or " #" in v
           for v in changes.values()):
        raise ValueError("Invalid single-line setting")
    with path.with_suffix(".ring.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        values = settings(path)
        if any(values.get(k, os.getenv(k, "")) != v for k, v in (expected or {}).items()):
            return False
        lines = path.read_text().splitlines() if path.exists() else []
        pending = changes.copy()
        for i, line in enumerate(lines):
            key = line.partition("=")[0].strip().removeprefix("export ")
            if key in changes:
                lines[i] = f"{key}={changes[key]}"
                pending.pop(key, None)
        lines.extend(f"{k}={v}" for k, v in pending.items())
        with tempfile.NamedTemporaryFile(mode="w", dir=path.parent,
                                         prefix=".ring-tmp-", delete=False) as tmp:
            tmp.write("\n".join(lines) + "\n")
        os.replace(tmp.name, path)
        os.environ.update(changes)
        return True


def upsert_env(key, value, path=None):
    save({key: value}, path=Path(path) if path else PATH)


def enable(flag):
    upsert_env(flag, "true")
