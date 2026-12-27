#!/bin/bash
# Start the full local voice-agent stack (LAN/iPhone-accessible over HTTPS). Idempotent.
set -e
export PATH="/opt/homebrew/bin:$PATH"
P="$(cd "$(dirname "$0")" && pwd)"; PY="$P/.venv/bin/python"; D="$P/scripts/daemon.py"

# Remote-access config kept OUT of this committed script — set in agent/.env.local (or env vars).
#   NGROK_DOMAIN = your reserved ngrok domain (blank -> ngrok assigns a random URL)
#   TURN_VPS     = your public TURN relay host (shown in the status line)
_ev() { grep -E "^$1=" "$P/agent/.env.local" 2>/dev/null | head -1 | cut -d= -f2-; }
# Liveness check that ignores processes which merely MENTION the service name.
# A plain `pgrep -f "foo.py"` also matches any shell, editor, `tail` or `grep` whose
# arguments contain that string; the watchdog then believes the service is up and silently
# skips the restart (the iMessage bridge stayed down ~11 min this way, because a polling
# shell had the filename in its command line). NOTE: the usual `[f]oo.py` bracket idiom does
# NOT help here — it only stops the searching command from matching ITSELF, and still
# matches any other process carrying the name (verified). So filter by what the process IS:
# every service here is a python/caddy/ngrok/livekit binary, never a shell or text utility.
# Residual limit: a non-shell process genuinely carrying the name would still count as up.
_running() {
  local pid
  for pid in $(pgrep -f "$1" 2>/dev/null); do
    case "$(ps -o comm= -p "$pid" 2>/dev/null)" in
      *sh|*bash|*zsh|*grep|*ugrep|*tail|*head|*sed|*awk|*pgrep|*less|*vim|*nano|*cat) ;;
      *) return 0 ;;
    esac
  done
  return 1
}
NGROK_DOMAIN="${NGROK_DOMAIN:-$(_ev NGROK_DOMAIN)}"
TURN_VPS="${TURN_VPS:-$(_ev TURN_VPS)}"
# Optional pin for LiveKit's advertised media IP. Unset (default) => node_ip tracks the LAN IP
# below. Set it (e.g. to a VPS public IP in the remote-via-tunnel profile) to keep node_ip
# fixed so the LAN-IP heal never overwrites it — a mismatch between the advertised IP and the
# actual RTC socket breaks all media.
LIVEKIT_NODE_IP="${LIVEKIT_NODE_IP:-$(_ev LIVEKIT_NODE_IP)}"

# Auto-detect the Mac's LAN IP (DHCP changes it). Only LiveKit's node_ip (WebRTC media
# candidates) and the TURN LAN host truly need it — Caddy binds the LAN IP on :8443,
# and the frontend derives the LiveKit URL from the browser's own host. On a CHANGE we
# rewrite those configs and force-restart the affected services so LAN voice self-heals.
LAN_IP=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo 127.0.0.1)
LAST_IP=$(cat "$P/.lan_ip" 2>/dev/null || echo "")
if [ "$LAN_IP" != "$LAST_IP" ]; then
  echo "[ip] LAN IP ${LAST_IP:-unknown} -> $LAN_IP; updating configs + restarting media services"
  [ -f "$P/livekit/livekit.yaml" ] && sed -i '' "s/node_ip: .*/node_ip: ${LIVEKIT_NODE_IP:-$LAN_IP}/" "$P/livekit/livekit.yaml"
  # Caddy site address (its cert SAN must include the current IP — browsers send no SNI
  # for a bare IP, so it must be named, not a :8443 wildcard).
  [ -f "$P/Caddyfile" ] && sed -i '' -E \
    -e "s/^[0-9.]+:8443 \{/$LAN_IP:8443 {/" \
    -e "s/^([[:space:]]+bind )[0-9.]+$/\1$LAN_IP/" "$P/Caddyfile"
  for f in "$P/.env.local" "$P/agent/.env.local"; do
    [ -f "$f" ] && sed -i '' \
      -e "s#LIVEKIT_PUBLIC_URL=.*#LIVEKIT_PUBLIC_URL=wss://$LAN_IP:8443#" \
      -e "s/TURN_LAN_HOST=.*/TURN_LAN_HOST=$LAN_IP/" "$f"
  done
  container rm -f livekit >/dev/null 2>&1 || true   # recreate with the new node_ip below
  # Reload env via SIGHUP (token_server re-execs IN PLACE, same PID) rather than pkill+respawn:
  # a respawn from the launchd watchdog loses macOS Local Network permission (TCC attributes it
  # to the process lineage), after which LAN unicast is silently denied (EHOSTUNREACH) and every
  # local-device tool in chat breaks (WiZ/Roomba/TV). Older builds without the handler just die
  # on HUP and step 4 respawns them (previous behavior).
  pkill -HUP -f "token_server.py" 2>/dev/null || true
  sleep 1
  pkill -f "caddy run" 2>/dev/null || true          # reload the site cert for the new IP
  sleep 2                                            # let caddy fully exit before step 5 restarts it
  echo "$LAN_IP" > "$P/.lan_ip"
