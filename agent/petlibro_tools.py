"""PetLibro cat feeder — cloud control (the feeder exposes NO local API; all ports
filtered). Uses the reverse-engineered PetLibro app API (api.us.petlibro.com).

Auth: PetLibro logs in with email + MD5(password) -> a token. We store the TOKEN plus the
MD5 HASH (not the plaintext password, which is discarded) so the session can silently
re-login when the token expires — otherwise "feed the cat" would break whenever it lapses.
Link in Settings → Integrations.
"""
import hashlib
import logging
import os
import env_store
import uuid

import aiohttp

BASE = "https://api.us.petlibro.com"
_APP_SN = "c35772530d1041699c87fe62348507a8"

_log = logging.getLogger(__name__)


def md5(pw: str) -> str:
    return hashlib.md5(pw.encode("utf-8")).hexdigest()


class _ConnectionChanged(RuntimeError):
    pass


def _upsert_env(key, value, link):
    if not env_store.save({key: value}, expected={"PETLIBRO_LINK_ID": link}):
        raise _ConnectionChanged("Feeder connection changed")


def _tz():
    return os.environ.get("PETLIBRO_TZ", "America/Los_Angeles")


def _headers(token=None):
    h = {"source": "ANDROID", "language": "EN", "timezone": _tz(),
         "version": "1.3.45", "Content-Type": "application/json"}
    if token:
        h["token"] = token
    return h


async def _post(path, body, token=None):
    # Scheduled calls run in fresh event loops. Cache only the token, since
    # aiohttp sessions and their connectors belong to the loop that created them.
    timeout = aiohttp.ClientTimeout(total=20)
    async with aiohttp.ClientSession(timeout=timeout) as session:
        async with session.post(BASE + path, json=body, headers=_headers(token)) as r:
            return await r.json()


async def authenticate(email, pmd5, country):
    body = {"appId": 1, "appSn": _APP_SN, "country": country,
            "email": email, "password": pmd5, "phoneBrand": "", "phoneSystemVersion": "",
            "timezone": _tz(), "thirdId": None, "type": None}
    d = await _post("/member/auth/login", body)
    if d.get("code") != 0 or not d.get("data"):
        raise RuntimeError(f"PetLibro login failed: {d.get('msg', d)}")
    return d["data"]["token"]


async def login(link=None):
    current = env_store.get("PETLIBRO_LINK_ID")
    if link is not None and link != current:
        raise _ConnectionChanged("Feeder connection changed")
    token = await authenticate(env_store.get("PETLIBRO_EMAIL"), env_store.get("PETLIBRO_PWD_MD5"),
                               env_store.get("PETLIBRO_COUNTRY", "US"))
    _upsert_env("PETLIBRO_TOKEN", token, current)
    return token


async def _call(path, body, *, link=None):
    """POST an authenticated endpoint; transparently re-login once if the token lapsed."""
    if link is None:
        link = env_store.get("PETLIBRO_LINK_ID")
    token = env_store.get("PETLIBRO_TOKEN") or await login(link)
    if link != env_store.get("PETLIBRO_LINK_ID"):
        raise _ConnectionChanged("Feeder connection changed")
    d = await _post(path, body, token=token)
    # token-expiry / unauthorized codes -> re-login and retry once
    if d.get("code") in (1009, 1005, 401) or (d.get("msg") or "").upper() in ("TOKEN_ERROR", "NOT_LOGIN"):
        d = await _post(path, body, token=await login(link))
    return d


async def devices() -> list:
    d = await _call("/device/device/list", {})
    if d.get("code") != 0:
        raise RuntimeError("PetLibro device lookup failed")
    return d.get("data", []) or []


async def _first():
    """The first feeder's live record from the device list (it already carries all status —
    online/surplusGrain/battery/weight — so no separate realInfo call). PetLibro identifies
    the device by deviceSn; there is no numeric id."""
    devs = await devices()
    selected = env_store.get("PETLIBRO_DEVICE_SN")
    if selected:
        return next((d for d in devs if d.get("deviceSn") == selected), None)
    return devs[0] if devs else None


