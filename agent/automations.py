"""Automations: scheduled actions Kronik runs on the user's behalf, plus the runner loop.

An automation is {id, name, kind, cron, spec, enabled, once, created_by, last_run_min}:
  kind "reminder": spec = {text}     — texts the user at the scheduled time
  kind "device": spec = {tool, args} — an allowlisted device action (lights, thermostat, ...)
  kind "brief":  spec = {task}       — a daily research brief; dispatched to a background
                                       OpenCode session, with the result saved in Activity.

Store is a small flock'd JSON (two writers: the runner and the voice worker's manage tools).
The RUNNER (python automations.py run, started by run_all.sh) ticks every 30s, fires due
automations at their scheduled times, and once each night
spawns dream.py — the nightly job that mines the day's conversations for new automations.
"""
from calendar import monthrange
import fcntl
from functools import lru_cache
import json
import os
import subprocess
import sys
import time
import re
import uuid

import activity
from tool_schemas import missing_required

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

_DIR = os.path.dirname(os.path.abspath(__file__))
_PATH = os.path.join(_DIR, "automations.json")
MAX_AUTOMATIONS = 12
AUTOMATION_LIGHT_RETRIES = 3      # spaced 2s, 4s, 6s — see wiz_tools.control


# ---- schedule: cron expressions -------------------------------------------------------
# `at: "HH:MM"` only ever expressed "every day at T", so anything else — a one-off date, a
# weekday-only reminder, every 15 minutes — was inexpressible and the assistant had to
# refuse. A standard 5-field cron covers all of them with one field, and "HH:MM" is just
# the common case, translated on the way in so existing automations keep working.
CRON_GRACE_MIN = 10        # fire a missed occurrence up to this late (runner restart, sleep)


def _cron_field(spec: str, lo: int, hi: int):
    """Parse a whole field. An empty list entry must never turn into a wildcard."""
    values = set()
    for part in spec.split(","):
        match = re.fullmatch(r"(\*|[0-9]{1,2}(?:-[0-9]{1,2})?)(?:/([0-9]{1,2}))?", part)
        if not match:
            return None
        span, step = match.groups()
        if span == "*":
            start, end = lo, hi
        elif "-" in span:
            start, end = map(int, span.split("-"))
        elif step is None:
            start = end = int(span)
        else:
            return None
        step = int(step or 1)
        if not lo <= start <= end <= hi or not step:
            return None
        values.update(range(start, end + 1, step))
    return frozenset(values)


@lru_cache(maxsize=64)
def _parse_cron(expr):
    fields = expr.split()
    if len(fields) != 5:
        return None
    limits = ((0, 59), (0, 23), (1, 31), (1, 12), (0, 6))
    parsed = tuple(_cron_field(field, *bounds) for field, bounds in zip(fields, limits))
    if not all(parsed):
        return None
    _, _, days, months, _ = parsed
    # A restricted weekday can independently match. Otherwise at least one
    # date must exist, allowing Feb 29 in leap years.
    if fields[4] == "*" and all(min(days) > monthrange(2000, m)[1] for m in months):
        return None
    return parsed


def cron_matches(expr: str, tm) -> bool:
    """Cron matches either day-of-month or weekday when both are restricted."""
    parsed = _parse_cron(expr or "")
    if not parsed:
        return False
    minutes, hours, days, months, weekdays = parsed
    if tm.tm_min not in minutes or tm.tm_hour not in hours or tm.tm_mon not in months:
        return False
    day = tm.tm_mday in days
    weekday = (tm.tm_wday + 1) % 7 in weekdays     # Python Mon=0 -> cron Sun=0
    _, _, dom, _, dow = expr.split()
    return (day or weekday) if dom != "*" and dow != "*" else (day and weekday)


_INVALID_CRON = ("(internal: invalid cron. Use a valid date and five numeric fields "
                 "'minute hour day month weekday' (Sunday=0), e.g. '0 9 1 11 *'. Nothing was saved.)")


def _schedule_of(a: dict) -> str:
    return a.get("cron") or ""


