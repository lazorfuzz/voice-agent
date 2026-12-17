"""Daily voice-conversation log for the dream loop: one JSONL file per local day with the
user/assistant turns and tool calls. Written by the voice worker (single writer, append-only);
read by dream.py to spot patterns worth automating. Old days are pruned on write."""
import json
import os
import time

_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "convo_logs")
_KEEP_DAYS = 14


def _day(ts=None) -> str:
    return time.strftime("%Y-%m-%d", time.localtime(ts))


def log_item(role: str, text: str, extra: dict | None = None):
    """Append one turn/event. Best-effort — logging must never break the voice loop."""
    text = (text or "").strip()
    if not text:
        return
    try:
        os.makedirs(_DIR, exist_ok=True)
        rec = {"ts": time.time(), "hm": time.strftime("%H:%M"), "role": role, "text": text}
        if extra:
            rec.update(extra)
        with open(os.path.join(_DIR, _day() + ".jsonl"), "a") as f:
            f.write(json.dumps(rec) + "\n")
        _prune()
    except Exception:
        pass


def _prune():
    cutoff = _day(time.time() - _KEEP_DAYS * 86400)
    for name in os.listdir(_DIR):
        if name.endswith(".jsonl") and name[:-6] < cutoff:
            try:
                os.remove(os.path.join(_DIR, name))
            except OSError:
                pass


def read_day(day: str) -> list[dict]:
    """All records for a YYYY-MM-DD local day (empty if none)."""
    path = os.path.join(_DIR, day + ".jsonl")
    out = []
    try:
        with open(path) as f:
            for line in f:
                try:
                    out.append(json.loads(line))
                except Exception:
                    pass
    except FileNotFoundError:
        pass
    return out
