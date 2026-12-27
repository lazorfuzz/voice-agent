# Integrations & onboarding

Open **Settings → Integrations** on the signed-in HTTPS site or on the computer
running Kronik at [localhost](http://localhost:8000). The open LAN site cannot manage
household connections. Docker has a [local setup page](docker/README.md#integrations).

**Enabled** means the service is configured. It does not guarantee a device is currently
online. Changes apply to the next chat request, automation run and voice call. Settings
are shared by the household, except direct camera links. Keep the host’s `agent/.env.local`
private. Setup saves credentials there with owner-only permissions. Browser sign-ins
return to the same tab and expire after ten minutes. Finish setup by choosing a device.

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

| Connection | What to do in Kronik | What you need |
|---|---|---|
| WiZ lights | Choose **Find nearby lights**, name the bulbs, then save. You can also enter a MAC address manually. | The WiZ app’s local communication setting and a shared network |
| Google & Android TV | Find a TV or enter its local IP, then enter the six characters on its screen. Use **Check app search** for additional controls. | Android TV Remote and Google Cast. In-app search also uses ADB on the host and debugging approval on the TV. |
| Google Nest | Register the displayed redirect URL, enter your project ID and web OAuth details, approve access and pick a thermostat. | [Google Device Access](https://developers.google.com/nest/device-access/get-started) and a web OAuth client with Smart Device Management enabled |
| Tesla | Open the public HTTPS site. Register its redirect URL, authorize the Fleet app, choose a car, then open the virtual key link on your phone. | A North American [Tesla developer app](https://developer.tesla.com/) and the public key route in the native Caddy setup |
| PetLibro | Sign in and choose the feeder. Setup does not dispense food. | A US PetLibro account. Kronik saves the provider’s password hash and token for renewal. |
| iRobot Roomba | Enter your iRobot login and the robot’s IP, select the robot and let Kronik check local access. | Close other controllers during setup. Only the robot’s local credentials are retained. |
| DoorDash | Confirm ordering permissions. Verify the saved address, or choose **Sign in on host** and finish in the host browser. | An approved [DoorDash CLI](https://developer.doordash.com/en-US/docs/cli/tutorials/get_started/) installation and a default address. Setup places no orders. |
| OpenCode | Approve local command access. Kronik adds missing agent and provider settings and preserves existing ones. | The [OpenCode executable](https://github.com/anomalyco/opencode/releases) on the host and a working model provider |

On a Mac, you can use Finder’s **Go → Go to Folder** to place the extracted executables
at `~/.opencode/bin/opencode` and `~/.local/bin/dd-cli`. Reopen Integrations to check again.
Use only trusted provider downloads.

## iMessage (macOS only, optional)

Sign in to Messages, then choose **iMessage** in Integrations. Enter trusted senders
separated by commas, using full international numbers such as `+15551234567` or Apple ID
email addresses. **Everyone listed can use all enabled tools.** The first entry receives
replies and alerts for the entire list. Saving replaces the list and starts with new messages.

**Grant two macOS permissions**, or the bridge starts and does nothing:

- **Full Disk Access** for `.venv/bin/python` — it reads `~/Library/Messages/chat.db`.
- **Automation → Messages** for the same binary — it sends via AppleScript.

Both are attributed by *process lineage*: a binary granted access when run from Terminal may
still be denied when started by launchd. If the log says it cannot read the Messages DB,
grant access to the exact interpreter path the log prints, then retry in Integrations.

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

Choose the integration, tap **Disconnect**, then confirm. This disables the tool for
the household and clears the connection settings managed by the web app. Review any
routines that use it. Host applications, OS keychain sessions and device pairings remain
in place. To revoke access at the provider, remove the connection in its account settings.

## Robinhood (advanced, not agent-exposed)

The repo includes a standalone Robinhood CLI/MCP (`agent/robinhood_agent.py`,
`agent/robinhood_mcp.py`, `setup_robinhood.sh`). It is **intentionally not wired into the voice
or chat agent** (voice-driven trades are risky to ship by default). Use it standalone if you want.