def describe_schedule(a: dict) -> str:
    """Human phrasing for a schedule, so replies don't read out raw cron."""
    cron = _schedule_of(a)
    mn, hr, dom, mon, dow = cron.split()
    if (mn.isdigit() and hr.isdigit()) and dom == "*" and mon == "*" and dow == "*":
        frequency = "once" if a.get("once") else "daily"
        return f"{frequency} at {int(hr):02d}:{int(mn):02d}"
    if mn.isdigit() and hr.isdigit() and dom.isdigit() and mon.isdigit() and dow == "*":
        return (f"on {int(mon):02d}-{int(dom):02d} at {int(hr):02d}:{int(mn):02d}"
                + (" (once)" if a.get("once") else ""))
    return f"cron '{cron}'" + (" (once)" if a.get("once") else "")


def _norm(name: str) -> str:
    """Fuzzy name key: models emit 'morning-brief' / 'Morning Brief' for 'morning brief'."""
    return re.sub(r"[\W_]+", " ", (name or "").casefold()).strip()

# Device actions the runner may execute unattended. Maps tool name -> callable(args) -> str.
# Two tiers:
#   - every tool here may be scheduled BY THE USER (voice: create_automation)
#   - only DREAM_TOOLS may be proposed autonomously by the nightly dream — benign,
#     fully-reversible home actions. The dream never invents car actions.
# Deliberately excluded everywhere: honking/flashing (tesla_find), unlocking anything,
# and charging management (cost policy belongs to the user). doordash_order (money) is
# dream-proposable at the user's request, but see MONEY_TOOLS below for its guardrails.
DREAM_TOOLS = {"control_lights", "set_thermostat_temperature", "set_thermostat_mode",
               "control_roomba", "feed_cat", "doordash_order"}
# Money moves: result is ALWAYS recorded in Activity (success, skip, or failure — a
# breakfast order silently not arriving is the worst outcome), and dream-created ones
# start PAUSED so no order is ever placed without the user explicitly enabling it.
MONEY_TOOLS = {"doordash_order"}


def _allowed_tools():
    import config
    tools = {}
    if config.is_enabled("wiz"):
        import wiz_tools
        # Scheduled runs retry unreachable bulbs: nobody is waiting on the reply, and a
        # silent miss is only noticed hours later (a midnight "lights off" left one bulb on
        # all night). Interactive requests use the shorter default retry policy.
        tools["control_lights"] = lambda a: wiz_tools.control(
            a.get("action"), a.get("brightness"), a.get("color"), a.get("which"),
            retries=AUTOMATION_LIGHT_RETRIES)
    if config.is_enabled("nest"):
        import nest_tools
        tools["set_thermostat_temperature"] = lambda a: nest_tools.set_temperature(
            a.get("temperature"), a.get("target"))
        tools["set_thermostat_mode"] = lambda a: nest_tools.set_mode(a.get("mode"))
    if config.is_enabled("roomba"):
        import roomba_tools
        tools["control_roomba"] = lambda a: roomba_tools.control(a.get("action"))
    if config.is_enabled("petlibro"):
        import asyncio
        import petlibro_tools
        # petlibro's feed() is async; the runner is sync — bridge with asyncio.run
        tools["feed_cat"] = lambda a: asyncio.run(
            petlibro_tools.feed(int(a.get("portions") or 1)))
    if config.is_enabled("doordash"):
        import doordash_tools
        tools["doordash_order"] = lambda a: doordash_tools.scheduled_reorder(
            a.get("store_query") or "", a.get("item_query") or "",
            int(a.get("quantity") or 1), int(a.get("max_total_cents") or 3000),
            a.get("tip_cents"))
    # ticket-drop watcher: alerts only, never purchases (user tier; always available)
    tools["watch_tickets"] = lambda a: (subprocess.Popen(
        [sys.executable, os.path.join(_DIR, "rec_watch.py"),
         str(a.get("facility_id") or ""), str(a.get("date") or ""),
         str(a.get("start") or "00:00"), str(a.get("minutes") or 25),
          str(a.get("label") or "tickets"), str(a.get("tour_id") or "")],
        start_new_session=True) and
        f"watcher launched for {a.get('label')} ({a.get('date')})")
    if config.is_enabled("tesla"):
        import asyncio
        import tesla_tools
        # user-schedulable only (not in DREAM_TOOLS): precondition the cabin before a commute
        tools["tesla_climate"] = lambda a: asyncio.run(
            tesla_tools.climate(bool(a.get("on", True)), a.get("temp_f")))
        # LOCK-ONLY by construction: scheduled unlocking is never acceptable, so the arg
        # is ignored and the car is always locked.
        tools["tesla_lock"] = lambda a: asyncio.run(tesla_tools.lock(True))
    return tools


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
            d = json.load(f)
        assert isinstance(d, list)
        return d
    except Exception:
        return []


