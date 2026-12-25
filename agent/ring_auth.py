"""One-time interactive Ring login -> persists ONLY the OAuth refresh token to .env.local.

Run it yourself so your Amazon password stays in your terminal and is never seen by anyone
or written to disk:

    cd ~/voice-agent && .venv/bin/python agent/ring_auth.py

It prompts for your Ring/Amazon email, password (hidden), and the 2FA code, exchanges them
for an OAuth token, and writes RING_TOKEN_JSON=<json> into agent/.env.local. The password is
used once for the exchange and then discarded. ring_tools.py refreshes the token from here on.
"""
import asyncio
import getpass
import json

from ring_doorbell import Auth
from ring_doorbell.exceptions import Requires2FAError

from env_store import upsert_env
from ring_tools import USER_AGENT


async def main():
    user = input("Ring/Amazon email: ").strip()
    pw = getpass.getpass("Password (hidden): ")
    auth = Auth(USER_AGENT, None, None)
    try:
        try:
            token = await auth.async_fetch_token(user, pw)
        except Requires2FAError:
            otp = input("2FA code (texted/emailed to you): ").strip()
            token = await auth.async_fetch_token(user, pw, otp)
    finally:
        pw = None  # discard immediately
        await auth.async_close()
    upsert_env("RING_TOKEN_JSON", json.dumps(token))
    print("\n✓ Ring token saved to agent/.env.local (RING_TOKEN_JSON). Password discarded.")


if __name__ == "__main__":
    asyncio.run(main())
