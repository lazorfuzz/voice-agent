"""Out-of-band user notification helpers: iMessage (reaches the phone in seconds) and a
macOS notification on this Mac. Used by watchers/automations that need to alert the user
while no voice session is live. Both are best-effort and never raise.

Hard-won AppleScript rules baked in here — reuse this module, don't re-derive them:
  - MODERN syntax only: `participant ... of account`. The legacy `buddy ... of service`
    form exits 0 on current macOS while silently sending nothing.
  - Raw UTF-8 strings (ensure_ascii=False): AppleScript cannot parse \\uXXXX escapes, so an
    emoji in the text otherwise kills the whole script with a syntax error.
"""
import env_store
import json
import os
import re
import subprocess
import time

def target() -> str:
    """The ONE handle everything is sent to — replies, watcher alerts, announcements.

    Read at call time, not import time, so a SIGHUP config reload takes effect.
    Defaults to IMESSAGE_ALLOW's first phone number (else its first entry), so the common
    single-user setup needs no destination config at all. Preferring the phone number is
    not cosmetic: when this Mac and the phone share one Apple ID, sending TO the number is
    what makes replies arrive as a normal incoming thread instead of looking self-sent —
    see ONBOARDING.md.
    """
    t = env_store.get("IMESSAGE_TO", "").strip()
    if t:
        return t
    handles = [h.strip() for h in env_store.get("IMESSAGE_ALLOW", "").split(",") if h.strip()]
    return next((h for h in handles if h.lstrip("+").isdigit()), handles[0] if handles else "")


def chat_guid(handle: str = "") -> str:
    """Messages addresses a conversation as `any;-;<handle>`; accept either form."""
    h = handle or target()
    return h if h.startswith("any;-;") else (f"any;-;{h}" if h else "")

# Shared record of everything WE send (any process: bridge replies, ticket alerts, dream
# announcements). The iMessage bridge reads it so an outgoing message echoing back in a
# self-chat is never mistaken for user input and answered.
SENTLOG = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".imessage_sent")


def norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (s or "").lower())


# Which background session (if any) sent a message. A task can legitimately BE "text me the
# link", so the agent messages the user itself — and the completion follow-up would then
# report the same result a second time. Written here because this is the one place every
# outgoing message passes through, whatever process sends it.
SENT_BY = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".imessage_sent_by")


def _record_sent(text: str):
    try:
        lines = []
        if os.path.exists(SENTLOG):
            with open(SENTLOG) as f:
                lines = f.read().splitlines()[-99:]
        lines.append(norm(text)[:200])
        with open(SENTLOG, "w") as f:
            f.write("\n".join(lines))
    except Exception:
        pass
    session = os.environ.get("KRONIK_SESSION", "").strip()
    if not session:
        return                          # not sent from inside a background session
    try:
        lines = []
        if os.path.exists(SENT_BY):
            with open(SENT_BY) as f:
                lines = f.read().splitlines()[-199:]
        lines.append(f"{session}\t{time.time():.0f}")
        with open(SENT_BY, "w") as f:
            f.write("\n".join(lines) + "\n")
    except Exception:
        pass


def sent_by_session(name: str, since: float = 0.0) -> bool:
    """Did background session `name` message the user itself (after `since`)?

    Used to suppress a duplicate completion follow-up. `since` should be the session's start
    time so an old run of a REUSED session name cannot suppress a fresh result.
    """
    if not name:
        return False
    try:
        with open(SENT_BY) as f:
            for line in f:
                s, _, ts = line.strip().partition("\t")
                if s == name and float(ts or 0) >= since:
                    return True
    except Exception:
        pass
    return False


def recent_sent() -> set:
    try:
        with open(SENTLOG) as f:
            return set(f.read().splitlines())
    except Exception:
        return set()


def imessage(text: str, to: str = "") -> bool:
    """Send an iMessage via Messages.app. Returns True if osascript accepted it.

    Everything (bridge replies, watcher alerts, announcements) goes to the single
    destination from target(), so the conversation never scatters across threads.
    Addressing the conversation is tried first; sending to the handle is only a fallback for
    the first-ever message, when no conversation exists yet to address.

    BUBBLE COLOUR is NOT decided here, and cannot be fixed from the sending side. If this
    host and the recipient's phone share ONE Apple ID, and the phone lists the alias we send
    FROM under Settings > Messages > Send & Receive ("You can be reached at"), the phone
    recognises that alias as ITSELF and renders our messages as self-sent (blue), whatever
    we target. Fix it on the RECEIVING device: leave only the alias it should identify as
    (normally its phone number), so the alias we send from belongs to a different party.
    It then stays correct only while this host keeps sending from a DIFFERENT alias
    (Messages > Settings > iMessage > "Start new conversations from").
    Never diagnose colour from this host's chat.db — it records is_from_me=1 either way,
    because it is the sender. Only the receiving device can answer it."""
    to = to or target()
    if not to:
        return False
    if imessage_chat(text, chat_guid(to)):
        return True
    script = (
        'tell application "Messages"\n'
        '    set targetAccount to 1st account whose service type = iMessage\n'
        f'    set targetBuddy to participant {json.dumps(to, ensure_ascii=False)} of targetAccount\n'
        f'    send {json.dumps(text, ensure_ascii=False)} to targetBuddy\n'
        'end tell')
    _record_sent(text)          # record BEFORE sending — the echo can arrive instantly
    try:
        r = subprocess.run(["osascript", "-e", script], timeout=15,
                           capture_output=True, text=True)
        # Log BOTH outcomes: a launchd-spawned process may lack Automation (Apple Events)
        # permission for Messages.app, and a silent failure here looks like "no reply".
        print(f"[notify] iMessage rc={r.returncode} to={to} "
              f"out={r.stdout.strip()[:120]!r} err={r.stderr.strip()[:200]!r}", flush=True)
        return r.returncode == 0
    except Exception as e:
        print(f"[notify] iMessage error: {e}", flush=True)
        return False


def imessage_chat(text: str, chat_guid: str) -> bool:
    """Send INTO a specific existing conversation (chat guid), not just to a handle.

    A handle can belong to several chats (e.g. the "note to self" thread AND a
    phone-number thread), and sending by handle lets macOS choose — which split replies
    into a different thread than the user was typing in. Targeting the chat guid keeps
    the conversation in one place."""
    if not chat_guid:
        return False
    _record_sent(text)
    script = (
        'tell application "Messages"\n'
        f'    send {json.dumps(text, ensure_ascii=False)} to chat id '
        f'{json.dumps(chat_guid, ensure_ascii=False)}\n'
        'end tell')
    try:
        r = subprocess.run(["osascript", "-e", script], timeout=15,
                           capture_output=True, text=True)
        print(f"[notify] iMessage(chat) rc={r.returncode} guid={chat_guid} "
              f"err={r.stderr.strip()[:160]!r}", flush=True)
        return r.returncode == 0
    except Exception as e:
        print(f"[notify] iMessage(chat) error: {e}", flush=True)
        return False


def mac_notification(title: str, text: str):
    try:
        subprocess.run(["osascript", "-e",
                        f'display notification {json.dumps(text, ensure_ascii=False)} '
                        f'with title {json.dumps(title, ensure_ascii=False)} '
                        f'sound name "Glass"'], timeout=10, capture_output=True)
    except Exception:
        pass
