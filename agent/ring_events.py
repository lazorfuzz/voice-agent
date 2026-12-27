"""One short Ring snapshot alert per event, only during an active voice call."""
import asyncio
import json
import logging
import time

from ring_doorbell.listen import RingEventListener

import ring_account
import ring_tools

_log = logging.getLogger("ring_events")
_DEBOUNCE = 25.0
_MAX_EVENT_AGE = 30.0
_last_snap = {}
_sessions = set()


def attach(session, add_shutdown_callback):
    """Share one push listener across calls without delaying voice startup."""
    if not ring_tools.vision_enabled():
        return
    _sessions.add(session)
    startup = asyncio.create_task(start())

    async def detach():
        _sessions.discard(session)
        await startup
        if not _sessions:
            await stop()

    add_shutdown_callback(detach)


async def _dispatch(device_name: str, kind: str) -> None:
    now = time.monotonic()
    if not _sessions or now - _last_snap.get(device_name, -_DEBOUNCE) < _DEBOUNCE:
        return
    _last_snap[device_name] = now
    recipients = _sessions.copy()
    try:
        jpeg, _ = await ring_tools.snapshot(device_name)
        if not jpeg or not recipients.intersection(_sessions):
            return
        description = await ring_tools.describe_image(jpeg, motion=True)
        if not description:
            return
        where = (f"motion at the {device_name} camera" if kind == "motion"
                 else f"someone at the {device_name} doorbell")
        for session in recipients.intersection(_sessions):
            await session.say(f"Heads up — {where}. {description}")
    except Exception as exc:
        _log.warning("Ring alert failed (%s)", type(exc).__name__)


# ---- listener (firebase push) ----
_listener = None
_loop = None
_lock = asyncio.Lock()


def _on_ring_event(ev) -> None:
    """Called by the firebase listener (possibly off-loop). Filter, then schedule async work.
    Skips entirely when no handler is registered → silent + no camera wake."""
    if not _sessions or getattr(ev, "kind", None) not in ("motion", "ding"):
        return
    # The FCM client can deliver its backlog immediately after reconnecting. Those
    # messages retain the Ring event's original epoch timestamp in ``now``; without
    # this guard an event from an hour ago wakes the camera and is announced as if it
    # just happened. Drop it before snapshot capture (and before battery drain).
    event_time = getattr(ev, "now", None)
    if isinstance(event_time, (int, float)):
        age = time.time() - event_time
        if age > _MAX_EVENT_AGE:
            _log.info(
                "ring_events: dropped stale %s from %s (age=%.1fs)",
                getattr(ev, "kind", "event"), getattr(ev, "device_name", "?"), age,
            )
            return
    if _loop is not None:
        asyncio.run_coroutine_threadsafe(_dispatch(ev.device_name, ev.kind), _loop)


async def start():
    try:
        await _start_listener()
    except Exception as exc:
        _log.warning("Ring listener unavailable (%s)", type(exc).__name__)


async def _start_listener() -> bool:
    """Start the push listener (idempotent). Reuses the authed Ring session from ring_tools and
    persists the firebase registration to .env.local (RING_LISTEN_CREDENTIALS)."""
    global _listener, _loop
    async with _lock:
        if _listener is not None:
            return True
        ring = await ring_tools._session()
        account = ring_account.settings()
        raw = account["RING_LISTEN_CREDENTIALS"]
        creds = json.loads(raw) if raw else None

        def _save_creds(c):
            try:
                ring_account.save_listener(account["RING_LINK_ID"], c)
            except Exception:
                _log.exception("ring_events: failed to persist listener credentials")

        listener = RingEventListener(ring, creds, _save_creds)
        listener.add_notification_callback(_on_ring_event)
        _loop = asyncio.get_running_loop()
        ok = await listener.start(timeout=15)
        if ok:
            _listener = listener
            _log.info("ring_events: push listener started")
        else:
            _log.warning("ring_events: push listener failed to start")
        return bool(ok)


async def stop() -> None:
    global _listener
    async with _lock:
        if _listener is not None:
            try:
                await _listener.stop()
            except Exception:
                pass
            _listener = None
