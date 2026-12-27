"""Two-way iMessage bridge: text Kronik from your phone, get a real answer back.

Polls the Messages database (read-only) for new INCOMING messages from allowlisted handles,
runs each through the same chat brain the web UI uses (chat_backend.run_chat — full tool
access, persona, loop guard), and replies via Messages.app.

SECURITY: only handles in IMESSAGE_ALLOW (agent/.env.local, comma-separated) are ever
answered. Everything else is ignored — this bridge can turn on lights, order food, and
dispatch agents, so the allowlist is the whole security boundary.

REQUIREMENT: reading ~/Library/Messages/chat.db needs Full Disk Access for the python
binary running this (System Settings > Privacy & Security > Full Disk Access). Without it
the bridge logs a clear error and exits instead of failing silently.

Run: python imessage_bridge.py    (run_all.sh starts it whenever IMESSAGE_ALLOW is set)
"""
import collections
import fcntl
import json
import os
import plistlib
import re
import sqlite3
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from dotenv import load_dotenv
load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env.local"))

import env_store
import notify

DB = os.path.expanduser("~/Library/Messages/chat.db")
STATE = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".imessage_last_rowid")
# Oldest message the conversation may include. /reset moves it to "now", so history starts
# empty again and refills to `limit` before the window resumes sliding. Kept as a rowid
# rather than a timestamp because the thread is already read by rowid, and a rowid is
# unambiguous across the two chats a conversation can be split over.
FLOOR = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".imessage_history_floor")
POLL_SECONDS = 3.0
MAX_REPLY_CHARS = 1200
# Self-chat safety: when the allowlisted handle is the user's OWN Apple ID, their phone's
# messages arrive flagged is_from_me=1 — indistinguishable at the flag level from replies
# WE send. So we must process from_me=1 too, but never react to our own text (that would
# be an infinite self-reply loop). Primary guard is _sent_by_us (identity: is_from_me AND
# addressed to a handle we send to); text memory and the rate limit are backstops.
# Backstop only. It was cut to 6 when echo detection was text-based and a self-reply loop
# had really happened; but 6/5min also throttles an ordinary back-and-forth, and the bridge
# goes silent mid-conversation ("rate limit hit — pausing replies"), which reads to the user
# as broken. With the loop prevented at the source, this sits high enough that only a true
# runaway trips it. NOTE: _REPLY_TIMES.maxlen must stay >= this, or the deque discards old
# entries before the check can ever see the threshold and the guard silently never fires.
MAX_REPLIES_PER_5MIN = 100
_SENT = collections.deque(maxlen=60)          # normalized texts this bridge sent
_REPLY_TIMES = collections.deque(maxlen=MAX_REPLIES_PER_5MIN + 5)   # recent reply times
_SEEN_IN = collections.deque(maxlen=30)       # (norm_text, ts) recently PROCESSED inputs
REPEAT_WINDOW = 180                           # s: identical request inside this = ignored


def _normalize(handle):
    h = (handle or "").strip().lower()
    if re.fullmatch(r"[+0-9(). -]+", h):
        digits = re.sub(r"\D", "", h)
        return "+1" + digits if len(digits) == 10 and not h.startswith("+") else "+" + digits
    return h


def _allowed() -> set:
    return {h for raw in env_store.get("IMESSAGE_ALLOW").split(",") if (h := _normalize(raw))}


def _handle_matches(handle: str, allow: set) -> bool:
    return _normalize(handle) in allow


def _decode_attributed_body(blob) -> str:
    """Modern macOS stores message text in an NSAttributedString archive when `text` is
    NULL. Pull the readable string out without a full unarchiver."""
    if not blob:
        return ""
    try:
        data = plistlib.loads(blob, fmt=plistlib.FMT_BINARY)
        for v in (data.get("$objects") or []):
            if isinstance(v, str) and len(v) > 1 and not v.startswith("$"):
                return _strip_prefix(v)
    except Exception:
        pass
    try:                                  # fallback: scrape printable run from the blob
        m = re.search(rb"NSString\x01\x94\x84\x01\+(.{1,600}?)\x86", blob, re.S)
        if m:
            return _strip_prefix(m.group(1).decode("utf-8", "ignore"))
    except Exception:
        pass
    return ""