def _write(items):
    tmp = _PATH + ".tmp"
    with open(tmp, "w") as f:
        json.dump(items, f, indent=1)
    os.replace(tmp, _PATH)


def list_all() -> list[dict]:
    return _read()


def list_summary() -> str:
    items = list_all()
    if not items:
        return "No automations set up."
    summaries = []
    for item in items:
        kind, spec = item["kind"], item["spec"]
        details = [kind, describe_schedule(item)]
        if not item.get("enabled"):
            details.append("PAUSED")
        if item.get("created_by") == "dream":
            details.append("set up overnight")
        if kind == "brief":
            details.append(f"does: {spec.get('task', '')[:80]}")
        elif kind == "reminder":
            details.append(f"says: {spec.get('text', '')[:80]}")
        else:
            details.append(f"does: {spec.get('tool')} {spec.get('args')}")
        summaries.append(f"{item['name']} ({', '.join(details)})")
    return "Automations: " + "; ".join(summaries)


def _brief_task(task: str) -> str:
    task = task.strip()
    return task if task.endswith("sentences.") else task + " Reply in 3-5 short sentences."


def create_from_tool(name, kind, cron, *, tool=None, args_json=None, task=None,
                     text=None, once=False) -> str:
    """Shared chat and voice entry point. Only allow scheduled device actions."""
    if kind == "device":
        if tool not in _allowed_tools():
            return f"(internal: tool '{tool}' not available for automations)"
        try:
            spec = {"tool": tool, "args": json.loads(args_json or "{}")}
        except (TypeError, ValueError):
            return "(internal: args_json is not valid JSON)"
    elif kind == "brief":
        if not (task or "").strip():
            return "(internal: a brief needs a research task)"
        spec = {"task": _brief_task(task)}
    elif kind == "reminder":
        body = (text or task or "").strip()
        if not body:
            return "(internal: a reminder needs `text` — what the message should say)"
        spec = {"text": body}
    else:
        return "(internal: kind must be 'reminder', 'device' or 'brief')"
    return add(name, kind, cron, spec, once=bool(once))


def modify_from_tool(name, *, enabled=None, cron=None, task=None, args_json=None,
                     new_name=None, text=None) -> str:
    try:
        args = json.loads(args_json) if args_json is not None else None
    except (TypeError, ValueError):
        return "(internal: args_json is not valid JSON)"
    if args_json is not None and not isinstance(args, dict):
        return "(internal: args_json must be a JSON object)"
    if task is not None:
        task = _brief_task(task)
    return update(name, enabled, cron, task, args, new_name, text)


def _device_error(tool, args) -> str | None:
    if not isinstance(args, dict):
        return "(internal: args_json must be a JSON object)"
    missing = missing_required(tool, args)
    if missing:
        return f"(internal: {tool} needs {', '.join(missing)} in args_json. Nothing was saved.)"
    return None


