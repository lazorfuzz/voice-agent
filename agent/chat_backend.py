"""HTTP text-chat brain for Kronik — the same persona + tools as the voice agent, but
driven over plain HTTP/SSE instead of LiveKit's WebRTC data channel. This lets the UI's
text chat work from anywhere (through ngrok) with no TURN server / NAT traversal.

`run_chat(client_messages)` is a generator of SSE event dicts:
  {"type":"tool","name":...}   a tool is running
  {"type":"delta","text":...}  a chunk of the reply
  {"type":"done"}              turn finished
  {"type":"error","message":}  something failed
"""
import os
import re
import json
import time
import threading
import urllib.request

import asyncio

import agent_tools
import chat_validation
import commands_freq
import tv_tools
import nest_tools
import roomba_tools
import wiz_tools
import ring_tools
import tesla_tools
import petlibro_tools
import doordash_tools
import automations
import personas
import config

# The device cloud tools (ring/tesla/petlibro) are async and cache an aiohttp session bound to a
# single event loop, so run them on ONE persistent background loop — not asyncio.run() per call,
# which would strand the cached session on a closed loop and break the next request.
_aioloop = None
_aiolock = threading.Lock()


def _await(coro, timeout=90):
    global _aioloop
    with _aiolock:
        if _aioloop is None:
            _aioloop = asyncio.new_event_loop()
            threading.Thread(target=_aioloop.run_forever, daemon=True).start()
    return asyncio.run_coroutine_threadsafe(coro, _aioloop).result(timeout=timeout)

LLM_BASE = os.environ.get("OPENAI_BASE_URL", "http://127.0.0.1:8080/v1").rstrip("/")
LLM_KEY = os.environ.get("OPENAI_API_KEY", "")
LLM_MODEL = os.environ.get("LLM_MODEL", "mlx-community/Qwen3.6-35B-A3B-4bit")

MAX_TOOL_ITERS = 6


def _tool(name, desc, props, required):
    return {"type": "function", "function": {
        "name": name, "description": desc,
        "parameters": {"type": "object", "properties": props, "required": required}}}

