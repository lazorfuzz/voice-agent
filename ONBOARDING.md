# Integrations & onboarding

## Cameras

Choose **Cameras** in the top bar or **Settings → Cameras**. You can switch
between saved cameras by tapping the name above the video. Close the viewer to
stop the stream. The viewer opens one feed at a time and starts muted.

- **Connect Ring** signs in to one shared Ring account. Enter the email and
  password in the camera form, then the Ring verification code if prompted.
  Cameras and doorbells appear automatically. Choose **Refresh** to pick up
  devices added in the Ring app. If the session expires, use **Reconnect Ring**.
  **Disconnect** removes Kronik’s access for everyone using this installation.
- **Add camera link** saves a name, direct URL and format in this browser’s
  local storage. Choose MJPEG for image streams, or Video for formats the browser
  plays directly, including MP4, WebM and native HLS where available. The browser
  needs network access to the camera. Use HTTPS links on HTTPS pages. RTSP URLs
  and camera login pages require a browser-compatible streaming gateway.
  Use the pencil to edit a link or remove it. Links are visible to anyone using
  the same browser profile, so omit passwords and sensitive tokens.

Use HTTPS or localhost. Only share Kronik with people you trust to see your Ring
cameras. The native app stores Ring tokens in `agent/.env.local` and Docker uses
the `ring-data` volume. Sign-in passwords and verification codes are not saved
by Kronik. Disable request-body recording on any proxy you run. Direct streams
go straight to the browser. Only Ring supports [optional still descriptions](README.md#ring-camera-descriptions)
and event history. Start a new voice call after linking to pick up the camera tools.

## Other integrations

Start by copying the template:

```bash
cp agent/.env.local.example agent/.env.local   # fill in the core LiveKit/LLM values
```

Then onboard any integrations you want with the unified CLI:

```bash
cd ~/voice-agent && .venv/bin/python agent/onboard.py <name>
```

Restart the agent afterward so it picks up the newly enabled tools.

| `<name>` | What it controls | Onboarding flow | External prerequisites |
|---|---|---|---|
| `opencode` | Background coding/research sessions (`run_agent`, etc.) | Verifies the opencode binary + a local-LLM provider, installs the lean `local` agent | The [opencode](https://opencode.ai) CLI + a local OpenAI-compatible LLM |
| `wiz`      | WiZ smart lights            | UDP-discovers bulbs on your LAN, you name each one | Bulbs set up in the WiZ app on the same LAN |
| `nest`     | Nest thermostat             | Guided: paste the SDM project/OAuth values | A Google **Device Access** (SDM) project + OAuth client (a one-time Google Cloud setup) |
| `tesla`    | Tesla vehicle               | Registers your domain, OAuth login (browser), then you tap a virtual-key link | A Tesla **developer app** + a public HTTPS domain hosting the command-signing key |
| `tv`       | Android / Google TV         | Enter the TV's IP, type the on-screen PIN | TV on the LAN with the Android TV Remote service |
| `petlibro` | PetLibro pet feeder         | PetLibro email/password login | A PetLibro account |
| `roomba`   | iRobot Roomba               | iRobot cloud login to fetch the local password, then enter the Roomba's LAN IP | A Roomba on the LAN + iRobot account |

## iMessage (macOS only, optional)

Text the assistant from your phone and get replies in Messages. It has the **same tools as
voice**, so anyone who can text an allowlisted handle can run them — `IMESSAGE_ALLOW` is the
security boundary. Off by default.

```bash
# agent/.env.local
IMESSAGE_ALLOW=you@example.com,+15551234567   # ONLY these handles may drive the assistant
IMESSAGE_PERSONA=consuela                     # optional
# IMESSAGE_TO=+15551234567                    # optional; defaults to the first phone
#                                             #   number in IMESSAGE_ALLOW
```

Setting `IMESSAGE_ALLOW` is what turns the bridge on — there is no separate flag. Replies and
alerts all go to one destination (`IMESSAGE_TO`, or the allowlist's first phone number), so
the conversation never splits across threads.

**Grant two macOS permissions**, or the bridge starts and does nothing:

- **Full Disk Access** for `.venv/bin/python` — it reads `~/Library/Messages/chat.db`.
- **Automation → Messages** for the same binary — it sends via AppleScript.

Both are attributed by *process lineage*: a binary granted access when run from Terminal may
still be denied when started by launchd. If the log says it cannot read the Messages DB,
grant access to the exact interpreter path the log prints, then restart.

### If replies arrive as blue bubbles (they look like your own messages)

This happens when your Mac and phone share one Apple ID. iMessage decides the bubble on the
**receiving** device: if your phone lists the alias the Mac sends *from* under **Settings →
Messages → Send & Receive → "You can be reached by iMessage at"**, the phone recognises that
alias as itself and renders the replies as self-sent.

**Fix it on the phone: leave the phone number checked and uncheck the email addresses.** The
Mac then sends from an email alias your phone does not claim, and replies arrive as a normal
grey incoming thread.

Two consequences, both required for it to keep working:

1. Your phone no longer receives at those email aliases, so replies must go to the **phone
   number** — which the default already does. Only set `IMESSAGE_TO` if you need to override it.
2. The Mac must keep sending from an email alias (**Messages → Settings → iMessage → "Start
   new conversations from"**). If it ever switches to the phone number, bubbles go blue again.

You cannot diagnose this from the Mac: its `chat.db` records `is_from_me=1` either way,
because it is the sender. Only the receiving phone can tell you.

## Identity & names (optional)

These env vars (in `agent/.env.local`) make prompts/responses generic — all optional:

- `ASSISTANT_NAME` (default `Kronik`), `WAKE_WORD` (default `kronik`)
- `VACUUM_NAME` (default `the vacuum`), `CAR_NAME` (default `the car`), `PET_NAME` (default `the cat`)

## Disabling an integration

Set its flag to `false` (or delete the line) in `agent/.env.local`, e.g. `WIZ_ENABLED=false`,
and restart. Its secrets stay saved, so re-enabling is just flipping the flag back.

## Robinhood (advanced, not agent-exposed)

The repo includes a standalone Robinhood CLI/MCP (`agent/robinhood_agent.py`,
`agent/robinhood_mcp.py`, `setup_robinhood.sh`). It is **intentionally not wired into the voice
or chat agent** (voice-driven trades are risky to ship by default). Use it standalone if you want.