def add(name: str, kind: str, cron: str, spec: dict, created_by: str = "user",
        enabled: bool = True, once: bool = False) -> str:
    """Create (or replace, by name) an automation. Returns a status string.

    `cron` is the only schedule: 5 fields 'min hour day-of-month month day-of-week'.
    """
    assert kind in ("device", "brief", "reminder")
    if kind == "device":
        error = _device_error(spec.get("tool"), spec.get("args", {}))
        if error:
            return error
    cron = (cron or "").strip()
    if not _parse_cron(cron):
        return _INVALID_CRON
    if not _norm(name):
        return "(internal: give the automation a name with letters or numbers)"
    with _flocked():
        items = _read()
        existing = next((a for a in items if _norm(a["name"]) == _norm(name)), None)
        if existing:
            if created_by == "dream":
                return "(internal: an automation with this name already exists)"
            items.remove(existing)
        if len(items) >= MAX_AUTOMATIONS:
            return f"(internal: automation limit of {MAX_AUTOMATIONS} reached — delete one first)"
        row = {"id": uuid.uuid4().hex[:8], "name": name, "kind": kind, "cron": cron,
               "spec": spec, "enabled": bool(enabled), "created_by": created_by,
               "created_at": time.time(), "once": bool(once),
               "last_run_min": existing.get("last_run_min") if existing else None}
        items.append(row)
        _write(items)
    return f"Automation '{name}' set {describe_schedule(row)}."


def update(name: str, enabled=None, cron=None, task=None, args=None, new_name=None,
           text=None) -> str:
    """Patch an existing automation: pause/resume (enabled), reschedule (cron), change what it
    does (task for briefs, args for device actions), or rename. Only supplied fields change."""
    if cron is not None:
        cron = cron.strip()
        if not _parse_cron(cron):
            return _INVALID_CRON
    with _flocked():
        items = _read()
        a = next((x for x in items if _norm(x["name"]) == _norm(name)), None)
        if not a:
            known = ", ".join(x["name"] for x in items) or "none"
            return f"(internal: no automation named '{name}'. Existing: {known})"
        if new_name is not None:
            if not _norm(new_name):
                return "(internal: give the automation a name with letters or numbers)"
            if any(x is not a and _norm(x["name"]) == _norm(new_name) for x in items):
                return "(internal: an automation with this name already exists)"
        changes = []
        if enabled is not None and bool(enabled) != a["enabled"]:
            a["enabled"] = bool(enabled)
            changes.append("resumed" if a["enabled"] else "paused")
        if cron is not None and cron != a.get("cron"):
            a["cron"] = cron
            changes.append(f"rescheduled to {describe_schedule(a)}")
        if changes and a["enabled"]:
            # A resume or reschedule is not a request to catch up missed actions.
            a["active_since"] = time.time()
        if task is not None and a["kind"] == "brief":
            a["spec"]["task"] = task.strip()
            changes.append("updated what it covers")
        if args is not None and a["kind"] == "device":
            error = _device_error(a["spec"]["tool"], args)
            if error:
                return error
            a["spec"]["args"] = args
            changes.append("updated what it does")
        if text is not None and a["kind"] == "reminder":
            a["spec"]["text"] = text.strip()
            changes.append("updated what it says")
        if new_name:
            a["name"] = new_name
            changes.append(f"renamed to '{new_name}'")
        _write(items)
    if not changes:
        return f"'{a['name']}' is unchanged."
    return (f"'{a['name']}': " + ", ".join(changes)
            + f" ({describe_schedule(a)}, {'on' if a['enabled'] else 'paused'}).")


def remove(name: str) -> str:
    with _flocked():
        items = _read()
        kept = [a for a in items if _norm(a["name"]) != _norm(name)]
        if len(kept) == len(items):
            return f"(internal: no automation named '{name}')"
        _write(kept)
    return f"Removed the '{name}' automation."


def _claim(snapshot: dict, minute: str) -> bool:
    """Claim exactly the due version before crossing a device or network boundary."""
    with _flocked():
        items = _read()
        try:
            index = items.index(snapshot)
        except ValueError:
            return False  # changed, paused, removed, or claimed by another runner
        if snapshot.get("once"):
            items.pop(index)
        else:
            items[index]["last_run_min"] = minute
        _write(items)
        return True