def _strip_prefix(s: str) -> str:
    """Apple's attributedBody archive prefixes the text with a length/format byte that
    often decodes to a stray letter ('INyx just got...'). It is ALPHANUMERIC, so it
    survives normalization and defeated exact-match echo detection — which let the bridge
    answer its own reply and loop (it re-fed the cat). Drop a lone leading junk char.

    Applies to BOTH decode paths. The regex-scrape fallback used to skip this, so history
    carried assistant turns like '|I check now\u2026' \u2014 and the model copied them back verbatim,
    junk byte included, which is how the artifact became visible in real replies."""
    return re.sub(r"^[\x00-\x1f]+", "", s).lstrip("\ufffc").strip()


def _our_send_handles() -> set:
    """The handle WE send to (from notify.target()), so a reply echoing back is recognised."""
    t = notify.target()
    return {t.rsplit(";", 1)[-1].lower()} if t else set()


def _sent_by_us(is_from_me, handle: str) -> bool:
    """Primary echo guard, by IDENTITY rather than text.

    The user's phone and this Mac share one Apple ID, so the user's own outgoing messages
    are flagged is_from_me=1 exactly like ours — the flag alone cannot separate them. But we
    only ever send to the configured reply handle, so:
        is_from_me=1 AND addressed to a handle we send to  -> our echo
        is_from_me=1 AND addressed to anything else        -> the user, typing from another
                                                              of their own aliases
        is_from_me=0                                       -> the user
    This is what lets short user messages ("hello", "what?") through, which text matching
    could not do safely."""
    return bool(is_from_me) and (handle or "").lower() in _our_send_handles()


def _is_ours(body: str, sent_keys) -> bool:
    """Secondary echo guard (the primary one is identity-based — see _sent_by_us).

    Matching is ANCHORED, not free containment. Free containment silently ate the user's
    short messages: "hello"/"what" are substrings of long replies like "hello mister what
    you need", so the bridge skipped them as its own echo and went mute. Only two real
    distortions exist, and both are anchored:
      - decoder leaves a stray leading char  -> received = junk + sent  (b ENDSWITH k)
      - long reply read back truncated       -> received = prefix of sent (k STARTSWITH b)
    Both sides must be long enough that the anchor is meaningful."""
    b = _norm(body)
    if not b:
        return False
    for k in sent_keys:
        if not k:
            continue
        if k == b:
            return True
        if len(k) >= 12 and len(b) >= 12 and (b.endswith(k) or k.startswith(b)):
            return True
    return False


def _norm(s: str) -> str:
    """Comparison key: attributedBody decoding can leave a stray length/prefix byte, so
    compare on alphanumerics only."""
    return re.sub(r"[^a-z0-9]+", "", (s or "").lower())


def _rate_ok() -> bool:
    now = time.time()
    while _REPLY_TIMES and now - _REPLY_TIMES[0] > 300:
        _REPLY_TIMES.popleft()
    if len(_REPLY_TIMES) >= MAX_REPLIES_PER_5MIN:
        return False
    _REPLY_TIMES.append(now)
    return True


def _connect():
    return sqlite3.connect(f"file:{DB}?mode=ro", uri=True, timeout=5)


def _floor_raw() -> str:
    try:
        return open(FLOOR).read().strip()
    except Exception:
        return ""


def _load_floor() -> int:
    raw = _floor_raw()
    return int(raw) if raw.isdigit() else 0


def _reset_pending() -> bool:
    """A /reset has happened but no message has arrived since to pin the floor to.

    Deliberately lazy rather than timed. The confirmation's rowid does not exist until
    Messages writes it, and waiting for it is a race that fails exactly when sending is slow
    — which is when a reset matters most. Instead the floor is left PENDING and pinned by the
    next message, so everything in between (our confirmation included) falls below it no
    matter how late it lands, or whether it lands at all.
    """
    return _floor_raw() == "pending"


def _mark_reset_pending():
    try:
        with open(FLOOR, "w") as f:
            f.write("pending")
    except Exception:
        pass


def _save_floor(rowid: int):
    try:
        with open(FLOOR, "w") as f:
            f.write(str(rowid))
    except Exception:
        pass