# Plain param types only (no ["type","null"] lists — those crash the mlx qwen3_coder parser).
# The full catalog; _llm() sends only the tools whose integration is enabled (config-gated).
_ALL_TOOLS = [
    _tool("run_agent",
          "Do a coding/research/analysis task in the background, or figure out something you "
          "don't know. Runs async. Use this for follow-ups and refinements too — it works out "
          "by itself whether to continue earlier work or start fresh, so just describe the "
          "task. `name` is a short memorable name for a NEW topic; it is ignored when the "
          "task continues something already in progress.",
          {"task": {"type": "string", "description": "what to do, in plain language."},
           "name": {"type": "string", "description": "a short memorable name for the task."}},
          ["task", "name"]),
    _tool("list_sessions", "List recent saved agent sessions with status and how long ago each was active.",
          {}, []),
    _tool("get_session_status", "Get the latest state/result of a saved agent session by name.",
          {"name": {"type": "string"}}, ["name"]),
    _tool("delete_session", "Delete a saved agent session by name.",
          {"name": {"type": "string"}}, ["name"]),
    _tool("list_automations",
          "List the user's scheduled automations (daily routines and briefs) with times, "
          "paused state, and what each does.", {}, []),
    _tool("create_automation",
          "Schedule something to happen on its own. kind 'reminder' texts the user (text = "
          "what to say) — use it for any 'remind me' / 'text me' request. kind 'device' runs "
          "a device action (tool = control_lights / set_thermostat_temperature / "
          "set_thermostat_mode / control_roomba / feed_cat / tesla_climate / tesla_lock / "
          "doordash_order, args_json = its arguments as JSON). kind 'brief' researches `task` "
          "and posts the result in Activity in the web app. "
          "`cron` sets WHEN, always: 5 fields 'min hour day-of-month month day-of-week'. "
          "Every day at 09:30 = '30 9 * * *'. A specific date like November 1 at 09:00 = "
          "'0 9 1 11 *' (day THEN month) — a dated request needs the day and month fields, "
          "never '* *'. Weekdays at 08:00 = '0 8 * * 1-5'. Every 30 minutes = '*/30 * * * *'. "
          "Set once=true when it should happen one time only, such as a one-off reminder.",
          {"name": {"type": "string"}, "kind": {"type": "string"}, "cron": {"type": "string"},
           "once": {"type": "boolean"}, "tool": {"type": "string"},
           "args_json": {"type": "string"}, "task": {"type": "string"},
           "text": {"type": "string"}}, ["name", "kind", "cron"]),
    _tool("modify_automation",
          "Change an existing automation: pause/resume (enabled), reschedule (cron, 5 fields), "
          "change what it covers (task), does (args_json) or says (text), or rename. Pass ONLY "
          "what changes.",
          {"name": {"type": "string"}, "enabled": {"type": "boolean"}, "cron": {"type": "string"},
           "task": {"type": "string"}, "args_json": {"type": "string"},
           "text": {"type": "string"}, "new_name": {"type": "string"}}, ["name"]),
    _tool("delete_automation", "Delete/undo a scheduled automation by name.",
          {"name": {"type": "string"}}, ["name"]),
    _tool("control_tv",
          "Control the living-room TV. action is one of: volume_up, volume_down, set_volume, mute, "
          "unmute, play, pause, stop, status. level (0-100) only for set_volume.",
          {"action": {"type": "string"}, "level": {"type": "integer"}}, ["action"]),
    _tool("play_on_tv",
          "Play a show/movie/video on the TV. Pass the corrected title. service='youtube' for "
          "music/videos; a streaming app name to force that app; else empty.",
          {"title": {"type": "string"}, "service": {"type": "string"}}, ["title"]),
    _tool("thermostat_status",
          "Get the Nest thermostat state: room temp, humidity, target setpoint(s), mode, "
          "heating/cooling.", {}, []),
    _tool("set_thermostat_temperature",
          "Set the Nest thermostat target temperature in Fahrenheit. `target` is 'heat' or "
          "'cool' only when it's in auto mode, to say which setpoint to change.",
          {"temperature": {"type": "integer"}, "target": {"type": "string"}}, ["temperature"]),
    _tool("set_thermostat_mode",
          "Switch the Nest thermostat mode: 'heat', 'cool', 'auto', or 'off'.",
          {"mode": {"type": "string"}}, ["mode"]),
    _tool("roomba_status",
          "Get the Roomba vacuum's status: what it's doing (cleaning/charging/docked/paused), "
          "battery, bin full.", {}, []),
    _tool("control_roomba",
          "Control the Roomba vacuum. action: 'clean' (start), 'stop', 'pause', 'resume', "
          "'dock' (send home), or 'find'.",
          {"action": {"type": "string"}}, ["action"]),
    _tool("lights_status",
          "Check the smart lights (WiZ): on/off, brightness, color/scene. which = a light or group "
          "name ('bedside', 'living room') or empty for all.",
          {"which": {"type": "string"}}, []),
    _tool("control_lights",
          "Control the smart lights. action: on, off, brightness (needs brightness), color (needs "
          "color), identify, pulse_on, pulse_off. brightness 1-100. color = a color name, white tone "
          "(warm/neutral/cool/daylight), or scene (nightlight, cozy, fireplace, romance...). which = "
          "a light/group name ('bedside', 'living room') or empty for all.",
          {"action": {"type": "string"}, "brightness": {"type": "integer"},
           "color": {"type": "string"}, "which": {"type": "string"}}, ["action"]),
    _tool("check_camera",
          "Look at a Ring camera now: capture a fresh snapshot and describe what's visible. camera = "
          "a name ('bedroom') or empty for the default. Takes a few seconds to wake the camera.",
          {"camera": {"type": "string"}}, []),
    _tool("camera_recent_activity",
          "A Ring camera's recent motion/activity history. camera = name or empty; hours = only "
          "events within the last N hours.",
          {"camera": {"type": "string"}, "hours": {"type": "integer"}}, []),
    _tool("tesla_status",
          "Check the car: battery %, range, charging, locked, climate. Waking the "
          "car takes a few seconds.", {}, []),
    _tool("tesla_climate",
          "Start/stop the Tesla's climate pre-conditioning. on=true to start, false to stop. "
          "temperature = optional target cabin temp in Fahrenheit.",
          {"on": {"type": "boolean"}, "temperature": {"type": "integer"}}, ["on"]),
    _tool("tesla_lock", "Lock or unlock the Tesla. locked=true to lock, false to unlock.",
          {"locked": {"type": "boolean"}}, ["locked"]),
    _tool("tesla_charging",
          "Control Tesla charging. action: 'start', 'stop', or 'limit'. limit = charge limit percent "
          "(with action 'limit').",
          {"action": {"type": "string"}, "limit": {"type": "integer"}}, ["action"]),
    _tool("tesla_find", "Honk or flash the Tesla to locate it. mode: 'honk' or 'flash'.",
          {"mode": {"type": "string"}}, []),
    _tool("tesla_locate", "Where the Tesla is currently parked.", {}, []),
    _tool("feed_cat",
          "Dispense food from the automatic pet feeder. 'feed the cat' / 'feed the pet' = a "
          "normal feeding of 2 portions (leave portions empty). Only set portions if the user asks "
          "for a specific different amount.", {"portions": {"type": "integer"}}, []),
    _tool("cat_feeder_status",
          "Check the PetLibro cat feeder: online, HOPPER food store, how many times it's fed today, "
          "battery, desiccant. This feeder has NO bowl scale — it can't measure food in the bowl; "
          "today's feeding count is the proxy for that.", {}, []),
    _tool("doordash_find_items",
          "Prefer this for requested food or drink. Preserve the user's requested food in item_query; "
          "never substitute an example or different item. Leave store_query empty to infer plausible "
          "restaurant types and scan their menus. Supply it when the user names a store; named-store "
          "searches are strict and must never be replaced with a different merchant.",
          {"store_query": {"type": "string"}, "item_query": {"type": "string"},
           "intent": {"type": "string"}, "limit": {"type": "integer"}},
          ["item_query", "intent"]),
    _tool("doordash_search",
          "Find nearby restaurants by specialty, cuisine, or store name using the saved default "
          "address. Preserve distinctive food terms that identify a restaurant concept.",
          {"store_query": {"type": "string"}, "intent": {"type": "string"},
           "limit": {"type": "integer"}}, ["store_query", "intent"]),
    _tool("doordash_default_address",
          "Get the canonical saved DoorDash delivery address. Use whenever the user asks for their "
          "delivery/default address. Never guess an address or ask for it unless this reports none.",
          {"intent": {"type": "string"}}, ["intent"]),
    _tool("doordash_menu", "Find matching items inside one restaurant's menu.",
          {"store_id": {"type": "string"}, "query": {"type": "string"},
           "intent": {"type": "string"}}, ["store_id", "query", "intent"]),
    _tool("doordash_item_details",
          "Get a restaurant item's required and optional customization choices before cart add.",
          {"store_id": {"type": "string"}, "menu_id": {"type": "string"},
           "item_id": {"type": "string"}, "intent": {"type": "string"}},
          ["store_id", "menu_id", "item_id", "intent"]),
    _tool("doordash_cart",
          "Show one active cart by cart_uuid, or list active carts when cart_uuid is empty; store_id "
          "optionally filters the list.",
          {"intent": {"type": "string"}, "cart_uuid": {"type": "string"},
           "store_id": {"type": "string"}}, ["intent"]),
    _tool("doordash_add_to_cart",
          "Add one identified restaurant item, automatically reusing a same-store cart. When the "
          "user stated modifier preferences, call this directly with configuration_request containing "
          "their natural words; it infers quantities and distinct configurations, then resolves "
          "modifier IDs internally. Never construct modifier JSON or invent option IDs. Never "
          "narrate that you will check modifiers without making this tool call.",
          {"store_id": {"type": "string"}, "menu_id": {"type": "string"},
           "item_id": {"type": "string"}, "item_name": {"type": "string"},
           "quantity": {"type": "integer"}, "intent": {"type": "string"},
           "cart_uuid": {"type": "string"}, "fulfillment": {"type": "string"},
           "configuration_request": {"type": "string"}},
          ["store_id", "menu_id", "item_id", "item_name", "quantity", "intent"]),
    _tool("doordash_remove_from_cart", "Remove one cart line using its cart-line ID.",
          {"cart_uuid": {"type": "string"}, "cart_item_id": {"type": "string"},
           "intent": {"type": "string"}}, ["cart_uuid", "cart_item_id", "intent"]),
    _tool("doordash_delete_cart", "Delete an active cart after the user asks to replace/delete it.",
          {"cart_uuid": {"type": "string"}, "intent": {"type": "string"}},
          ["cart_uuid", "intent"]),
    _tool("doordash_preview_order",
          "Required after the cart is ready and before stating checkout facts. Get canonical pricing, "
          "address, suggested tip, ETA, and masked payment. Use only its exact values; never guess. "
          "State the money details, then ask only whether the address is correct.",
          {"cart_uuid": {"type": "string"}, "intent": {"type": "string"}},
          ["cart_uuid", "intent"]),
    _tool("doordash_submit_order",
          "Charge and place an order after one yes to the disclosed delivery-address question. "
          "Use the suggested tip from doordash_preview_order unless the user requested another "
          "amount. This polls internally. Report success only when order_successful=true and "
          "status=successful. Never retry the same cart. For payment trouble, use the returned "
          "checkout_url and never ask for card number, expiration, security code, or billing "
          "details. tip_cents is cents; 500 is $5. confirmed must be true.",
          {"cart_uuid": {"type": "string"}, "tip_cents": {"type": "integer"},
           "confirmed": {"type": "boolean"}, "intent": {"type": "string"}},
          ["cart_uuid", "tip_cents", "confirmed", "intent"]),
    _tool("doordash_order_status",
          "Check a prior order when the user later asks for an update. Top-level success is true only "
          "when the order itself is successful. Do not call immediately after submit because submit "
          "already polls internally.",
          {"order_uuid": {"type": "string"}, "intent": {"type": "string"}},
          ["order_uuid", "intent"]),
    _tool("doordash_checkout_url",
          "Get browser checkout for payment changes or when the user asks to finish there. This is "
          "the only supported payment-change path; never collect payment credentials in chat.",
          {"cart_uuid": {"type": "string"}, "intent": {"type": "string"}},
          ["cart_uuid", "intent"]),
    _tool("doordash_roulette_prepare",
          "For 'surprise me': randomly prepare a recent favorite under an all-in cap. Read its ONE "
          "address question without revealing the food, then wait. Default cap is 8000 cents.",
          {"intent": {"type": "string"}, "max_total_cents": {"type": "integer"}}, ["intent"]),
    _tool("doordash_roulette_submit",
          "Charge the prepared roulette order only after a clear yes to its one confirmation.",
          {"confirmed": {"type": "boolean"}, "intent": {"type": "string"}},
          ["confirmed", "intent"]),
    _tool("doordash_roulette_cancel", "Delete the prepared surprise cart when the user says no.",
          {"intent": {"type": "string"}}, ["intent"]),
]