# ---------------------------------------------------------------------------
# Runner
# ---------------------------------------------------------------------------
def _execute(a: dict):
    name = a["name"]
    kind = a["kind"]
    spec = a["spec"]
    tool = spec.get("tool", "")
    try:
        if kind == "device":
            fn = _allowed_tools().get(tool)
            if not fn:
                result, status = "The device integration is unavailable.", "error"
            else:
                result = str(fn(spec.get("args") or {}))
                # Device adapters return conversational text, including partial failures.
                if tool in MONEY_TOOLS and "I skipped it" in result:
                    status = "skipped"
                elif re.search(r"couldn['’]t|didn['’]t respond|failed|offline|no order went in|"
                               r"unreachable|didn['’]t go through", result, re.I):
                    status = "error"
                else:
                    status = ""
        elif kind == "reminder":
            import notify
            text = spec.get("text") or name
            sent = notify.imessage(text)
            result = text if sent else f"iMessage delivery failed. {text}"
            status = "sent" if sent else "error"
        elif kind == "brief":
            _start_brief(a)
            return
        else:
            return
    except Exception as e:
        print(f"[automations] {kind} '{name}' failed: {type(e).__name__}", flush=True)
        result, status = "Kronik couldn't complete this run.", "error"
    activity.add(result, "brief" if kind == "brief" else "automation",
                 title=name, tool=tool or kind, status=status)
    print(f"[automations] ran {kind} '{name}': {result}", flush=True)


def _start_brief(a):
    import agent_tools
    # Ground the agent in the current date/time: without it, briefs can't tell fresh
    # sources from stale ones (observed: a market brief re-told the previous day's
    # story because its scrape returned old headlines and it had no 'today' to check
    # against). Demand recency explicitly.
    today = time.strftime("%A, %B %d, %Y, %H:%M local time")
    task = (f"Right now it is {today}. {a['spec'].get('task', '')} "
            f"Only use information you can confirm is from today (or explicitly note "
            f"when something is older). If your sources look stale, say so briefly "
            f"rather than presenting old news as today's.")
    agent_tools.start_session(f"auto {a['name']}", task, origin=f"brief:{a['name']}")


def run_due(now=None):
    """Fire every enabled automation whose cron matches now (or matched very recently).

    Minute-level rather than the old "fire when at <= HH:MM, once per day": cron can
    legitimately fire many times a day, so the dedupe key is the matched MINUTE. The grace
    window replaces the old catch-up — a runner restart across the exact minute would
    otherwise skip the occurrence entirely — while still being far too short to produce the
    old surprise where creating a 09:00 automation at noon fired it immediately.
    """
    now = now if now is not None else time.time()
    for a in _read():
        if not a.get("enabled"):
            continue
        cron = _schedule_of(a)
        active_since = a.get("active_since", a.get("created_at", 0))
        for back in range(CRON_GRACE_MIN + 1):
            t = now - back * 60
            if t // 60 < active_since // 60:
                break
            if not cron_matches(cron, time.localtime(t)):
                continue
            key = time.strftime("%Y-%m-%d %H:%M", time.localtime(t))
            if a.get("last_run_min") == key:
                break                    # most recent occurrence already handled
            if _claim(a, key):
                _execute(a)
            break


_DREAM_STATE = os.path.join(_DIR, ".last_dream_day")


DREAM_AT = os.environ.get("DREAM_AT", "03:00")   # deep of night: sessions over, briefs still ahead


def _maybe_dream(now=None):
    """Once per day at/after DREAM_AT, run the dream job (mines yesterday's conversations)."""
    now = now if now is not None else time.time()
    day = time.strftime("%Y-%m-%d", time.localtime(now))
    if time.strftime("%H:%M", time.localtime(now)) < DREAM_AT:
        return
    try:
        last = open(_DREAM_STATE).read().strip()
    except Exception:
        last = ""
    if last == day:
        return
    open(_DREAM_STATE, "w").write(day)
    print(f"[automations] starting dream job for {day}", flush=True)
    subprocess.Popen([sys.executable, os.path.join(_DIR, "dream.py")],
                     start_new_session=True)


def run_forever():
    print("[automations] runner up", flush=True)
    while True:
        try:
            run_due()
            _maybe_dream()
        except Exception as e:
            print(f"[automations] tick error: {e}", flush=True)
        time.sleep(30)


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "run":
        from dotenv import load_dotenv
        load_dotenv(os.path.join(_DIR, ".env.local"))
        run_forever()
    else:
        print(json.dumps(list_all(), indent=2))
