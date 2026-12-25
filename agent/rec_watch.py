"""Recreation.gov timed-entry drop watcher (one-shot, spawned detached by the automations
runner). Polls the public availability endpoint through a release window and, the moment
tickets appear for the target date, alerts through every channel we have:
  - iMessage (via Messages.app) — the one that reaches the user's phone in seconds
  - a macOS notification on this Mac
  - Activity in the web app
It only WATCHES and alerts with the booking link — actual checkout stays human
(rec.gov prohibits automated purchase, and checkout is captcha-guarded anyway).

Usage: rec_watch.py <facility_id> <date YYYY-MM-DD> <start_iso_local HH:MM> <minutes> <label> [tour_id]
       (tour_id optional: restrict the poll to one ticket; blank = whole facility.
        A facility-level poll also reports OTHER tickets' stock — e.g. a small
        always-open pool — which can false-alert on the wrong product.)
"""
import atexit
import json
import os
import subprocess
import sys
import time
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
try:      # be self-sufficient: a watcher may be spawned by a runner started before a
    from dotenv import load_dotenv   # config change, so don't rely on inherited env
    load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env.local"))
except Exception:
    pass
import activity
import notify

UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"
RETRY_ON_ERROR = 45   # seconds to wait after a failed/rate-limited availability read


def _keep_awake():
    """Stop the Mac idle-sleeping through the release window (caffeinate -i while the
    watcher is alive). A slept Mac would miss the drop entirely. Best-effort: if
    caffeinate is unavailable the watcher still runs normally."""
    try:
        p = subprocess.Popen(["caffeinate", "-i"],
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except Exception:
        return None
    atexit.register(p.terminate)
    return p


def _availability(facility_id: str, date: str, tour_id: str = ""):
    """[(tour_time, remaining), ok] across primary+secondary buckets.
    ok=False means the read itself failed (HTTP error/rate-limit) — callers must
    retry slower, NOT treat it as "no tickets". Pass tour_id to restrict to one
    tour/ticket (per-tour endpoint)."""
    tour = f"/tour/{tour_id}" if tour_id else ""
    url = (f"https://www.recreation.gov/api/timedentry/availability/facility/"
           f"{facility_id}{tour}?date={date}")
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            recs = json.load(resp)
    except Exception as e:
        # A transport/HTTP failure (incl. 429 rate-limit) is NOT "no tickets":
        # report it as a failed read so the caller backs off instead of
        # treating a throttled response as an empty drop.
        print(f"[rec_watch] availability read failed: {e}", flush=True)
        return [], False
    if not isinstance(recs, list):
        # valid JSON that isn't a record list (e.g. {"error": "facility not found"} on a
        # typo'd id) is a FAILED read, not an empty drop — otherwise a bad id would
        # "watch" silently forever and then report "no tickets appeared".
        print(f"[rec_watch] unexpected availability payload: {str(recs)[:120]}", flush=True)
        return [], False
    from datetime import datetime
    out = []
    now_ts = time.time()

    def _window_open(w):
        try:
            op = datetime.fromisoformat(w["open_timestamp"]).timestamp()
            cl = datetime.fromisoformat(w["close_timestamp"]).timestamp()
            return op <= now_ts <= cl
        except Exception:
            return True             # can't parse -> don't suppress a real alert

    for r in recs:
        inv, res = r.get("inventory_count") or {}, r.get("reservation_count") or {}
        windows = r.get("booking_windows") or {}
        # each bucket counts only while ITS OWN window is open — the primary window being
        # open must not surface a secondary pool whose drop hasn't happened yet
        remaining = 0
        for bucket, wname in (("ANY", "PRIMARY"), ("ANY_SECONDARY", "SECONDARY")):
            if wname in windows and not _window_open(windows[wname]):
                continue
            remaining += max(0, (inv.get(bucket) or 0) - (res.get(bucket) or 0))
        if remaining > 0:
            out.append((r.get("tour_time", "?"), remaining))
    return out, True


def main():
    facility_id, date, start_hm, minutes, label = sys.argv[1:6]
    tour_id = sys.argv[6] if len(sys.argv) > 6 else ""
    # Deep link straight to the booking page for THIS date (and the specific ticket type
    # when known) — at drop time you want the calendar already on the right day, not a
    # generic landing page you still have to navigate.
    url = (f"https://www.recreation.gov/timed-entry/{facility_id}"
           + (f"/ticket/{tour_id}" if tour_id else "")
           + f"?date={date}")
    _keep_awake()
    deadline_start = time.mktime(time.strptime(
        f"{time.strftime('%Y-%m-%d')} {start_hm}", "%Y-%m-%d %H:%M"))
    print(f"[rec_watch] {label}: waiting for {start_hm}, then polling {minutes}min "
          f"for {date}", flush=True)
    # Startup sanity probe: a wrong facility/tour id returns HTTP 200 + [] — identical to
    # "nothing available" — so an unvalidated typo would watch silently for an hour and then
    # report "no tickets appeared". Check for RECORDS (not availability) before committing.
    probe_url = url_api = (f"https://www.recreation.gov/api/timedentry/availability/facility/"
                           f"{facility_id}" + (f"/tour/{tour_id}" if tour_id else "") + f"?date={date}")
    try:
        with urllib.request.urlopen(
                urllib.request.Request(probe_url, headers={"User-Agent": UA}), timeout=10) as r:
            n_records = len(json.load(r) or [])
    except Exception as e:
        n_records = -1
        print(f"[rec_watch] startup probe failed: {e}", flush=True)
    if n_records == 0:
        msg = (f"Heads up — the ticket watch for {label} looks misconfigured: "
               f"recreation.gov returns no schedule at all for {date} "
               f"(facility {facility_id}{'/tour ' + tour_id if tour_id else ''}). "
               f"Nothing will be watched until that's fixed.")
        print(f"[rec_watch] CONFIG ERROR: {msg}", flush=True)
        notify.imessage(msg)
        activity.add(msg, source="rec_watch", title=label, status="error")
        return
    print(f"[rec_watch] probe ok: {n_records} schedule records for {date}", flush=True)

    time.sleep(max(0, deadline_start - time.time()))
    deadline_end = time.time() + int(minutes) * 60
    while time.time() < deadline_end:
        slots, ok = _availability(facility_id, date, tour_id)
        if not ok:
            # rate-limited / network error: back off (10s polling a throttled
            # edge is exactly what keeps the 429 alive)
            time.sleep(RETRY_ON_ERROR)
            continue
        if slots:
            summary = ", ".join(f"{t} ({n} left)" for t, n in slots[:5])
            msg = (f"🎟️ {label} — tickets for {date} are OPEN NOW.\n"
                   f"Slots: {summary}\n"
                   f"Book (opens on {date}): {url}")
            print(f"[rec_watch] HIT: {msg}", flush=True)
            notify.imessage(msg)
            notify.mac_notification("Tickets open!", f"{label} — {date}. Link sent via iMessage.")
            activity.add(
                f"Tickets for {label} on {date} opened up — I pinged your phone with the "
                f"booking link the moment they dropped. Earliest slots: {summary}.",
                source="rec_watch", title=label)
            return
        time.sleep(10)
    print(f"[rec_watch] window closed with no availability for {date}", flush=True)
    activity.add(
        f"I watched the {label} release for {date} but no tickets showed up during the "
        f"drop window.", source="rec_watch", title=label)


if __name__ == "__main__":
    main()