def _fmt_age(seconds: float) -> str:
    s = int(max(0, seconds))
    if s < 60:
        return "just now"
    m = s // 60
    if m < 60:
        return f"{m}m ago"
    h, rm = divmod(m, 60)
    if h < 24:
        return f"{h}h {rm}m ago" if rm else f"{h}h ago"
    return f"{h // 24}d ago"


def _recent_turns(messages, turns: int = 6, per: int = 240, total: int = 1500) -> str:
    """A compact transcript for tool-side reasoning (currently: session routing).

    The task string the model writes is often self-contained, but not reliably — a terse
    "check for events too" carries none of the subject, and the router would then have
    nothing to match on and default to starting a fresh session. Bounded on purpose: this
    rides on a latency-sensitive call, and older turns add noise faster than signal.
    """
    out = []
    for m in reversed(messages or []):
        if m.get("role") not in ("user", "assistant"):
            continue
        text = (m.get("content") or "").strip()
        if not text:
            continue
        line = f"{m['role']}: {text[:per]}"
        if sum(len(x) for x in out) + len(line) > total:
            break
        out.append(line)
        if len(out) >= turns:
            break
    return "\n".join(reversed(out))


def _missing_required(tool: str, args: dict) -> list:
    """Required params of `tool` that `args` does not supply.

    Checked against the tool's own schema in _ALL_TOOLS rather than a hand-written list, so
    it stays correct as tools change. Without this a device automation is accepted with
    incomplete arguments and fails silently at fire time — observed: a "lights on at 7pm"
    automation stored as {"which": ""} with no `action`, which would have run at 19:00 and
    done nothing while reporting itself as scheduled.
    """
    for t in _ALL_TOOLS:
        fn = t["function"]
        if fn["name"] == tool:
            return [k for k in fn["parameters"].get("required", [])
                    if args.get(k) in (None, "")]
    return []