def _load_last() -> int:
    try:
        return int(open(STATE).read().strip())
    except Exception:
        return 0


def _save_last(rowid: int):
    try:
        with open(STATE, "w") as f:
            f.write(str(rowid))
    except Exception:
        pass


def _new_messages(conn, since_rowid: int):
    rows = conn.execute("""
        SELECT m.ROWID, h.id, m.text, m.attributedBody, c.guid, m.is_from_me
          FROM message m
          JOIN handle h ON m.handle_id = h.ROWID
          LEFT JOIN chat_message_join cmj ON cmj.message_id = m.ROWID
          LEFT JOIN chat c ON c.ROWID = cmj.chat_id
         WHERE m.ROWID > ?
         ORDER BY m.ROWID""", (since_rowid,)).fetchall()
    out = []
    for rowid, handle, text, blob, chat_guid, from_me in rows:
        body = (text or "").strip() or _decode_attributed_body(blob).strip()
        if body:
            out.append((rowid, handle, body, chat_guid or "", from_me))
    return out


CHAT_URL = os.environ.get("IMESSAGE_CHAT_URL", "http://127.0.0.1:8790/chat")


def _history_for(conn, allow: set, limit: int = 12) -> list:
    """Rebuild the conversation from the Messages DB instead of memory.

    The bridge used to keep history in a local list, so every restart wiped context and a
    follow-up like "give me the link" arrived with nothing to refer to. The thread itself is
    the durable record — read it back. Our own messages are identified by IDENTITY
    (is_from_me + the handle we send to, see _sent_by_us), with the sent-log as a fallback —
    text matching alone mislabels short user turns as ours and corrupts the transcript.
    Only messages ABOVE the /reset floor are considered, so a reset genuinely starts over
    instead of the model being handed the conversation it was told to forget."""
    # Query by HANDLE, not chat: replies are pinned to the phone-number thread while the
    # user may text from the Apple-ID thread, so the logical conversation is split across
    # two chats — merging by rowid is the only way to see the whole thing.
    if _reset_pending():
        return []                   # reset not yet pinned: nothing before it counts
    try:
        rows = conn.execute("""
            SELECT m.text, m.attributedBody, m.is_from_me, h.id FROM message m
              JOIN handle h ON m.handle_id = h.ROWID
             WHERE lower(h.id) IN (%s) AND m.ROWID > ? ORDER BY m.ROWID DESC LIMIT ?
        """ % ",".join("?" * len(allow)),
            (*[a.lower() for a in allow], max(_load_floor(), int(env_store.get("IMESSAGE_START_ROW") or 0)), limit)).fetchall()
    except Exception:
        return []
    sent = notify.recent_sent()
    out = []
    for text, blob, from_me, handle in reversed(rows):
        body = (text or "").strip() or _decode_attributed_body(blob).strip()
        if not body:
            continue
        ours = _sent_by_us(from_me, handle) or _is_ours(body, sent)
        out.append({"role": "assistant" if ours else "user", "content": body})
    return _collapse_repeats(out)


_RESET_CMDS = ("/reset", "/clear", "/new")


def _slash_command(body: str, rowid: int) -> str | None:
    """Handle a /command typed by the user. Returns the reply, or None if not a command.

    Answered directly rather than through the model: these are mechanical, and a reset in
    particular must be exact — routing it through the LLM would make "did it actually
    forget?" a matter of interpretation.
    """
    cmd = (body or "").strip().lower()
    if cmd in _RESET_CMDS:
        _mark_reset_pending()       # pinned by the next message; see _reset_pending
        return "Fresh start — I've forgotten what we were talking about."
    if cmd == "/help":
        return "/reset — forget the conversation so far. /help — this."
    return None


