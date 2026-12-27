"""Validate the household session in both web services."""
import hashlib
import hmac
from http.cookies import SimpleCookie
import time


def valid_session(cookie_header: str, secret: str) -> bool:
    if not secret:
        return False
    try:
        tok = SimpleCookie(cookie_header or "")["kronik_session"].value
        exp, sig = tok.split(".")
        want = hmac.new(secret.encode(), exp.encode(), hashlib.sha256).hexdigest()
        return hmac.compare_digest(sig, want) and int(exp) > time.time()
    except Exception:
        return False