def run_tool(name: str, args: dict, origin: str = "", history: str = "") -> str:
    try:
        if name == "run_agent":
            return agent_tools.dispatch(args["name"], args["task"], origin, history)
        if name == "list_sessions":
            rows = agent_tools.list_recent()
            if not rows:
                return "No agent sessions yet."
            now = time.time()
            return "Recent sessions: " + "; ".join(
                f"{r['name']} — {r['status']}, last active {_fmt_age(now - (r.get('updated_at') or now))}"
                for r in rows)
        if name == "get_session_status":
            s = agent_tools.get_state(args["name"])
            if not s:
                return f"No session called {args['name']}."
            age = _fmt_age(time.time() - (s.get("updated_at") or time.time()))
            if s["status"] == "running":
                return f"{args['name']} is still working on it (last active {age})."
            out = (s.get("last_output") or "").strip()
            return f"{args['name']} is {s['status']}, last active {age}. Result: {out[-3000:]}"
        if name == "list_automations":
            items = automations.list_all()
            if not items:
                return "No automations set up."
            return "Automations: " + "; ".join(
                f"{a['name']} ({a['kind']}, {automations.describe_schedule(a)}"
                + ("" if a.get("enabled") else ", PAUSED")
                + (", set up overnight" if a.get("created_by") == "dream" else "")
                + (f", does: {a['spec'].get('task','')[:80]}" if a["kind"] == "brief"
                   else f", says: {a['spec'].get('text','')[:80]}" if a["kind"] == "reminder"
                   else f", does: {a['spec'].get('tool')} {a['spec'].get('args')}") + ")"
                for a in items)
        if name == "create_automation":
            kind = args.get("kind")
            if kind == "device":
                tool = args.get("tool")
                if tool not in automations._allowed_tools():
                    return f"(internal: tool '{tool}' not available for automations)"
                try:
                    targs = json.loads(args.get("args_json") or "{}")
                except Exception:
                    return "(internal: args_json is not valid JSON)"
                missing = _missing_required(tool, targs)
                if missing:
                    return (f"(internal: {tool} needs {', '.join(missing)} in args_json — "
                            f"got {json.dumps(targs)}. Nothing was scheduled; call again "
                            f"with the missing field.)")
                spec = {"tool": tool, "args": targs}
            elif kind == "brief":
                spec = {"task": (args.get("task") or "").strip()
                        + " Reply in 3-5 short spoken sentences."}
            elif kind == "reminder":
                text = (args.get("text") or args.get("task") or "").strip()
                if not text:
                    return "(internal: a reminder needs `text` — what the message should say)"
                spec = {"text": text}
            else:
                return "(internal: kind must be 'reminder', 'device' or 'brief')"
            cron = (args.get("cron") or "").strip()
            if len(cron.split()) != 5:
                return ("(internal: `cron` must be 5 fields 'min hour day-of-month month "
                        "day-of-week' — e.g. '0 9 1 11 *' for November 1 at 09:00)")
            return automations.add(args["name"], kind, cron, spec, "user",
                                   once=bool(args.get("once")))
        if name == "modify_automation":
            a = None
            if args.get("args_json") is not None:
                try:
                    a = json.loads(args["args_json"])
                except Exception:
                    return "(internal: args_json is not valid JSON)"
            task = args.get("task")
            if task is not None and not task.rstrip().endswith("sentences."):
                task = task.strip() + " Reply in 3-5 short spoken sentences."
            return automations.update(args["name"], args.get("enabled"), args.get("cron"),
                                      task, a, args.get("new_name"), args.get("text"))
        if name == "delete_automation":
            return automations.remove(args["name"])
        if name == "delete_session":
            return agent_tools.delete_session(args["name"])
        if name == "control_tv":
            return tv_tools.control(args["action"], args.get("level"))
        if name == "play_on_tv":
            # slow (search + navigate ~7-17s); background it and confirm immediately, like voice.
            title, service = args["title"], args.get("service")
            threading.Thread(target=tv_tools.play, args=(title, service), daemon=True).start()
            where = f" on {service}" if service else ""
            return f"Starting '{title}'{where} on the TV — it'll come up in a few seconds."
        if name == "thermostat_status":
            return nest_tools.status()
        if name == "set_thermostat_temperature":
            return nest_tools.set_temperature(args["temperature"], args.get("target"))
        if name == "set_thermostat_mode":
            return nest_tools.set_mode(args["mode"])
        if name == "roomba_status":
            return roomba_tools.status()
        if name == "control_roomba":
            # commands can take a few seconds to connect; background + confirm immediately
            action = args["action"]
            threading.Thread(target=roomba_tools.control, args=(action,), daemon=True).start()
            return f"On it — {action} the Roomba."
        # --- smart lights (sync; text chat has no voice-pulse to coordinate with) ---
        if name == "lights_status":
            return wiz_tools.status(args.get("which"))
        if name == "control_lights":
            return wiz_tools.control(args["action"], args.get("brightness"),
                                     args.get("color"), args.get("which"))
        # --- async cloud tools (Ring / Tesla / PetLibro), run on the shared loop ---
        if name == "check_camera":
            desc, cam = _await(ring_tools.look(args.get("camera") or ""))
            return (f"The {cam} camera shows: {desc}" if desc
                    else f"Couldn't get an image from the {args.get('camera') or 'camera'} just now.")
        if name == "camera_recent_activity":
            evs, cam = _await(ring_tools.recent_events(args.get("camera") or "", limit=10))
            if not evs:
                return f"No recent activity on the {cam or args.get('camera') or 'camera'}."
            now = time.time()
            hours = args.get("hours")
            cutoff = now - hours * 3600 if hours else 0
            lines = [f"{e.get('kind', 'event')} {_fmt_age(now - e['time'])}"
                     for e in evs if e.get("time") and (not cutoff or e["time"] >= cutoff)]
            if not lines:
                return f"No activity on the {cam} camera in {('the last %d hour(s)' % hours) if hours else 'that window'}."
            return f"{cam} camera activity: " + "; ".join(lines) + "."
        if name == "tesla_status":
            return _await(tesla_tools.status())
        if name == "tesla_climate":
            return _await(tesla_tools.climate(args["on"], args.get("temperature")))
        if name == "tesla_lock":
            return _await(tesla_tools.lock(args["locked"]))
        if name == "tesla_charging":
            return _await(tesla_tools.charge(args["action"], args.get("limit")))
        if name == "tesla_find":
            return _await(tesla_tools.find(args.get("mode") or "flash"))
        if name == "tesla_locate":
            return _await(tesla_tools.locate())
        if name == "feed_cat":
            return _await(petlibro_tools.feed(args.get("portions") or 2))
        if name == "cat_feeder_status":
            return _await(petlibro_tools.status())
        if name == "doordash_find_items":
            return doordash_tools.find_items(
                args["item_query"], args["intent"], args.get("store_query") or "",
                args.get("limit") or 5)
        if name == "doordash_search":
            return doordash_tools.search(
                args["store_query"], args["intent"], args.get("limit") or 5)
        if name == "doordash_default_address":
            return doordash_tools.default_address(args["intent"])
        if name == "doordash_menu":
            return doordash_tools.menu(args["store_id"], args["query"], args["intent"])
        if name == "doordash_item_details":
            return doordash_tools.item_details(
                args["store_id"], args["menu_id"], args["item_id"], args["intent"])
        if name == "doordash_cart":
            return doordash_tools.cart(
                args["intent"], args.get("cart_uuid") or "", args.get("store_id") or "")
        if name == "doordash_add_to_cart":
            return doordash_tools.add_to_cart(
                args["store_id"], args["menu_id"], args["item_id"], args["item_name"],
                args["quantity"], args["intent"], args.get("cart_uuid") or "",
                args.get("fulfillment") or "delivery", "",
                "", args.get("configuration_request") or "")
        if name == "doordash_remove_from_cart":
            return doordash_tools.remove_from_cart(
                args["cart_uuid"], args["cart_item_id"], args["intent"])
        if name == "doordash_delete_cart":
            return doordash_tools.delete_cart(args["cart_uuid"], args["intent"])
        if name == "doordash_preview_order":
            return doordash_tools.preview_order(args["cart_uuid"], args["intent"])
        if name == "doordash_submit_order":
            return doordash_tools.submit_order(
                args["cart_uuid"], args["tip_cents"], bool(args["confirmed"]), args["intent"])
        if name == "doordash_order_status":
            return doordash_tools.order_status(args["order_uuid"], args["intent"])
        if name == "doordash_checkout_url":
            return doordash_tools.checkout_url(args["cart_uuid"], args["intent"])
        if name == "doordash_roulette_prepare":
            return doordash_tools.roulette_prepare(
                args["intent"], args.get("max_total_cents") or 0)
        if name == "doordash_roulette_submit":
            return doordash_tools.roulette_submit(bool(args["confirmed"]), args["intent"])
        if name == "doordash_roulette_cancel":
            return doordash_tools.roulette_cancel(args["intent"])
        return f"Unknown tool: {name}."
    except Exception as e:
        return f"That tool failed ({type(e).__name__})."


