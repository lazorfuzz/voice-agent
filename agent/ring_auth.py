"""Ring login shared by in-app setup and the optional terminal fallback."""
import asyncio
import getpass

from ring_doorbell import Auth
from ring_doorbell.exceptions import Requires2FAError

import ring_account
from ring_tools import USER_AGENT


async def login(email, password, code=None):
    auth = Auth(USER_AGENT, None, None)
    try:
        token = await auth.async_fetch_token(email, password, code)
        if not token.get("access_token") or not token.get("refresh_token"):
            raise ValueError("Incomplete Ring login")
        ring_account.replace(token)
    finally:
        await auth.async_close()


async def main():
    user = input("Ring/Amazon email: ").strip()
    password = getpass.getpass("Password (hidden): ")
    try:
        await login(user, password)
    except Requires2FAError:
        await login(user, password, input("Verification code: ").strip())
    print("Ring connected. Open Cameras in Kronik to view your devices.")


if __name__ == "__main__":
    asyncio.run(main())
