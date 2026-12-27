#!/usr/bin/env python3
"""Unified onboarding CLI for the voice agent's home integrations.

    python agent/onboard.py <wiz|nest|tesla|ring|tv|petlibro|roomba>

Each flow LINKS the integration (auth / discovery / pairing), stores its secrets in
agent/.env.local, and flips its <NAME>_ENABLED flag so the voice + chat agent expose its
tools. Out of the box nothing is enabled except the OpenCode background-session tools; a
home integration only appears to the assistant after you onboard it here.
"""
import os
import sys
import subprocess

_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, _DIR)

try:
    from dotenv import load_dotenv
    load_dotenv(os.path.join(_DIR, ".env.local"))
except Exception:
    pass

import config
import env_store

PY = sys.executable


def _run(script, *args):
    """Run one of the existing interactive auth scripts as a subprocess (inherits the tty so its
    email/password/PIN prompts work), returning its exit code."""
    return subprocess.call([PY, os.path.join(_DIR, script), *args])


# ---------- integrations whose existing auth script already persists its own secrets ----------
def onboard_ring():
    """Ring: interactive Amazon login (+ 2FA) -> RING_TOKEN_JSON."""
    _run("ring_auth.py")


def onboard_petlibro():
    """PetLibro: interactive login -> email + password hash + token."""
    if _run("petlibro_auth.py") == 0:
        env_store.enable("PETLIBRO_ENABLED")
        print("\n✓ PetLibro enabled. Restart the agent to expose the feeder tools.")


def onboard_tesla():
    """Tesla Fleet API: needs a developer app + a public domain hosting the signing key first."""
    missing = [k for k in ("TESLA_CLIENT_ID", "TESLA_CLIENT_SECRET", "TESLA_REDIRECT_URI", "TESLA_DOMAIN")
               if not os.environ.get(k)]
    if missing:
        print("Tesla needs these in agent/.env.local first: " + ", ".join(missing))
        print("Create a Tesla developer app (developer.tesla.com), host its command-signing public key")
        print("at https://<your-domain>/.well-known/appspecific/com.tesla.3p.public-key.pem, then re-run.")
        return
    if _run("tesla_auth.py") == 0:
        env_store.enable("TESLA_ENABLED")
        print("\n✓ Tesla enabled (after you tap the virtual-key link on your phone). Restart the agent.")


# ---------- TV: PIN pairing, then remember the host ----------
def onboard_tv():
    """TV: pair over the Android TV Remote protocol (a PIN shows on the TV)."""
    host = input("TV IP address (blank to use the cached device): ").strip()
    if _run("tv_pair.py", *( [host] if host else [] )) == 0:
        if host:
            env_store.upsert_env("TV_HOST", host)
        env_store.enable("TV_ENABLED")
        print("\n✓ TV enabled. Restart the agent to expose the TV tools.")


# ---------- Roomba: fetch the LOCAL control password from the iRobot cloud ----------
def onboard_roomba():
    """Roomba: iRobot cloud login to fetch the local MQTT password + BLID, then local-only."""
    import getpass
    import roomba_cloud_pw as rc
    email = input("iRobot account email: ").strip()
    pw = getpass.getpass("iRobot password (hidden): ")
    devices = rc.robots(email, pw)
    if not devices:
        print("No robots available.")
        return
    for i, (name, _, _) in enumerate(devices, 1):
        print(i, name)
    index = int(input("Robot number: ")) - 1 if len(devices) > 1 else 0
    _, blid, rpw = devices[index]
    ip = input("Roomba's LAN IP address: ").strip()
    env_store.save({"ROOMBA_BLID": blid, "ROOMBA_PASSWORD": rpw, "ROOMBA_IP": ip,
                    "ROOMBA_ENABLED": "true"})
    print("\n✓ Roomba enabled. Restart the agent to expose the vacuum tools.")