def _collapse_repeats(msgs: list) -> list:
    """Keep only the newest instance of any assistant turn that appears more than once.

    Guards against a self-reinforcing copy loop: the model answers by repeating one of its
    own earlier replies, that copy lands in the thread, the rebuilt history then contains
    two instances, which makes copying still more likely — and it can never age out of the
    window because every turn adds another instance. Observed in the wild: the same
    "Taiwan no celebrate Thanksgiving" reply returned to three unrelated questions in a row,
    reproduced verbatim down to the decoder's stray leading byte.
    Duplicate assistant turns carry no context a single instance does not, so collapsing
    them is safe; user turns are never collapsed (a user may legitimately repeat themselves,
    and that repetition is meaningful)."""
    seen, kept = set(), []
    for m in reversed(msgs):                    # newest first, so the newest copy survives
        if m["role"] == "assistant":
            key = _norm(m["content"])[:200]
            if key and key in seen:
                continue
            seen.add(key)
        kept.append(m)
    return list(reversed(kept))


def _answer(text: str, history: list, origin: str = "") -> str:
    """Ask the RUNNING token server's /chat endpoint instead of importing chat_backend.

    Why HTTP rather than a direct call: this bridge is launchd-spawned, and macOS attributes
    Local Network permission to the process lineage — a launchd child cannot reach LAN
    devices (WiZ/Roomba/TV) at all, so in-process device tools silently fail ("lights not
    responding"). token_server holds the granted lineage, so routing through it makes every
    device tool work, and the bridge only needs loopback HTTP (no special permission)."""
    import urllib.request
    history.append({"role": "user", "content": text})
    body = json.dumps({"messages": history[-12:],
                       "persona": os.environ.get("IMESSAGE_PERSONA"),
                       "origin": origin}).encode()
    reply = ""
    try:
        req = urllib.request.Request(CHAT_URL, data=body,
                                     headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=180) as resp:
            for raw in resp:
                line = raw.decode("utf-8", "ignore").strip()
                if not line.startswith("data: "):
                    continue
                ev = json.loads(line[6:])
                if ev.get("type") == "delta":
                    reply += ev.get("text", "")
                elif ev.get("type") == "error":
                    reply = f"(hit a snag: {str(ev.get('message'))[:120]})"
    except Exception as e:
        reply = f"(couldn't reach the assistant: {type(e).__name__})"
    reply = reply.strip() or "…"
    history.append({"role": "assistant", "content": reply})
    return reply[:MAX_REPLY_CHARS]


def _paraphrase(name: str, output: str, partial: bool = False) -> str:
    """Turn a finished session's RAW transcript into a short reply in the assistant's voice.

    The raw last_output is the agent's whole working narration ("Let me search the web...",
    "The page loads via JavaScript...") with the answer buried at the end — dumping it reads
    like a debug log. The voice path already summarizes completions via generate_reply; this
    is the text equivalent. Loopback LLM call only (no LAN tools), so it works from this
    launchd-spawned process."""
    tail = output[-4000:]
    try:
        import config
        import personas
        system = personas.build_text_instructions(
            personas.resolve(os.environ.get("IMESSAGE_PERSONA")), config.enabled_integrations())
        lead = ("You were looking into '" + name + "' for the user and it did NOT finish "
                "cleanly — say so briefly in your first words, then give whatever useful "
                "findings ARE in the notes below (they are usually most of the answer), and "
                "offer to keep digging. " if partial else
                "You finished looking into '" + name + "' for the user. ")
        instruction = (
            lead + "Write the reply you would "
            "TEXT them: 2-4 short sentences in your own voice. KEEP the concrete specifics "
            "(dates, times, venues, prices, numbers, and any URL exactly as written). Do NOT "
            "include your research process, step-by-step narration, or headings — just the "
            "answer, as if you looked it up yourself.\n\nWhat you found:\n" + tail)
        body = json.dumps({
            "model": os.environ["LLM_MODEL"],
            "messages": [{"role": "system", "content": system},
                         {"role": "user", "content": instruction}],
            "temperature": 0.4,
            "chat_template_kwargs": {"enable_thinking": False},
        }).encode()
        import urllib.request
        req = urllib.request.Request(
            os.environ["OPENAI_BASE_URL"].rstrip("/") + "/chat/completions", data=body,
            headers={"Content-Type": "application/json",
                     "Authorization": f"Bearer {os.environ.get('OPENAI_API_KEY','x')}"})
        with urllib.request.urlopen(req, timeout=120) as r:
            msg = json.load(r)["choices"][0]["message"].get("content") or ""
        msg = msg.strip()
        if msg:
            return msg[:MAX_REPLY_CHARS]
    except Exception as e:
        print(f"[imessage] paraphrase failed ({type(e).__name__}) — sending raw tail", flush=True)
    return tail[-MAX_REPLY_CHARS:]