fi

# LiveKit binds EVERY address in bind_addresses (and advertises every rtc.ips.includes) or
# it refuses to start — so a tunnel/VPN IP that isn't up yet after a reboot (e.g. WireGuard
# for remote access) would wedge the WHOLE media server, even for localhost. Generate a
# runtime config that keeps only currently-present addresses (loopback always kept) and
# start LiveKit from THAT. If the effective set changes between runs (the tunnel came back),
# restart LiveKit so remote self-heals — same idea as the LAN-IP heal above.
LK_SRC="$P/livekit/livekit.yaml"; LK_RUN="$P/livekit/.livekit.runtime.yaml"; LK_CHANGED=0
if [ -f "$LK_SRC" ]; then
  "$PY" "$P/scripts/livekit_runtime_config.py" "$LK_SRC" "$LK_RUN.new" 2>/dev/null || cp "$LK_SRC" "$LK_RUN.new"
  cmp -s "$LK_RUN.new" "$LK_RUN" 2>/dev/null || LK_CHANGED=1
  mv "$LK_RUN.new" "$LK_RUN"
else
  LK_RUN="$LK_SRC"   # no local config (shouldn't happen after setup.sh) — fall back
fi

echo "[1/7] LiveKit server..."
if [ "$LK_CHANGED" = "1" ] && _running "livekit-server"; then
  echo "  bind addresses changed (interface up/down) — restarting LiveKit to apply"
  pkill -f "livekit-server" 2>/dev/null; container rm -f livekit >/dev/null 2>&1 || true; sleep 2
fi
if curl -s --max-time 2 -o /dev/null http://127.0.0.1:7880; then
  echo "  already up"
elif command -v livekit-server >/dev/null 2>&1; then
  # native binary (brew install livekit) — the simple path, no container runtime needed
  "$PY" "$D" "$P/livekit.log" "$(command -v livekit-server)" --config "$LK_RUN"
  sleep 2
  # Verify it actually bound — a bad config or an in-use port exits it silently (daemon.py
  # does not supervise). Surface it instead of limping on with a dead media server.
  curl -s --max-time 2 -o /dev/null http://127.0.0.1:7880 \
    || echo "  ERROR: LiveKit did not come up — see livekit.log (tail -5 livekit.log)" >&2
elif command -v container >/dev/null 2>&1; then
  container system start --enable-kernel-install >/dev/null 2>&1 || true
  if ! container ls 2>/dev/null | grep -q '\blivekit\b'; then
    container rm -f livekit >/dev/null 2>&1 || true
    container run -d --name livekit \
      --mount type=bind,source="$P/livekit",target=/config \
      -p 7880:7880 -p 7881:7881 -p 7882:7882/udp \
      livekit/livekit-server:latest --config "/config/$(basename "$LK_RUN")" >/dev/null
    sleep 4
  fi
else
  echo "  ERROR: LiveKit not running and no way to start it. Fix: brew install livekit" >&2
  exit 1
fi

echo "[2/7] coturn TURN server (remote WebRTC relay — optional)..."
if [ -n "$(_ev TURN_USERNAME)" ] && command -v container >/dev/null 2>&1; then
  # With native LiveKit the container runtime may still be stopped after reboot.
  # A failed relay must never prevent chat, the web proxy or ngrok from starting.
  container ls >/dev/null 2>&1 || container system start >/dev/null 2>&1 || true
  if ! container ls 2>/dev/null | grep -q '^coturn[[:space:]]'; then
    if container start coturn >/dev/null 2>&1 || container run -d --name coturn --mount type=bind,source="$P/coturn",target=/conf \
      -p 3478:3478/udp -p 3478:3478/tcp -p 49160-49180:49160-49180/udp \
      coturn/coturn:latest -c /conf/turnserver.conf >/dev/null; then
      sleep 3
    else
      echo "  WARNING: optional coturn unavailable; continuing startup" >&2
    fi
  fi