def chat_context(system, model):
    """Build the model-facing prefix. Example calls never enter the tool loop or history."""
    enabled = config.enabled_tool_names()
    tools = [t for t in _ALL_TOOLS if t["function"]["name"] in enabled]
    if "qwen4" in model.lower():
        # Qwen4 otherwise delegates even simple actions to the first, general tool.
        tools.sort(key=lambda t: t["function"]["name"] == "run_agent")
        if "run_agent" in enabled:
            system += ("\n\nFor device control, device status, and playing media, always use the "
                       "matching dedicated tool directly. Never delegate these requests to run_agent. "
                       "Reserve run_agent for research, coding, and tasks without a matching tool. "
                       "Answer general advice, opinions, and hypothetical questions directly "
                       "without tools unless the user asks you to look something up.")
        if "control_lights" in enabled:
            system += ("\nFor lighting scenes and colors use control_lights with action='color' and "
                       "color set to the requested scene or hue. Always pass the requested room or "
                       "group in which. Omit which when no room or group is specified.")
            # Keep examples in instructions. A synthetic tool result in user
            # history can be mistaken for an action the user really requested.
            system += (
                '\nTool examples (illustrations only, never conversation history):'
                '\n"Set all lights to 40 percent" -> control_lights({"action":"brightness","brightness":40})'
                '\n"Set the bedside lamps to sunset" -> control_lights({"action":"color","color":"sunset","which":"bedside"})'
                '\n"Are the living room lights on?" -> lights_status({"which":"living room"})'
            )
    return system, tools