def _deliver_finished_sessions():
    """A background session dispatched from iMessage finishes minutes later, long after the
    turn ended — the voice completion-poller only runs during a live call, so over text the
    result would just sit in the DB. Send it to the conversation it came from."""
    try:
        import session_db as db
    except Exception:
        return
    for r in db.list_recent(limit=20):
        if r.get("status") not in ("done", "error"):
            continue
        origin = (r.get("origin") or "")
        if not origin.startswith("imessage:"):
            continue
        updated = r.get("updated_at") or 0
        if (r.get("announced_at") or 0) >= updated:
            continue                     # this completion was already delivered
        # The task may itself have been "text me the link", in which case the agent already
        # messaged the user during the run and our follow-up would just repeat the answer.
        # Scoped to this run (created_at) so a reused session name can't suppress a new one.
        if notify.sent_by_session(r["name"], since=r.get("created_at") or 0):
            print(f"[imessage] '{r['name']}' already messaged you itself — "
                  f"skipping duplicate follow-up", flush=True)
            db.mark_announced(r["name"], completed_at=updated)
            continue
        chat_guid = (notify.chat_guid()
                     or origin.split("imessage:", 1)[1])
        out = (r.get("last_output") or "").strip()
        if r["status"] == "done":
            msg = _paraphrase(r["name"], out) if out else "All done."
        elif len(out) > 400:
            # A failed run is rarely empty — it usually died AFTER finding most of the
            # answer (context overflow mid-extraction, a blocked source, a timeout).
            # Throwing that away and saying "I couldn't finish" wastes real work, so
            # summarize what it did get and be honest that it is partial.
            msg = _paraphrase(r["name"], out, partial=True)
        else:
            msg = "I couldn't finish that one — want me to try again?"
        print(f"[imessage] follow-up for '{r['name']}' -> {chat_guid}", flush=True)
        if chat_guid and notify.imessage_chat(msg, chat_guid):
            pass
        else:
            notify.imessage(msg)
        db.mark_announced(r["name"], completed_at=updated)