# ---------- WiZ lights: UDP-discover bulbs and name them ----------
def onboard_wiz():
    """WiZ: discover bulbs on the LAN over UDP, then give each a friendly name."""
    import time
    import wiz_tools
    print("Discovering WiZ bulbs on the LAN (UDP broadcast) ...")
    try:
        wiz_tools.prime_discovery()
        time.sleep(2)
    except Exception as e:
        print("  (discovery note:", e, ")")
    found = dict(getattr(wiz_tools, "_ip_by_mac", {}) or {})
    pairs = []
    if found:
        print(f"Found {len(found)} bulb(s). Give each a name you'll say out loud (e.g. 'bedside', 'kitchen').")
        for mac, ip in found.items():
            nm = input(f"  Name for bulb {mac} (at {ip}) [blank to skip]: ").strip()
            if nm:
                pairs.append(f"{nm}={mac}")
    else:
        print("No bulbs auto-discovered (they must be set up in the WiZ app on this LAN first).")
    while True:
        extra = input("  Add a bulb manually as name=mac (blank to finish): ").strip()
        if not extra:
            break
        pairs.append(extra)
    if not pairs:
        print("No bulbs configured — nothing enabled.")
        return
    env_store.upsert_env("WIZ_LIGHTS", ",".join(pairs))
    env_store.upsert_env("WIZ_BROADCAST", os.environ.get("WIZ_BROADCAST", "255.255.255.255"))
    env_store.enable("WIZ_ENABLED")
    print("\n✓ WiZ enabled:", ", ".join(pairs), "\nRestart the agent to expose the light tools.")


# ---------- Nest: guided (SDM needs a Google Cloud project set up first) ----------
def onboard_nest():
    """Nest: Google Smart Device Management. Requires external Google Cloud + OAuth setup."""
    print("Nest uses Google's Smart Device Management API, which needs a one-time external setup:")
    print("  1. Follow https://developers.google.com/nest/device-access/get-started")
    print("  2. Create a Device Access project (SDM), an OAuth client, and authorize your account")
    print("  3. Capture the OAuth refresh token and your thermostat's device id.")
    print("Then enter the values here:\n")
    fields = [("NEST_PROJECT_ID", "SDM project id"),
              ("NEST_CLIENT_ID", "OAuth client id"),
              ("NEST_CLIENT_SECRET", "OAuth client secret"),
              ("NEST_REFRESH_TOKEN", "OAuth refresh token"),
              ("NEST_DEVICE_ID", "thermostat device id")]
    vals = {}
    for key, prompt in fields:
        v = input(f"  {prompt}: ").strip()
        if not v:
            print("  (required — aborting, nothing saved)")
            return
        vals[key] = v
    for key, v in vals.items():
        env_store.upsert_env(key, v)
    env_store.enable("NEST_ENABLED")
    print("\n✓ Nest enabled. Restart the agent to expose the thermostat tools.")


# ---------- OpenCode background sessions (the run_agent/session tools) ----------
def onboard_opencode():
    """Verify opencode + a local-LLM provider, install the lean 'local' agent, enable session tools."""
    import opencode_setup
    opencode_setup.configure()
    env_store.enable("OPENCODE_ENABLED")
    print("\n✓ OpenCode sessions enabled. Restart the agent to expose the run_agent/session tools.")


ONBOARDERS = {
    "opencode": onboard_opencode,
    "wiz": onboard_wiz, "nest": onboard_nest, "tesla": onboard_tesla, "ring": onboard_ring,
    "tv": onboard_tv, "petlibro": onboard_petlibro, "roomba": onboard_roomba,
}


def main():
    if len(sys.argv) != 2 or sys.argv[1] not in ONBOARDERS:
        print("usage: python agent/onboard.py <" + "|".join(ONBOARDERS) + ">")
        print("\nCurrently enabled integrations:", ", ".join(sorted(config.enabled_integrations())) or "none")
        return 1
    ONBOARDERS[sys.argv[1]]()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