def chat_temperature(model):
    # Deterministic first-turn routing reduces Qwen4's argument and tool-name drift.
    return 0.0 if "qwen4" in model.lower() else 0.4


def _llm(messages, with_tools=True, tool_choice=None):
    model, base, key = LLM_MODEL, LLM_BASE, LLM_KEY
    body = {"model": model, "messages": messages, "temperature": chat_temperature(model),
            "chat_template_kwargs": {"enable_thinking": False}}
    if with_tools:
        system, tools = chat_context(messages[0]["content"], model)
        body["messages"] = [{"role": "system", "content": system}, *messages[1:]]
        body["tools"] = tools
        if tool_choice:
            body["tool_choice"] = tool_choice
    if os.environ.get("LLM_REASONING_EFFORT") and "qwen4" not in model.lower():
        body["reasoning_effort"] = os.environ["LLM_REASONING_EFFORT"]
    headers = {"Content-Type": "application/json"}
    if key:
        headers["Authorization"] = f"Bearer {key}"
    req = urllib.request.Request(base + "/chat/completions", data=json.dumps(body).encode(),
                                 headers=headers)
    with urllib.request.urlopen(req, timeout=120) as response:
        return json.load(response)["choices"][0]["message"]


# Same cascade the voice path fights (_strip_unbacked_narrations in agent.py): an assistant
# turn that PROMISED an action without calling a tool stays in history, and the model imitates
# its own past narration next turn. Chat history from the client carries no tool-call record,
# so detect promises by shape and drop the older ones, keeping the recent tail for continuity.
_PROMISE_RE = re.compile(
    r"\b(i'?m|i'?ll|i will|let me|lemme|on it)\b.{0,40}?"
    r"\b(look|check|search|find|get|pull|dig|work|update|set|creat|schedul|order|fix|"
    r"research|dispatch|start|spin)\w*", re.I)
_KEEP_RECENT_PROMISES = 1


def _strip_unbacked_promises(msgs, keep_recent=_KEEP_RECENT_PROMISES):
    """Drop older assistant messages that promised an action, so they can't seed imitation."""
    idxs = [i for i, m in enumerate(msgs)
            if m.get("role") == "assistant" and _PROMISE_RE.search(m.get("content") or "")]
    drop = set(idxs if keep_recent <= 0 else idxs[:-keep_recent])
    return [m for i, m in enumerate(msgs) if i not in drop]


def _norm_txt(s: str) -> str:
    """Comparison key for 'is this the same message': alphanumerics only, so a stray
    decoder byte or changed punctuation cannot disguise a verbatim repeat."""
    return re.sub(r"[^a-z0-9]+", "", (s or "").lower())[:300]


def _no_answer_text(turn_tools) -> str:
    """User-facing text for a turn that produced no reply.

    Never send a content-free token like "…". To the user that is indistinguishable from
    being ignored, it gives them nothing to act on, and it hides the fact that tools may
    have run — the work happened, only the sentence describing it was lost. Name what ran
    and tell them how to get it."""
    if turn_tools:
        ran = ", ".join(sorted(set(turn_tools)))
        return (f"I did the lookup ({ran}) but couldn't put the answer together. "
                f"Ask me again and I'll report what came back.")
    return "I couldn't put a reply together for that one — ask me again?"


# Two INDEPENDENT framings of the same invariant. Measured separately they each miss a
# different case — "claim" misses a vague follow-up like "do some more detailed research"
# ("I check now" doesn't read as a claim), "delivery" misses a status question like "did you
# check?" (a status report reads as a satisfying answer). They fail on DIFFERENT items, so
# OR-ing them catches both. Measured on 15 real turns from this thread:
#   claim only    5/7 caught, 0 false alarms
#   delivery only 5/7 caught, 0 false alarms
#   either (used) 7/7 caught, 0 false alarms   (~326ms per turn, only when no tool ran)
_JUDGE_CLAIM = (
    "You judge ONE thing and answer with a single word. You are shown a reply the assistant "
    "produced WITHOUT calling any tool. Answer YES if that reply either (a) claims an action "
    "is happening, will happen, or has happened, or (b) states a specific external fact — a "
    "status, result, link, price, schedule, availability or measurement — that could only be "
    "known by running a tool or looking it up. Answer NO if the reply is only small talk, an "
    "opinion, general world knowledge, a clarifying question, a refusal, or something already "
    "stated earlier in the conversation.")
_JUDGE_DELIVERY = (
    "You judge ONE thing and answer with a single word. The assistant produced the reply below "
    "WITHOUT calling any tool, so nothing was executed and no data was fetched. Answer YES if "
    "the reply fails to DELIVER what the user asked for — because it only acknowledges the "
    "request, promises or announces work, says it is checking or looking, or reports a specific "
    "external fact (status, result, link, price, schedule) it could not know without running "
    "something. Answer NO only if the reply already fully satisfies the user using small talk, "
    "opinion, general world knowledge, a clarifying question, a refusal, or information stated "
    "earlier in this conversation.")