def _resilient(fn):
    async def wrap(*a, **k):
        if not env_store.get("PETLIBRO_EMAIL") or not env_store.get("PETLIBRO_PWD_MD5"):
            return "Couldn't reach the cat feeder. Link it in Settings → Integrations."
        try:
            return await fn(*a, **k)
        except Exception as e:
            _log.warning("PetLibro %s failed (%s)", fn.__name__, type(e).__name__)
            return f"Couldn't reach the cat feeder just now ({type(e).__name__}). Try again shortly."
    wrap.__name__ = fn.__name__
    return wrap


@_resilient
async def status() -> str:
    d = await _first()
    if not d:
        return "No PetLibro feeder found on the account."
    name = d.get("name", "the feeder")
    if not d.get("online"):
        return f"{name} is offline right now."
    parts = []
    # HOPPER — the food STORE. warehouseSurplusGrain (GOOD/LOW/…) is richer than the surplusGrain
    # bool. NOTE: the PLAF203 has NO bowl weight sensor (weight/weightPercent are vestigial always-0
    # fields inherited from feeders that do), so we DON'T report a bowl fill — it would be wrong.
    wh = d.get("warehouseSurplusGrain")
    if wh:
        parts.append("hopper full" if str(wh).upper() == "GOOD" else f"hopper {str(wh).lower()}")
    elif d.get("surplusGrain") is not None:
        parts.append("hopper has food" if d.get("surplusGrain") else "hopper empty — refill it")
    # today's feedings = the real "has food been dispensed into the bowl" signal (no bowl scale).
    try:
        gs = (await _call("/device/data/grainStatus", {"id": d["deviceSn"]})).get("data") or {}
        times, qty = gs.get("todayFeedingTimes"), gs.get("todayFeedingQuantity")
        if times is not None:
            parts.append(f"fed {times}× today" + (f" ({qty} portions)" if qty else ""))
    except Exception:
        pass
    # battery (feeder is usually on AC; battery is backup)
    bs, eq = d.get("batteryState"), d.get("electricQuantity")
    if bs:
        parts.append(f"battery {bs}" + (f" ({eq}%)" if eq else ""))
    if d.get("desiccantState") not in (None, ""):
        parts.append(f"desiccant {str(d['desiccantState']).lower()}")
    return f"{name}: " + (", ".join(parts) if parts else "online") + "."


@_resilient
async def feed(portions: int = 1) -> str:
    # A feeder can be replaced in Settings while the device lookup is in flight.
    link = env_store.get("PETLIBRO_LINK_ID")
    d = await _first()
    if not d:
        return "Couldn't find a PetLibro feeder on the account."
    sn, name = d["deviceSn"], d.get("name", "the feeder")
    if not d.get("online"):
        return f"{name} is offline or unavailable. No feeding request was sent."
    cap = int(d.get("maxFeedingCup") or 12)
    n = max(1, min(int(portions or 1), cap))
    try:
        d = await _call("/device/device/manualFeeding",
                        {"deviceSn": sn, "grainNum": n, "requestId": uuid.uuid4().hex}, link=link)
        if not isinstance(d, dict) or "code" not in d:
            raise ValueError("Missing feeding confirmation")
    except _ConnectionChanged:
        return "Couldn't feed because the feeder connection changed. No feeding request was accepted."
    except Exception as e:
        # A lost response can follow a successful dispense. Never retry blindly.
        _log.warning("PetLibro feed unconfirmed (%s)", type(e).__name__)
        return "Couldn't confirm the feeding. Check the feeder history before feeding again."
    if d.get("code") != 0:
        return f"Couldn't feed right now ({d.get('msg', 'error')})."
    return f"Fed the cat — dispensed {n} portion{'s' if n != 1 else ''} from {name}."


async def probe() -> dict:
    """Connectivity check for setup: logs in, lists devices, dumps one realInfo (raw keys)."""
    await login()
    devs = await devices()
    return {"devices": [{"name": d.get("name"), "sn": d.get("deviceSn"),
                         "product": d.get("productName")} for d in devs]}