else
  echo "  skipped (only needed for voice from outside your LAN; see README - Remote access)"
fi

echo "[3/7] local LLM service..."
if [ -f "$HOME/.claude/skills/local_agents/scripts/ensure_up.sh" ]; then
  bash "$HOME/.claude/skills/local_agents/scripts/ensure_up.sh" || true
else
  LLM_URL=$(_ev OPENAI_BASE_URL); LLM_URL="${LLM_URL:-http://127.0.0.1:11434/v1}"
  # Ollama endpoints are managed here (started if down); anything else is bring-your-own
  # (mlx_lm.server, LM Studio, a remote API, ...) and only health-checked.
  case "$LLM_URL" in *11434*)
    if command -v ollama >/dev/null 2>&1 && ! curl -s -o /dev/null --max-time 2 "${LLM_URL%/}/models"; then
      "$PY" "$D" "$P/ollama.log" "$(command -v ollama)" serve
      sleep 2
    fi
  esac
  curl -s -o /dev/null --max-time 3 "${LLM_URL%/}/models" \
    && echo "  LLM endpoint reachable: $LLM_URL" \
    || echo "  WARNING: no LLM at $LLM_URL - run 'bash setup.sh' or set OPENAI_BASE_URL (see README)"
fi

# Idempotent: only (re)start a service if it isn't already running. This makes the
# whole script safe to run repeatedly as a launchd watchdog without disrupting live calls.
echo "[4/7] token server + agent worker + frontend..."
# SoulX-Duplug turn-taking server (used when TURN_DETECTOR=soulx in agent/.env.local).
# Trained full-duplex end-of-turn model; the agent's soulx_turn.py adapter connects to :8765.
SOULX="$HOME/soulx-poc"
[ -d "$SOULX" ] && { _running "uvicorn server:app" || ( cd "$SOULX" && "$PY" "$D" "$SOULX/server.log" "$SOULX/.venv/bin/uvicorn" server:app --host 127.0.0.1 --port 8765 ); }
_running "token_server.py" || ( cd "$P/agent"    && "$PY" "$D" "$P/token_server.log"    "$PY" "$P/agent/token_server.py" )
# Reload token_server when the agent source changes. The guards here only start a service
# that is ABSENT — they never restart one because the code changed, and python imports a
# module once at startup. token_server was found serving a chat_backend 16 days old, so a
# whole batch of chat fixes sat on disk without ever running. Compare the newest agent/*.py
# mtime against a stamp; on change, SIGHUP — token_server re-execs IN PLACE (same PID), which
# reloads the code AND preserves the Local Network TCC grant a fresh spawn would lose.
# First run only records the stamp, so this never fires a reload it cannot justify.
_CODE_STAMP="$P/.agent_code_mtime"
_NEWEST_PY="$(ls -t "$P"/agent/*.py 2>/dev/null | head -1)"
if [ -n "$_NEWEST_PY" ]; then
  _NEWEST_TS="$(stat -f %m "$_NEWEST_PY" 2>/dev/null || echo 0)"
  _PREV_TS="$(cat "$_CODE_STAMP" 2>/dev/null || echo 0)"
  if [ "$_NEWEST_TS" != "$_PREV_TS" ]; then
    _TS_PID="$(pgrep -f "[t]oken_server.py" | head -1)"
    if [ -n "$_TS_PID" ] && [ "$_PREV_TS" != "0" ]; then
      echo "  agent code changed ($(basename "$_NEWEST_PY")) -> token_server SIGHUP reload"
      kill -HUP "$_TS_PID" 2>/dev/null || true
    fi
    echo "$_NEWEST_TS" > "$_CODE_STAMP"
  fi