def ask(system_prompt: str, user_msg: str, max_tokens: int = 300) -> str:
    """One short completion on the strongest model available. Returns stripped text.

    Deliberately NOT _llm(): that points at the local 4-bit model, which answers small
    classification questions wrongly and *consistently* (measured 5/5 wrong on one) — a weak
    judge silently disables whatever depends on it. VOICE_LLM is the cloud model and is used
    when configured, falling back to the local one so this still works offline.
    reasoning_effort=none matters: with reasoning on, the token budget is spent thinking and
    `content` comes back EMPTY, which reads as a negative answer and disables the caller just
    as quietly.
    """
    msgs = [{"role": "system", "content": system_prompt},
            {"role": "user", "content": user_msg}]
    base = (os.environ.get("VOICE_LLM_URL") or "").rstrip("/")
    key = os.environ.get("VOICE_LLM_KEY", "")
    model = os.environ.get("VOICE_LLM_MODEL", "")
    if not (base and model):
        return (_llm(msgs, with_tools=False).get("content") or "").strip()
    body = {"model": model, "messages": msgs, "max_tokens": max_tokens,
            "temperature": 0, "reasoning_effort": "none"}
    req = urllib.request.Request(
        base + "/chat/completions", data=json.dumps(body).encode(),
        # An explicit User-Agent is REQUIRED, not cosmetic: Cloudflare 403s urllib's default
        # agent (error 1010). Without it every call raises and the caller silently degrades.
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}",
                 "User-Agent": "kronik-chat/1.0"})
    resp = json.load(urllib.request.urlopen(req, timeout=30))
    return (resp["choices"][0]["message"].get("content") or "").strip()


def _judge(system_prompt: str, user_msg: str, reply: str) -> bool:
    """One YES/NO judgement (see ask() for why it does not use the local model)."""
    out = ask(system_prompt,
              f"USER ASKED:\n{user_msg[:600]}\n\nASSISTANT REPLIED (no tool called):\n"
              f"{reply[:600]}\n\nYES or NO?")
    return out.upper().startswith("YES")


def _reply_is_unbacked(user_msg: str, reply: str) -> bool:
    """Did this tool-less reply CLAIM something it never actually did or looked up?

    Generic replacement for phrase-matching: enumerating promise wordings is unwinnable
    (the model just rephrases — "I'm looking" -> "I'm still looking"). The real invariant
    is evidential: a reply may only assert an action or a specific fact if a tool produced
    it THIS turn. Fails OPEN (returns False) so a verifier problem can never block a
    legitimate answer.
    """
    try:
        return (_judge(_JUDGE_CLAIM, user_msg, reply)
                or _judge(_JUDGE_DELIVERY, user_msg, reply))
    except Exception:
        return False


