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
from tool_schemas import TOOLS as _ALL_TOOLS

# The device cloud tools (ring/tesla) are async and cache an aiohttp session bound to a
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


def run_tool(name: str, args: dict, origin: str = "", history: str = "") -> str:
    try:
        if name == "run_agent":
            return agent_tools.dispatch(args["name"], args["task"], origin, history)
        if name == "list_sessions":
            return agent_tools.list_sessions()
        if name == "get_session_status":
            return agent_tools.session_status(args["name"])
        if name == "list_automations":
            return automations.list_summary()
        if name == "create_automation":
            return automations.create_from_tool(**args)
        if name == "modify_automation":
            return automations.modify_from_tool(**args)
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
            return _await(ring_tools.check_camera(args.get("camera") or ""))
        if name == "camera_recent_activity":
            return _await(ring_tools.camera_recent_activity(args.get("camera") or "", args.get("hours")))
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