def main():
    allow = _allowed()
    if not allow:
        print("[imessage] no IMESSAGE_ALLOW set — refusing to run "
              "(an empty allowlist would answer anyone)", flush=True)
        return
    try:
        conn = _connect()
        conn.execute("SELECT count(*) FROM message").fetchone()
    except Exception as e:
        print(f"[imessage] cannot read {DB}: {e}\n"
              f"[imessage] grant Full Disk Access to {sys.executable} in "
              f"System Settings > Privacy & Security > Full Disk Access, then restart.",
              flush=True)
        return

    link = env_store.get("IMESSAGE_LINK_ID")
    last = max(_load_last(), int(env_store.get("IMESSAGE_START_ROW") or 0))
    if not last:                       # first run: start from NOW, never replay history
        last = conn.execute("SELECT COALESCE(MAX(ROWID), 0) FROM message").fetchone()[0]
        _save_last(last)
    print(f"[imessage] bridge up — allowlist={sorted(allow)} from rowid {last}", flush=True)

    history: list = []
    last_change = time.time()
    last_seen_max = last
    # Messages sync stalls have been frequent (3x in one evening). Heal fast while a
    # conversation is live, slowly when idle so we don't bounce Messages all night.
    STALL_ACTIVE = float(os.environ.get("IMESSAGE_STALL_ACTIVE_SECONDS", "180"))
    STALL_IDLE = float(os.environ.get("IMESSAGE_STALL_IDLE_SECONDS", "1800"))
    last_user_msg = 0.0
    while True:
        try:
            if link != env_store.get("IMESSAGE_LINK_ID"):
                link = env_store.get("IMESSAGE_LINK_ID")
                allow = _allowed()
                if not allow:
                    return
                last = max(last, int(env_store.get("IMESSAGE_START_ROW") or 0))
                history.clear()
            for rowid, handle, body, chat_guid, from_me in _new_messages(conn, last):
                if link != env_store.get("IMESSAGE_LINK_ID"):
                    break
                last = rowid
                _save_last(last)
                if not _handle_matches(handle, allow):
                    print(f"[imessage] ignored message from {handle}", flush=True)
                    continue
                if _sent_by_us(from_me, handle) or \
                        _is_ours(body, list(_SENT) + list(notify.recent_sent())):
                    print(f"[imessage] skipped own echo: {body[:50]}", flush=True)
                    continue
                if _reset_pending():
                    # This message is the first of the new conversation: everything before
                    # it — including our own reset confirmation, whenever it landed — is out.
                    _save_floor(rowid - 1)
                    print(f"[imessage] reset pinned at floor={rowid - 1}", flush=True)
                reply = _slash_command(body, rowid)
                if reply is not None:
                    # Deliberately ahead of the duplicate guard and rate limit: /reset must
                    # work even when those would suppress a message, since it is what the
                    # user reaches for when the conversation has gone wrong.
                    _SENT.append(_norm(reply))
                    target = notify.chat_guid() or chat_guid
                    if not (target and notify.imessage_chat(reply, target)):
                        notify.imessage(reply, handle)
                    print(f"[imessage] command {body.strip()} -> "
                          f"floor={_floor_raw() or 0}", flush=True)
                    continue
                # Duplicate-input suppression: a physical action (feed the cat, unlock,
                # order) must not fire twice from a repeated/echoed message.
                nb, now = _norm(body), time.time()
                if any(k == nb and now - t < REPEAT_WINDOW for k, t in _SEEN_IN):
                    print(f"[imessage] duplicate within {REPEAT_WINDOW}s — ignoring: "
                          f"{body[:50]}", flush=True)
                    continue
                _SEEN_IN.append((nb, now))
                if not _rate_ok():
                    print("[imessage] rate limit hit — pausing replies (loop guard)",
                          flush=True)
                    continue
                last_user_msg = time.time()
                print(f"[imessage] <- {handle}: {body[:80]}", flush=True)
                history = _history_for(conn, allow)
                if not history or history[-1]["content"] != body:
                    history.append({"role": "user", "content": body})
                reply = _answer(body, history[:-1], f"imessage:{chat_guid}")
                if link != env_store.get("IMESSAGE_LINK_ID"):
                    break
                _SENT.append(_norm(reply))      # remember BEFORE sending (it echoes fast)
                print(f"[imessage] -> {reply[:80]}", flush=True)
                # Every reply goes to the ONE configured destination, so answers and alerts
                # never scatter across threads; fall back to the originating chat only if
                # nothing is configured. (This does not decide bubble colour — see notify.)
                target = notify.chat_guid() or chat_guid
                if not (target and notify.imessage_chat(reply, target)):
                    notify.imessage(reply, handle)
            if link != env_store.get("IMESSAGE_LINK_ID"):
                continue
            _deliver_finished_sessions()
            # Messages.app occasionally stops syncing new rows to chat.db entirely (seen
            # twice live) — the bridge then looks dead while texts pile up on the phone.
            # Nothing distinguishes "stalled" from "quiet", so after a long silence give
            # Messages a restart; it is harmless if it was merely quiet.
            stalled = False
            cur_max = conn.execute("SELECT COALESCE(MAX(ROWID),0) FROM message").fetchone()[0]
            if cur_max != last_seen_max:
                last_seen_max, last_change = cur_max, time.time()
            else:
                # "active" = the user texted recently, so silence is suspicious
                window = (STALL_ACTIVE if time.time() - last_user_msg < 900 else STALL_IDLE)
                stalled = time.time() - last_change > window
            if cur_max == last_seen_max and stalled:
                print(f"[imessage] no new messages for {int(window)}s — "
                      "restarting Messages.app to resync",
                      flush=True)
                subprocess.run(["osascript", "-e", 'tell application "Messages" to quit'],
                               capture_output=True, timeout=20)
                time.sleep(4)
                subprocess.run(["open", "-a", "Messages"], capture_output=True, timeout=20)
                last_change = time.time()
        except Exception as e:
            print(f"[imessage] loop error: {e}", flush=True)
            time.sleep(5)
        time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    with open(os.path.join(os.path.dirname(STATE), ".imessage_bridge.lock"), "a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            sys.exit(0)
        main()
