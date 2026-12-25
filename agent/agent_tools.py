"""Backend for Kronik's voice tools: dispatch/resume/query local opencode agents.
All dispatches are DETACHED (non-blocking) so voice stays responsive; results land
in the sessions DB and are read back on demand."""
import os, re, subprocess, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import session_db as db
from tool_text import format_age

# Repo root = the dir above agent/ — derived from THIS file, never from cwd or a hardcoded
# ~/voice-agent, so the stack works from a clone in any directory.
BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WS = os.path.join(BASE, "sessions_ws")
PY = os.path.join(BASE, ".venv/bin/python")
DAEMON = os.path.join(BASE, "scripts", "daemon.py")
RUNNER = os.path.join(BASE, "agent", "run_session.py")


def _slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", (name or "").lower()).strip("-") or "session"


def _launch(name, workdir, sid_arg, message):
    """Fire the detached runner (survives on its own; DB updated on completion)."""
    os.makedirs(workdir, exist_ok=True)
    logf = os.path.join(workdir, "_run.log")
    # Tag the whole subtree with the session name. A task can legitimately be "text me the
    # link", in which case the agent messages the user itself via notify — and the bridge
    # would then send its completion follow-up about the same result, so the user gets the
    # answer twice. notify records sends under this name so the follow-up can be skipped.
    env = {**os.environ, "KRONIK_SESSION": name}
    subprocess.Popen(
        [PY, DAEMON, logf, PY, RUNNER, name, workdir, sid_arg, message],
        start_new_session=True, env=env,
    )


ROUTE_CANDIDATES = 3          # how many recent sessions the router may continue


def _route(task: str, history: str = "") -> str:
    """Pick an existing session for `task`, or "" to start a new one.

    Why inference and not matching: word overlap ("taipei", "concerts") is brittle in both
    directions — it fires on unrelated sessions that share a noun, and misses continuations
    phrased with none of the original words ("add the events too", "make it cheaper"). The
    only thing that reliably decides this is reading the request against what each session
    was asked to do, so ask a model.

    Fails to "" (new session), because that is the safe direction: a needless new session
    wastes work, but wrongly continuing an unrelated session corrupts it.
    """
    recent = [r for r in db.list_recent(limit=ROUTE_CANDIDATES) if r.get("name") and not db.is_brief(r)]
    if not recent:
        return ""
    now = time.time()
    listing = "\n".join(
        f"{i + 1}. {r['name']} [{r.get('status')}, last active "
        f"{int((now - (r.get('updated_at') or now)) / 60)}m ago]\n"
        f"   was asked to: {(r.get('task') or '')[:300]}"
        for i, r in enumerate(recent))
    try:
        import chat_backend                      # lazy: chat_backend imports this module
        out = chat_backend.ask(
            "You route a new request to the background worker that should handle it. "
            "Answer with ONLY one of: a number from the list, 'STATUS <number>', or NEW.\n"
            "Use 'STATUS <number>' when the request only ASKS ABOUT that worker — is it "
            "done, what is the status, what did it find, is it still running, read me the "
            "result. Those are questions, not new work: answering them by sending the worker "
            "another instruction duplicates what it is already doing.\n"
            "Choose a listed worker when the request continues, refines, corrects, extends "
            "or asks about the work that worker was asked to do — even if it is worded as a "
            "fresh instruction and shares no words with it. Choose NEW when the request is a "
            "different subject, or when no listed worker plausibly covers it. "
            "The list is ordered MOST RECENT FIRST. If more than one worker plausibly fits, "
            "pick the earliest-numbered (most recent) one — the user is almost always talking "
            "about what they were just doing. Between workers that are equally recent, prefer "
            "one whose status is done or running: an errored worker was usually abandoned.",
            (f"RECENT CONVERSATION:\n{history[-1500:]}\n\n" if history else "")
            + f"EXISTING WORKERS (most recent first):\n{listing}\n\n"
            f"NEW REQUEST:\n{task[:600]}\n\nAnswer with one number or NEW:")
    except Exception:
        return ""
    status_only = bool(re.search(r"\bstatus\b", out or "", re.I))
    m = re.search(r"\d+", out or "")
    if not m:
        return ""
    idx = int(m.group()) - 1
    if not (0 <= idx < len(recent)):
        return ""
    name = recent[idx]["name"]
    return f"STATUS:{name}" if status_only else name


def dispatch(name: str, task: str, origin: str = "", history: str = "") -> str:
    """Single entry point for background work: continue the right session, or start one.

    The caller does NOT choose. Asking the assistant to pick between "start" and "continue"
    tools did not work — with an explicit continuation ("check for events too") it still
    branched into a fresh session, which starts with an empty workspace and re-does or
    invents work the previous one had already done. So the decision is made here, by
    inference over the recent sessions, and the model is given one tool.
    """
    existing = _route(task, history)
    if existing.startswith("STATUS:"):
        # A question about work in progress. Answer from the record — launching a turn to
        # answer "are you done?" is what produced four competing processes on one session.
        return describe_session(existing.split(":", 1)[1])
    if existing:
        return send_message(existing, task)
    return start_session(name, task, origin)


def start_session(name, task, origin):
    """Scheduled briefs start their own job without conversational routing."""
    workdir = os.path.join(WS, _slug(name))
    name = db.create(name, task, workdir, origin)   # canonical casing if the session already exists
    _launch(name, workdir, "NEW", task)
    # NOTE: this string doubles as a user-facing reply (chat's loop-guard can speak it
    # verbatim) — keep it natural and mechanics-free: no "agent"/"session" talk.
    return "On it — I'm looking into that now."


_PENDING = {}          # session name -> [queued messages]
_PUMPS = {}            # session name -> pump thread
_PUMP_LOCK = None      # created lazily; see _pump_lock()