fi
# NOTE: the voice worker (agent.py dev) imports the same modules and goes stale the same way,
# but it has no SIGHUP re-exec handler and restarting it would drop a live call — so it is
# left alone deliberately. Restart it by hand after changing agent code if voice is affected.
# Automations runner: fires scheduled routines/briefs (30s tick) and spawns the nightly
# dream job after midnight. Results appear in Activity in the web app.
# Cerebras rate-limit proxy: absorbs 429s with backoff so opencode never sees them.
# opencode misreads the Cerebras 429 wording ("too many tokens processed") as a CONTEXT
# OVERFLOW, marks it non-retryable, and kills the session with "Session too large to
# compact". Fronting the API turns a rate limit back into latency. opencode.json points
# the cerebras provider at 127.0.0.1:8792, so this must be up before agents run.
_running "cerebras_proxy.py" || ( cd "$P/agent" && "$PY" "$D" "$P/cerebras_proxy.log" "$PY" "$P/agent/cerebras_proxy.py" )
_running "automations.py run" || ( cd "$P/agent"  && "$PY" "$D" "$P/automations.log"     "$PY" "$P/agent/automations.py" run )
# Two-way iMessage bridge. Enabled simply by setting IMESSAGE_ALLOW in agent/.env.local —
# that list is the security boundary, so having one IS the opt-in. Needs Full Disk
# Access for the venv python to read the Messages DB; it exits with a clear log line if not.
[ -n "$(_ev IMESSAGE_ALLOW)" ] && { _running "imessage_bridge.py" || ( cd "$P/agent" && "$PY" "$D" "$P/imessage.log" "$PY" "$P/agent/imessage_bridge.py" ); }
# Worker health: a mere pgrep isn't enough — the worker process can stay ALIVE while its
# LiveKit connection is dead (e.g. LiveKit restarted underneath it), stuck retrying, so it
# accepts no calls. If the log shows a "failed to connect" newer than the last successful
# "registered worker", the link is wedged: kill it so the spawn below re-registers.
if _running "agent.py dev" && [ -f "$P/agent.log" ]; then
  last_reg=$(grep -n "registered worker" "$P/agent.log" | tail -1 | cut -d: -f1)
  last_fail=$(grep -n "failed to connect to livekit" "$P/agent.log" | tail -1 | cut -d: -f1)
  if [ -n "$last_fail" ] && { [ -z "$last_reg" ] || [ "$last_fail" -gt "$last_reg" ]; }; then
    echo "[4/7] worker alive but disconnected from LiveKit (retry loop) — restarting"
    pkill -f "agent.py dev"; sleep 2
  fi
fi
_running "agent.py dev" || ( cd "$P/agent"    && "$PY" "$D" "$P/agent.log"           "$PY" "$P/agent/agent.py" dev )
_running "ring_live.py" || ( cd "$P/agent"    && "$PY" "$D" "$P/ring_live.log"       "$PY" "$P/agent/ring_live.py" )
[ -d "$P/frontend/dist" ] || ( cd "$P/frontend" && npm install --silent && npm run build --silent )
_running "http.server 8000" || ( cd "$P/frontend/dist" && "$PY" "$D" "$P/frontend_server.log" "$PY" -m http.server 8000 )

echo "[5/7] Caddy reverse proxy (HTTPS :8443 for LAN devices)..."
if command -v caddy >/dev/null 2>&1 && [ -f "$P/Caddyfile" ]; then
  _running "caddy run" || "$PY" "$D" "$P/caddy.log" "$(command -v caddy)" run --config "$P/Caddyfile"
else
  echo "  skipped (needed for LAN/phone access; brew install caddy)"
fi

echo "[6/7] ngrok public tunnel (optional)..."
if command -v ngrok >/dev/null 2>&1 && [ -n "$NGROK_DOMAIN" ]; then
  NGROK_URL="--url https://$NGROK_DOMAIN"
  _running "ngrok http" || "$PY" "$D" "$P/ngrok.log" "$(command -v ngrok)" http 9000 $NGROK_URL --inspect=false --log stdout
  sleep 3
else
  echo "  skipped (set NGROK_DOMAIN in agent/.env.local for access from anywhere)"
fi

echo "[7/7] status:"
_running "caddy run" && curl -sk -o /dev/null -w "  LAN   https://$LAN_IP:8443/       -> HTTP %{http_code}\n" "https://$LAN_IP:8443/"
[ -n "$NGROK_DOMAIN" ] && curl -sL --max-time 10 -o /dev/null -w "  ngrok %{url_effective}  -> HTTP %{http_code}\n" -H "Accept: text/html" -H "ngrok-skip-browser-warning: true" "https://$NGROK_DOMAIN/"
_running "agent.py dev" && echo "  agent worker : registered" || echo "  agent worker : DOWN (tail agent.log)"
echo
echo "ready:"
echo "  This Mac : http://127.0.0.1:8000"
_running "caddy run" && echo "  LAN      : https://$LAN_IP:8443   (trust cert: https://$LAN_IP:8443/ca.crt)"
[ -n "$NGROK_DOMAIN" ] && echo "  Anywhere : https://$NGROK_DOMAIN   (trusted cert; password-gated; remote audio relays via VPS TURN ${TURN_VPS:-<unset>})"
true
