# Local Voice Agent

A real-time, self-hosted voice assistant. You talk to it in a browser. It hears you, it
thinks, and it replies in about one second. Every model runs on your own hardware — no audio
leaves the machine unless you turn on remote access.

Runs two ways: **natively on Apple Silicon** (a one-line setup script) and **on Linux via
Docker** (CPU on any box, or ~1s latency on an NVIDIA GPU). The only platform-specific piece
is speech-to-text — everything else is identical.

- **Latency about 1 second.** Speech end to first audio is about one second. All stages stream.
- **Barge-in.** Talk over the assistant. It stops and it listens.
- **Personas.** Use a built-in persona, or make your own in the web UI (name, personality, voice).
- **Device tools, all opt-in.** Control WiZ lights, a Nest thermostat, a Tesla, Ring cameras, a Google TV, a robot vacuum, and a pet feeder.
- **Coding and research agents.** Start and monitor [opencode](https://opencode.ai) sessions by voice.
- **Ambient mode.** The assistant listens always. Only enrolled voices can talk to it.
- **Remote access (optional).** Get a password-gated public URL through ngrok and a TURN relay.
- **Text chat.** Type to the same brain and tools.

## Architecture

```
 Browser (web UI, LiveKit JS)
    │ HTTPS: page / token / signaling
    ├── This host : http://127.0.0.1:8000   (macOS)  ·  http://localhost:8080 (Docker)
    ├── LAN       : https://<LAN-IP>:8443    (Caddy, self-signed)
    └── Anywhere  : https://your.ngrok.app   (optional; password-gated)
                      │
     Caddy ── / → frontend   ── /token → token server (:8790)   ── /rtc → LiveKit
                      │
     LiveKit server (native binary or container)  ←→  coturn TURN (optional, remote voice)
                      │
     Python agent worker (LiveKit Agents)
       ├─ VAD  : silero + DTLN denoiser
       ├─ STT  : Apple Silicon → Parakeet-TDT 0.6B (MLX), hotword biasing [whisper/qwen3-asr selectable]
       │         Linux → faster-whisper (CTranslate2), CPU or NVIDIA CUDA
       ├─ LLM  : any OpenAI-compatible endpoint (tool calling required)
       ├─ TTS  : pocket-tts (~20ms to first audio; stock voices or clone from a wav)
       └─ Tools: per-integration, only what you onboard
```

The diagram shows the native macOS topology. The Docker stack is equivalent, with Caddy and
the services running as containers behind `http://localhost:8080` (see the Linux quickstart).

## Quickstart

Two supported platforms. **macOS (Apple Silicon)** runs natively; **Linux** runs in Docker,
on CPU or an NVIDIA GPU. Both open the same web UI and share the same configuration.

### macOS (Apple Silicon)

**You need:** an Apple Silicon Mac, macOS 15 or later, [Homebrew](https://brew.sh), and
about 10 GB of disk (the speech models and the local LLM).

```bash
git clone <this-repo> voice-agent && cd voice-agent
bash setup.sh     # installs everything; offers a local LLM (one Y/n question)
bash run_all.sh   # starts the stack
```

Open **http://127.0.0.1:8000**. Select a microphone. Tap **Connect**. Talk.

`setup.sh` installs the system dependencies (LiveKit, Caddy, Node, uv). It creates the
Python environment, builds the web UI, writes config from templates, and prefetches the
speech models. If you agree, it also installs [Ollama](https://ollama.com) with
`qwen3.5:9b-mlx`, so you do not configure an LLM yourself. It never overwrites existing config.

`run_all.sh` is idempotent. Run it again at any time. It starts only the parts that are
down, and self-heals when your DHCP address changes.

To reach the assistant from another LAN device, open `https://<LAN-IP>:8443`. Trust the
certificate at `/ca.crt` first. `run_all.sh` prints the address.

If a component fails, run the health check:

```bash
bash scripts/doctor.sh    # checks each component and prints a fix hint
```

### Linux (Docker — CPU or NVIDIA CUDA)

The native `setup.sh` path is Apple-only because its STT runs on MLX. On Linux, a Docker
stack swaps that one piece — speech-to-text — for
[faster-whisper](https://github.com/SYSTRAN/faster-whisper) (CTranslate2) and runs everything
else unchanged. **You need:** Docker + the Compose plugin, and an OpenAI-compatible LLM
endpoint (the LLM is not bundled — see *Bring your own LLM* below).

**CPU — runs on any Linux box:**

```bash
git clone <this-repo> voice-agent && cd voice-agent
cp docker/.env.example .env      # then set OPENAI_BASE_URL to your LLM
docker compose up --build        # open http://localhost:8080
```

**NVIDIA GPU (CUDA — ~1s latency):** needs an NVIDIA GPU and the
[nvidia-container-toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html).

```bash
docker compose -f docker-compose.yml -f docker-compose.cuda.yml up --build
```

Open **http://localhost:8080**, pick a mic, tap Connect, talk. (Mic access works on
`localhost`; for LAN/remote the browser requires HTTPS — see the Docker guide.) The CPU image
defaults to the `base.en` STT model; the CUDA image defaults to `large-v3` at float16. Full
guide (HTTPS/LAN, model overrides, integrations, troubleshooting):
**[docker/README.md](docker/README.md)**.

> Docker on a **Mac** can't accelerate the models (no Metal passthrough into containers) — on
> a Mac, use the native `setup.sh` path above.

### Bring your own LLM

The agent works with any OpenAI-compatible endpoint that supports tool calling — Ollama,
[vLLM](https://github.com/vllm-project/vllm), LM Studio, `mlx_lm server`, or a remote API.
Point config at it: `agent/.env.local` for the native path, or `.env` for Docker.

```
OPENAI_BASE_URL=http://127.0.0.1:11434/v1   # your endpoint (Docker: use host.docker.internal)
OPENAI_API_KEY=anything-nonempty
LLM_MODEL=your-model-id                      # a tool-calling model your endpoint serves
```

<details>
<summary><b>Serving a raw MLX model (macOS)</b></summary>

On Apple Silicon you can serve a raw MLX model — for example your own finetune — with no
extra software; the venv already includes `mlx_lm`:

```bash
bash scripts/serve_mlx.sh mlx-community/Qwen3-8B-4bit   # or a local model path
```

The reference deployment uses [Qwen4 35B-A3B, 4-bit MLX text](https://huggingface.co/mlx-community/Qwen4-35B-A3B-4bit-text)
for chat and local summaries. It uses a single
MLX service so these workloads share the same weights. The tested runtime is MLX
0.32.5 with mlx-lm [revision 7b35ab5](https://github.com/ml-explore/mlx-lm/commit/7b35ab57159442082a64f0a8282ea61b4940cd17).

For this runtime, apply `scripts/mlx-lm-release.patch` to the pinned mlx-lm
source tree before installing it in a separate Python environment. The patch
releases the previous model before a new load. Run the following in that
environment on the 64 GB reference Mac with the weights already downloaded.

```bash
python scripts/serve_shared.py --model "$HOME/models/qwen4-35b-a3b-4bit" \
  --host 127.0.0.1 --port 8081 --max-tokens 32768 --prompt-cache-size 4 \
  --prompt-cache-bytes 3221225472 --prefill-step-size 1024 \
  --prompt-concurrency 1 --decode-concurrency 4
```

The launcher maps legacy 0GM requests to Qwen4 and exits on generation
thread failure so the service supervisor can restart it. Keep this listener
on loopback. The reference deployment uses an authenticated proxy on port 8080.

Set `LLM_MODEL` to the served model path.
To check the configured local chat model on port 8081 without dispatching any
actions, run `.venv/bin/python dev/chat_regression.py chat /tmp/chat-check.jsonl`
with a fresh output path. The fixtures assume the reference home's integrations.

To override the model for voice and the session router and chat checks, set
`VOICE_LLM_MODEL`, `VOICE_LLM_URL` and `VOICE_LLM_KEY`. If you expose
the server past localhost, put a bearer-auth proxy in front of it.

### Background jobs

`run_agent`, session follow-ups and scheduled research briefs share one OpenCode
worker. Each new turn reads `agent/.env.local`. The reference deployment uses
the following settings with a private, owner-readable key file outside the repo.

```dotenv
OPENCODE_MODEL=openai/gpt-6.3-astra
OPENCODE_VARIANT=medium
OPENCODE_OPENAI_KEY_FILE=~/.secrets/openai-key
```

OpenCode reads the [key file](https://opencode.ai/docs/config/#files) at launch.
This sends the task, relevant session context and tool results to OpenAI.
Resuming an old session can include its earlier local history. The chat proxy
keeps its existing credentials. For local jobs, register the served model in
OpenCode and use its provider/model ID, clearing both optional settings above.
An absolute path under the provider `mlx-local` starts with `mlx-local//`.

### Cameras

Open **Cameras** from the top bar or Settings. Choose **Connect Ring** to sign in
and discover the cameras and doorbells on your household account. Choose **Add
camera link** for a direct browser video or MJPEG feed. Select a name to watch
and tap the name above the picture to switch. See [camera setup](ONBOARDING.md#cameras)
for supported formats, sharing and privacy.

#### Ring camera descriptions

Set `RING_OPENAI_KEY_FILE` in `agent/.env.local` to a private OpenAI key file.
To reuse the job key, put `RING_OPENAI_KEY_FILE="${OPENCODE_OPENAI_KEY_FILE}"`
after the job settings. Leave it empty to disable image analysis.

A camera check sends one JPEG to GPT-6.3 Astra with low reasoning and
`store=false`. During an active voice call, motion and doorbell alerts also
send a still for a short description. Kronik keeps these snapshots in memory.
The web video viewer and event history work independently of image analysis.

### Overnight planning

The nightly planner defaults to `LLM_MODEL`. The reference deployment uses
the OpenAI Responses API with the following settings in `agent/.env.local`.

```dotenv
DREAM_OPENAI_MODEL=gpt-6.3-astra
DREAM_REASONING_EFFORT=medium
DREAM_OPENAI_KEY_FILE="${OPENCODE_OPENAI_KEY_FILE}"
```

This sends OpenAI up to 120 entries from yesterday's voice log (up to 200
characters each), the available device tool names and existing automation
names, kinds and schedules. The request sets `store` to `false`. The planner
reads the key file at runtime and skips planning if the request fails.
</details>

## Activity

The bell in the web app opens the latest 200 updates, including overnight
reviews, scheduled device runs, reminders and research briefs. Opening a result
marks it read in the current browser. **Mark all read** applies to the selected
filter. The app checks for updates once a minute while visible and every 15
seconds while the panel is open.

The scheduler and job workers append to `agent/announce_queue.json` under a
file lock. This keeps pending results from earlier installations. Voice
sessions no longer consume that file or announce scheduled briefs. Reminders
still use iMessage. The web UI reads `/commands/activity` through the same
authenticated public route as the frequent commands list.

## Configuration

Settings live in **`agent/.env.local`** for the native macOS path (copy it from
[`agent/.env.local.example`](agent/.env.local.example)), or in **`.env`** for the Docker path
(copy it from [`docker/.env.example`](docker/.env.example)). Both document every key. Main keys:

| Key | Purpose |
|---|---|
| `OPENAI_BASE_URL` / `LLM_MODEL` | your LLM endpoint and model |
| `STT_ENGINE` | macOS: `parakeet` (default) / `whisper` / `qwen3-asr`; Linux: `faster-whisper` |
| `FASTER_WHISPER_MODEL` / `_DEVICE` / `_COMPUTE` | Linux STT model + CPU/CUDA selection |
| `POCKET_VOICE` | a TTS voice name, or a path to a wav to clone |
| `ASSISTANT_NAME` / `WAKE_WORD` | rename the assistant |
| `<NAME>_ENABLED` | one flag per integration; all off by default |

Manage personas from the web UI. Tap the persona dropdown, then *New persona*.

## Integrations

Connect cameras in the web app. For other integrations, use the guided CLI.
Each command stores its secrets in `agent/.env.local` and sets its own `_ENABLED` flag.

```bash
.venv/bin/python agent/onboard.py <opencode|wiz|nest|tesla|tv|petlibro|roomba>
```

On macOS you can also text the assistant from your phone — set `IMESSAGE_ALLOW` in `agent/.env.local`. It carries the same tools as voice, so the allowlist is the
security boundary; see [ONBOARDING.md](ONBOARDING.md#imessage-macos-only-optional) for the two
macOS permissions it needs and the Send & Receive setting that keeps replies from appearing as
your own messages.

See **[ONBOARDING.md](ONBOARDING.md)** for the needs of each integration (accounts, LAN
discovery, OAuth flows) and how to disable one. On Docker, add the same vars to `.env`. Restart
the agent worker afterward:

```bash
pkill -f "agent.py dev"; bash run_all.sh    # native
docker compose restart agent                # Docker
```

## Remote access (optional)

The default setup serves the host machine and its LAN. To allow access from anywhere (this
section describes the native path; for Docker, front the `web` service with TLS as covered in
[docker/README.md](docker/README.md)):

1. **ngrok.** Run `brew install ngrok`. Add your authtoken. Set `NGROK_DOMAIN` in
   `agent/.env.local` (blank gives a random URL). `run_all.sh` starts the tunnel.
2. **Password gate.** Basic auth protects the public page. Set `WEB_AUTH_SECRET` and
   `WEB_AUTH_PWHASH` (see the `Caddyfile.example` comments).
3. **TURN relay.** WebRTC media from cellular networks needs a public relay. Port-forward
   coturn (UDP/TCP 3478 and UDP 49160-49180). For more reliability behind home NAT, run
   coturn on a cheap public-IP VPS and set the `TURN_*` values
   (see `coturn/turnserver.conf.example`).

## Manage the stack

Native (macOS):

```bash
tail -f agent.log                    # the agent worker (includes latency lines)
tail -f latency.log                  # per-turn pipeline timings
pkill -f "agent.py dev"; bash run_all.sh    # restart the agent only
pkill -f livekit-server              # stop the media server
```

Docker (Linux):

```bash
docker compose logs -f agent         # the agent worker
docker compose restart agent         # restart the agent only
docker compose down                  # stop the whole stack
```

## Advanced and experimental

- **SoulX-Duplug turn detector** (`TURN_DETECTOR=soulx`). A trained full-duplex end-of-turn
  model. It cuts response latency against plain VAD endpointing and removes mid-sentence
  clipping. It needs a server on `:8765`. If a `~/soulx-poc` checkout exists, `run_all.sh`
  starts the server. If not, leave `TURN_DETECTOR` blank.
- **Latency tuning notes.** `docs/` and the comments in `agent/agent.py` describe the
  measured pipeline (EOU wait, GPU keep-warm pings, streaming TTS).

## Troubleshooting

On the native path, run `bash scripts/doctor.sh` first — it checks every component and prints a
fix for each. On Docker, check `docker compose logs -f agent`. Common cases:

| Symptom | Fix |
|---|---|
| "no LLM" warning | native: `bash setup.sh` (installs Ollama); Docker: set `OPENAI_BASE_URL` in `.env` (use `host.docker.internal`, not `127.0.0.1`) |
| chat says "connection refused" (Docker) | the host LLM only listens on loopback — for ollama set `OLLAMA_HOST=0.0.0.0` (see docker/README.md) |
| microphone connects, no replies | check the agent log — usually the LLM endpoint or model id |
| LAN page does not load | native: trust the cert at `https://<LAN-IP>:8443/ca.crt`; Docker: mic needs HTTPS off `localhost` (see docker/README.md) |
| remote voice connects but stays silent | TURN is not reachable — see Remote access |
| no audio / ICE fails (Docker) | keep the `50000-50019/udp` media range published and open in the firewall |
| first reply is slow after boot | models warm on the first call; the native `setup.sh` prefetch avoids most delay |
| assistant echoes itself | use headphones, or rely on the built-in echo gate (on by default) |

## License

MIT — see [LICENSE](LICENSE).