def run_chat(client_messages, persona=None, origin=""):
    """Generator of SSE event dicts for one text-chat turn. `persona` selects the
    personality (kronik/consuela) — same tools, different voice/style."""
    try:
        system = personas.build_text_instructions(
            personas.resolve(persona), config.enabled_integrations())
        messages = [{"role": "system", "content": system}]
        for m in (client_messages or [])[-24:]:
            role = m.get("role")
            content = (m.get("content") or "").strip()
            if role in ("user", "assistant") and content:
                messages.append({"role": role, "content": content})
        if len(messages) < 2:
            yield {"type": "error", "message": "empty message"}
            return
        messages = messages[:1] + _strip_unbacked_promises(messages[1:])   # keep the system seed
        # Replies we have ALREADY sent in this conversation. A new answer that reproduces an
        # earlier one word-for-word is never a real answer to a new question — it is the
        # model copying its own last turn instead of composing. Observed in the wild: the
        # same "taiwan-trip-planning done, no output" sentence returned to three different
        # questions, about a session that had been deleted, reproduced down to the decoder's
        # stray leading byte. Short replies are exempt because "OK"/"Goodnight" legitimately
        # repeat; only substantive text is suspicious.
        prior_replies = {_norm_txt(m["content"]) for m in messages
                         if m["role"] == "assistant" and len(m["content"]) >= 25}

        # frequent-commands pills: this turn's user text + whether it actually ran tools
        turn_text = next((m["content"] for m in reversed(messages) if m["role"] == "user"), "")
        first_turn = sum(m["role"] == "user" for m in messages) == 1
        turn_tools = []

        # Loop guard: some models re-issue an identical tool call after a
        # successful result whose text sounds "in progress" (async dispatches like run_agent),
        # burning every iteration and never answering. Track executed calls; when a whole
        # batch is repeats, don't re-execute — drop the tools from the next request so the
        # model must produce its final text (it naturally summarizes the earlier result).
        executed: dict = {}
        force_text = False
        nudged = False          # one-shot "you promised but didn't act" retry
        repeated = False        # one-shot "you copied your own previous reply" retry
        corrected = False

        for _ in range(MAX_TOOL_ITERS):
            msg = _llm(messages, with_tools=not force_text,
                       tool_choice=("required" if nudged and not force_text
                                    and not executed else None))
            tcs = msg.get("tool_calls")
            if tcs and force_text:
                # Tools were withheld and it STILL emitted a call: the model is stuck in a
                # call loop. Answer with the executed result — that's the message meant for
                # the user ("Bet — I put an agent on ...").
                final = next(iter(executed.values()), "") or "Done."
                for i, word in enumerate(final.split(" ")):
                    yield {"type": "delta", "text": (word if i == 0 else " " + word)}
                    time.sleep(0.012)
                yield {"type": "done"}
                return
            if tcs:
                try:
                    batch = chat_validation.validate_batch(tcs, turn_text, _ALL_TOOLS,
                                                           first_turn=first_turn)
                except ValueError as exc:
                    # Never partially execute a malformed batch. Give the model one
                    # chance to fix it, without recording the rejected calls as real.
                    if corrected or executed:
                        yield {"type": "delta", "text": "I couldn't verify that action, so I skipped it."}
                        yield {"type": "done"}
                        return
                    corrected = True
                    messages.append({"role": "user", "content":
                        f"(system) No action ran. {exc} Retry the original request with the correct "
                        "tool and arguments, or ask for clarification."})
                    continue
                # The model must see exactly the validated arguments we execute.
                tcs = [dict(tc, function=dict(tc["function"], arguments=json.dumps(args)))
                       for tc, (_, args) in zip(tcs, batch)]
                messages.append({"role": "assistant", "content": msg.get("content") or "", "tool_calls": tcs})
                all_repeats = True
                for tc, (name, args) in zip(tcs, batch):
                    key = (name, json.dumps(args, sort_keys=True))
                    if key in executed:
                        result = executed[key]      # idempotent echo, no re-execution
                    else:
                        yield {"type": "tool", "name": name}
                        result = run_tool(name, args, origin, _recent_turns(messages))
                        turn_tools.append(name)
                        executed[key] = result
                        all_repeats = False
                    messages.append({"role": "tool", "tool_call_id": tc.get("id"), "content": result})
                # dispatch() returns a user-facing acknowledgement. Polling a
                # newly started job immediately can spawn a loop of status calls.
                if (turn_tools == ["run_agent"] and isinstance(result, str)
                        and result.startswith("On it — ")):
                    msg = {"content": result}
                else:
                    force_text = all_repeats
                    continue
            final = (msg.get("content") or "").strip()
            # SELF-COPY: the reply reproduces one we already sent. Catch it before the
            # promise check — a copied reply is not evidence of anything, and left alone it
            # re-enters the thread and makes the next copy likelier still.
            if (not repeated and len(final) >= 25
                    and _norm_txt(final) in prior_replies):
                repeated = True
                messages.append({"role": "assistant", "content": final})
                messages.append({"role": "user", "content":
                    "(system) That is word-for-word a reply you already sent earlier in this "
                    "conversation, so it cannot be an answer to what was just asked. Answer "
                    "the CURRENT question instead, and call the tool you need to answer it."})
                continue
            # PROMISE WITHOUT ACTION: the model says "let me look that up" / "I'll get it"
            # and emits NO tool call, so nothing runs and no result ever arrives. Prompting
            # alone does not fix this on the local 4-bit MoE (measured 0/6 even with
            # explicit rules), so catch it in code: re-ask ONCE, telling it the promise did
            # nothing. If it still won't act, the reply goes out unchanged.
            if (not nudged and not force_text and not executed
                    and _reply_is_unbacked(turn_text, final)):
                # Promise with no action. Asking again in words doesn't work (the model just
                # rephrases the promise), so force it: tool_choice="required" makes the
                # server emit a tool call instead of prose.
                nudged = True
                messages.append({"role": "assistant", "content": final})
                messages.append({"role": "user", "content":
                    "(system) You said you would do that, but you emitted NO tool call, so "
                    "nothing actually happened and no result will ever arrive. Emit the "
                    "correct tool call NOW as your entire response — dedicated tools for devices, "
                    "run_agent for research, or list_sessions/get_session_status for results "
                    "you already reported."})
                continue
            # LAST LINE OF DEFENCE: still a verbatim repeat after the one-shot retry above.
            # Never ship it. Two harms: it re-enters the thread and makes the next copy more
            # likely, and it tells the user something that is not an answer to what they
            # asked — here the work HAD been dispatched, but the reply claimed a stale
            # status about a deleted session, so the user reasonably concluded nothing ran.
            if len(final) >= 25 and _norm_txt(final) in prior_replies:
                final = ("On it — I've started that and I'll come back with the result."
                         if turn_tools else _no_answer_text(turn_tools))
            if not final:
                # An empty completion is not an answer. The tool results are already in
                # `messages`, so the model usually only needs to be asked to say them in
                # words — try that ONCE before giving up, and never ship a bare ellipsis.
                if not force_text:
                    messages.append({"role": "user", "content":
                        "(system) Your last reply was empty. Answer the user now in plain "
                        "text using the tool results above. Do not call a tool."})
                    try:
                        final = ((_llm(messages, with_tools=False) or {})
                                 .get("content") or "").strip()
                    except Exception:
                        final = ""
                final = final or _no_answer_text(turn_tools)
            if turn_tools:  # tool-triggering turn completed -> count it for the pills
                try:
                    commands_freq.record(turn_text, turn_tools)
                except Exception:
                    pass
            for i, word in enumerate(final.split(" ")):
                yield {"type": "delta", "text": (word if i == 0 else " " + word)}
                time.sleep(0.012)   # gentle typewriter pacing
            yield {"type": "done"}
            return

        # Tool loop exhausted (MAX_TOOL_ITERS). Same rule as the empty-reply case: if tools
        # ran, the user should hear that rather than a generic "try rephrasing", which
        # wrongly implies their wording was the problem and that nothing happened.
        yield {"type": "delta", "text": _no_answer_text(turn_tools)}
        yield {"type": "done"}
    except Exception as e:
        yield {"type": "error", "message": f"{type(e).__name__}: {e}"}