def _pump_lock():
    global _PUMP_LOCK
    if _PUMP_LOCK is None:
        import threading
        _PUMP_LOCK = threading.Lock()
    return _PUMP_LOCK


def _turn_in_flight(workdir: str) -> bool:
    """Is an opencode turn already running for this session's workdir?

    Checked by process, not by DB status, because the DB says "running" for the whole
    session while individual turns come and go. Shell processes are excluded: a `grep` or a
    polling loop mentioning the path would otherwise read as an active turn (the same
    false-positive that once stopped the iMessage bridge from being restarted).
    """
    try:
        out = subprocess.run(["pgrep", "-f", f"opencode.*--dir {workdir}"],
                             capture_output=True, text=True, timeout=5).stdout.split()
    except Exception:
        return False
    for pid in out:
        try:
            comm = subprocess.run(["ps", "-o", "comm=", "-p", pid],
                                  capture_output=True, text=True, timeout=5).stdout.strip()
        except Exception:
            continue
        if not re.search(r"(sh|bash|zsh|grep|pgrep)$", comm):
            return True
    return False


def _pump(name: str):
    """Run this session's queued messages ONE AT A TIME.

    Without this, every message launched its own opencode process against the same session.
    Asking "is it done yet?" three times produced three MORE concurrent turns, which then
    duplicated each other's work — two processes were observed running the identical step
    seconds apart while the output files stopped changing. Turns on one session must be
    serial.
    """
    import time as _time
    while True:
        with _pump_lock():
            queue = _PENDING.get(name) or []
            if not queue:
                _PUMPS.pop(name, None)
                return
            message = queue.pop(0)
        s = db.get(name)
        if not s:
            return
        wd = s["workdir"]
        while _turn_in_flight(wd):          # wait out the turn already running
            _time.sleep(3.0)
        db.set_running(name, message)
        _launch(name, wd, s.get("opencode_session_id") or "NEW", message)
        _time.sleep(6.0)                    # let it register before we test again
        while _turn_in_flight(wd):
            _time.sleep(3.0)


def _enqueue(name: str, message: str):
    import threading
    with _pump_lock():
        _PENDING.setdefault(name, []).append(message)
        if name not in _PUMPS:
            t = threading.Thread(target=_pump, args=(name,), daemon=True)
            _PUMPS[name] = t
            t.start()
        depth = len(_PENDING[name])
    return depth


def _queue_when_ready(name: str, message: str, timeout: float = 300.0):
    """Spin-up race: a follow-up can arrive before the session's FIRST turn has recorded its
    opencode session id. Dropping it (or telling the model to 'retry later' — it has no
    timer) silently loses the user's question, so park a daemon thread that waits for the id
    and then launches the turn. Worker restart loses the queued message — acceptable."""
    import threading, time as _time

    def _wait():
        deadline = _time.time() + timeout
        while _time.time() < deadline:
            s = db.get(name)
            if not s:
                return                       # session deleted meanwhile
            if s.get("opencode_session_id"):
                db.set_running(name, message)
                _launch(name, s["workdir"], s["opencode_session_id"], message)
                return
            _time.sleep(2.0)

    threading.Thread(target=_wait, daemon=True).start()


def send_message(name: str, message: str) -> str:
    s = db.get(name)
    if not s:
        return f"(internal: no session named '{name}' — start one with run_agent instead)"
    if not s.get("opencode_session_id"):
        _queue_when_ready(name, message)     # sends itself once the first turn lands
        return "On it — I'm digging into that now."
    if _turn_in_flight(s["workdir"]) or _PENDING.get(name):
        # A turn is already running for this session. Launching another would duplicate its
        # work rather than add to it, so queue behind it.
        _enqueue(name, message)
        return "Still working on the last thing — I'll pick this up right after."
    db.set_running(name, message)
    _launch(name, s["workdir"], s["opencode_session_id"], message)
    return "On it — I'm digging into that now."


def describe_session(name: str) -> str:
    """Plain-language status of a session, read only — never starts a turn."""
    s = db.get(name)
    if not s:
        return f"(internal: no session named '{name}')"
    age = max(0, int(time.time() - (s.get("updated_at") or time.time())))
    mins = age // 60
    when = "just now" if age < 90 else f"{mins} minute{'s' if mins != 1 else ''} ago"
    if s.get("status") == "running":
        busy = _turn_in_flight(s["workdir"])
        return (f"Still working on it — last progress {when}." if busy else
                f"It was working on it (last progress {when}) but nothing is running right "
                f"now, so it may have stopped early.")
    out = (s.get("last_output") or "").strip()
    return (f"Finished {when}. Result: {out[-1500:]}" if out
            else f"Finished {when} but produced no output.")


def list_recent(limit: int = 6):
    return db.list_recent(limit)


def get_state(name: str):
    return db.get(name)


def delete_session(name: str) -> str:
    existed = db.delete(name)
    return (f"Deleted session '{name}' and its files."
            if existed else f"I don't have a session called '{name}'.")


def list_sessions() -> str:
    rows = list_recent()
    if not rows:
        return "No agent sessions yet."
    now = time.time()
    return "Recent sessions: " + "; ".join(
        f"{row['name']} — {row['status']}, last active {format_age(now - (row.get('updated_at') or now))}"
        for row in rows
    )


def session_status(name: str) -> str:
    session = get_state(name)
    if not session:
        return f"No session called {name}."
    now = time.time()
    age = format_age(now - (session.get("updated_at") or now))
    if session["status"] == "running":
        return f"{name} is still working on it (last active {age})."
    output = (session.get("last_output") or "").strip()
    return f"{name} is {session['status']}, last active {age}. Result: {output[-3000:]}"
