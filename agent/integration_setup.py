"""Provider checks. Only approved settings leave these adapters for persistence."""
import asyncio
import ipaddress
import os
from pathlib import Path
import re
import sqlite3
import sys



class SetupError(Exception):
    """Safe, actionable message for the person connecting an integration."""


def field(data, key, pattern=None):
    value = data.get(key)
    if not isinstance(value, str) or not value.strip() or len(value) > 1024:
        raise SetupError("Fill in all required fields.")
    if key != "password":
        value = value.strip()
    if pattern and not re.fullmatch(pattern, value):
        raise SetupError(f"Check the {key.replace('_', ' ')} and try again.")
    return value


def local_ip(data):
    try:
        ip = ipaddress.IPv4Address(field(data, "host"))
        if any(ip in ipaddress.ip_network(net) for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")):
            return str(ip)
    except ValueError:
        pass
    raise SetupError("Enter the device’s local IPv4 address, such as 192.168.1.42.")


def lights(data):
    rows = data.get("lights")
    if not isinstance(rows, list) or not rows:
        raise SetupError("Add a light first.")
    bulbs = {}
    for row in rows:
        name = field(row, "name", r"[\w .'-]{1,48}").lower()
        mac = re.sub("[:-]", "", field(row, "mac")).lower()
        if not re.fullmatch("[0-9a-f]{12}", mac):
            raise SetupError("Each light needs its 12-digit MAC address.")
        if name in bulbs or mac in bulbs.values():
            raise SetupError("Give each bulb a unique name and address.")
        bulbs[name] = mac
    return {"WIZ_LIGHTS": ",".join(f"{n}={m}" for n, m in bulbs.items()), "WIZ_LAMPS": ""}


def discover(name):
    if name == "wiz":
        import wiz_tools
        return [{"mac": m} for m in wiz_tools._discover() if re.fullmatch("[0-9a-f]{12}", m)]
    from pychromecast.discovery import discover_chromecasts, stop_discovery
    # Passing an offline saved host here can block shutdown well beyond
    # the discovery timeout. Show its address separately in the form.
    devices, browser = discover_chromecasts(timeout=5)
    try:
        return [{"host": d.host, "name": d.friendly_name} for d in devices if d.host]
    finally:
        stop_discovery(browser)


async def pair(host):
    from androidtvremote2 import AndroidTVRemote
    import tv_tools
    remote = AndroidTVRemote("Kronik", tv_tools._REMOTE_CERT, tv_tools._REMOTE_KEY, host)
    try:
        await remote.async_generate_cert_if_missing()
        os.chmod(tv_tools._REMOTE_KEY, 0o600)
        await remote.async_start_pairing()
        return remote
    except BaseException:
        remote.disconnect()
        raise


async def appliances(name, data):
    email = field(data, "email", r"[^\s@]+@[^\s@]+")
    password = field(data, "password")
    if name == "roomba":
        import roomba_cloud_pw
        host = local_ip(data)
        robots = await asyncio.to_thread(roomba_cloud_pw.robots, email, password)
        return [(label, {"ROOMBA_IP": host, "ROOMBA_BLID": blid, "ROOMBA_PASSWORD": pw})
                for label, blid, pw in robots]
    import petlibro_tools as feeder
    hashed = feeder.md5(password)
    token = await feeder.authenticate(email, hashed, "US")
    result = await feeder._post("/device/device/list", {}, token=token)
    if result.get("code") != 0:
        raise SetupError("PetLibro couldn’t list your feeders. Try again.")
    return [(d.get("name") or "Feeder", {"PETLIBRO_EMAIL": email, "PETLIBRO_PWD_MD5": hashed,
             "PETLIBRO_COUNTRY": "US", "PETLIBRO_TOKEN": token, "PETLIBRO_DEVICE_SN": d["deviceSn"]})
            for d in result.get("data") or [] if d.get("deviceSn")]


def verify_robot(settings):
    import roomba_tools
    robot = roomba_tools._connect(tries=1, settings=settings)
    try:
        if not robot.master_state:
            raise SetupError("No response. Check the robot’s address and close the iRobot app.")
    finally:
        robot.disconnect()


def messages(data):
    if sys.platform != "darwin":
        raise SetupError("iMessage needs a Mac running Kronik.")
    handles = [s.strip().lower() for s in field(data, "allow").split(",")]
    if not all(re.fullmatch(r"\+[1-9]\d{7,14}|[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}", h)
               for h in handles):
        raise SetupError("Use full phone numbers with a + and country code or Apple ID emails.")
    db = Path.home() / "Library/Messages/chat.db"
    try:
        conn = sqlite3.connect(db.as_uri() + "?mode=ro", uri=True)
        try:
            row = conn.execute("SELECT COALESCE(MAX(ROWID), 0) FROM message").fetchone()[0]
        finally:
            conn.close()
    except sqlite3.Error:
        raise SetupError("Sign in to Messages and grant Full Disk Access to Kronik’s Python on the Mac.")
    return {"IMESSAGE_ALLOW": ",".join(handles), "IMESSAGE_TO": handles[0], "IMESSAGE_START_ROW": str(row)}


async def start_messages():
    # The bridge takes a singleton lock, so the watchdog and a browser
    # connection can start it concurrently without two replies.
    agent = Path(__file__).resolve().parent
    root = agent.parent
    proc = await asyncio.create_subprocess_exec(
        sys.executable, str(root / "scripts/daemon.py"), str(root / "imessage.log"),
        sys.executable, str(agent / "imessage_bridge.py"), cwd=agent)
    await proc.wait()


async def doordash(login):
    import doordash_tools as dd
    if not os.access(dd._binary(), os.X_OK):
        raise SetupError("Install the official DoorDash CLI on the host first.")
    if login:
        proc = await asyncio.create_subprocess_exec(dd._binary(), "login", stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
        try:
            if await proc.wait():
                raise SetupError("Sign-in didn’t finish. Try again on the host.")
        finally:
            if proc.returncode is None:
                proc.kill()
                await proc.wait()
    with dd._cache_lock:
        dd._address_cache.clear()
    _, error = await asyncio.to_thread(dd._default_address, "Verify DoorDash account for setup")
    if error:
        raise SetupError("Couldn’t verify DoorDash. Sign in on the host and check your saved address.")
