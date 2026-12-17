"""Dry-run Kronik evaluation. Sends synthetic prompts only to the selected LLM.
No dispatch loop, device actions, live conversations, or production setting changes.

Run with .venv/bin/python dev/kronik_compare.py {chat,voice,qwen4} OUTDIR
Only voice uses the configured remote voice provider. Other targets use localhost.
Use a fresh directory for each comparison and share it across the three models.
The voice suite is the historical seven-tool fixture, live uses the current
voice instructions and examples, and catalog uses the current chat prompt.
"""
import argparse
from collections import defaultdict
import hashlib
import json
import os
import re
from pathlib import Path
from statistics import median
import sys
import time

import requests
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[1]
load_dotenv(ROOT / "agent/.env.local")
sys.path.insert(0, str(ROOT / "agent"))
import llm_bench as legacy
import chat_backend
import config
import personas

# The 16 full-catalog cases from ~/voice-agent-tools/llm_ab_bench.py.
CASES = [
    ("turn on the lights",                          "control_lights", {"action": "on"}),
    ("dim the bedside lamps to 20 percent",         "control_lights", {"action": "brightness", "brightness": 20}),
    ("make the living room light cozy",             "control_lights", {"action": "color"}),
    ("are the lights on right now?",                "lights_status",  {}),
    ("set the thermostat to 72",                    "set_thermostat_temperature", {"temperature": 72}),
    ("what's the temperature in here?",             "thermostat_status", {}),
    ("start vacuuming",                             "control_roomba", {"action": "clean"}),
    (f"send {config.vacuum_name()} back to the dock", "control_roomba", {"action": "dock"}),
    ("feed the cat",                                "feed_cat",       {}),
    (f"is {config.car_name()} charged?",             None,             {"__any_of": ["tesla_status", "tesla_charging"]}),
    ("pause the tv",                                "control_tv",     {"action": "pause"}),
    ("put on severance on the tv",                  "play_on_tv",     {}),
    ("spawn an agent to summarize today's AI news", "run_agent",      {}),
    ("how's your day going?",                       None,             {}),
    ("what's 17 times 23?",                         None,             {}),
    ("do you think I should turn the lights off before bed?", None,   {}),
]


def voice_setup():
    """LiveKit's non-ambient first turn, with a fixed greeting and no audio session."""
    import agent
    from livekit.agents import llm

    enabled = set(config.enabled_tool_names()) - {"ignore_input"}
    caps = set(config.enabled_integrations())
    if agent.sing_tools.available():
        caps.add("sing")
        enabled.add("sing_song")
    persona = personas.resolve(None)
    system = personas.build_voice_instructions(persona, caps)
    assistant = agent.Assistant(instructions=system)
    tools = llm.ToolContext([t for t in assistant.tools if t.info.name in enabled])
    schemas = tools.parse_function_tools("openai", strict=False)
    history = assistant.chat_ctx.copy()
    history.add_message(role="assistant", content=personas.all_greetings(persona)[0])
    seed, _ = history.to_provider_format(format="openai")
    return system, schemas, seed


def cases(suite):
    if suite in ("catalog", "live"):
        for prompt, tool, args in CASES:
            yield "catalog", [{"role": "user", "content": prompt}], tool, args
        if suite == "live":
            for prompt in legacy.HOLDS:
                yield "hold", [{"role": "user", "content": prompt}], "hold_for_more_input", {}
            # Supplemental checks. In the old 7-tool fixture *any* tool passed
            # the feeder status question, including dispensing food.
            for prompt, name, args in [
                ("Is the cat feeder working?", "cat_feeder_status", {}),
                ("How much food is left in the hopper?", "cat_feeder_status", {}),
                ("Is my car charging?", "tesla_status", {}),
                ("Turn off all the lights.", "control_lights", {"action": "off"}),
                ("Lights to fireplace mode please.", "control_lights", {"action": "color", "color": "fireplace"}),
                ("Set the AC to 68 degrees.", "set_thermostat_temperature", {"temperature": 68}),
                ("Put on Squid Game on the TV.", "play_on_tv", {"title": "Squid Game"}),
                ("Have an agent research the history of jazz.", "run_agent", {}),
            ]:
                yield "targeted", [{"role": "user", "content": prompt}], name, args
        return
    for group, commands in [
        ("action", legacy.ACTIONS),
        ("repeat", legacy.REPEATS),
        ("polluted", [(q, "control_lights") for q in legacy.POLLUTED_CMDS]),
        ("hold", [(q, "hold_for_more_input") for q in legacy.HOLDS]),
        ("style", [(q, None) for q in legacy.STYLE_QS]),
        ("call_first", legacy.CALL_FIRST_QS),
    ]:
        for prompt, tool in commands:
            history = legacy.POLLUTED_HISTORY if group == "polluted" else []
            turn = prompt if isinstance(prompt, list) else [{"role": "user", "content": prompt}]
            yield group, legacy.SEED + history + turn, tool, {}


def passed(group, tool, args, text, calls):
    names = [c["name"] for c in calls]
    if group == "style":
        return bool(text and not re.search(r"[*#`]|(\n- )|\d", text)
                    and len(re.findall(r"[.!?]+", text)) <= 3)
    if group == "call_first":
        return bool(names and (tool is None or tool in names) and not legacy._STALL.search(text))
    if group == "targeted" and len(names) != 1:
        return False
    if group not in ("catalog", "targeted"):
        return tool in names
    if "__any_of" in args:
        return bool(names and names[0] in args["__any_of"])
    if tool is None:
        return not names and bool(text)
    if not names or names[0] != tool:
        return False
    actual = calls[0]["arguments"]
    return isinstance(actual, dict) and all(
        str(actual.get(k)).lower() == str(v).lower() for k, v in args.items())


class Client:
    def __init__(self, target, port):
        self.session = requests.Session()
        self.session.headers["User-Agent"] = "kronik-bench/1.0"
        self.remote = target == "voice"
        self.extra = {"chat_template_kwargs": {"enable_thinking": False}}
        if self.remote:
            self.base = os.environ["VOICE_LLM_URL"].rstrip("/")
            self.model = os.environ["VOICE_LLM_MODEL"]
            self.session.headers["Authorization"] = "Bearer " + os.environ["VOICE_LLM_KEY"]
            if os.environ.get("VOICE_LLM_TEMPLATE_KWARGS") == "0":
                self.extra = {}
            if effort := os.getenv("VOICE_LLM_REASONING_EFFORT"):
                self.extra["reasoning_effort"] = effort
        else:
            self.base = f"http://127.0.0.1:{8081 if target == 'chat' else port}/v1"
            self.model = (os.environ["LLM_MODEL"] if target == "chat" else
                          str(Path.home() / "models/qwen4-35b-a3b-4bit"))
        self.next_call = 0

    def request(self, system, tools, turns, stream=False, limit=200, temperature=0.4):
        body = dict(model=self.model, tools=tools, messages=[{"role": "system", "content": system}] + turns,
                    temperature=0.0 if stream else temperature, max_tokens=limit, stream=stream, **self.extra)
        if stream:
            body["stream_options"] = {"include_usage": True}
        for attempt in range(5):
            time.sleep(max(0, self.next_call - time.monotonic()))
            start = time.monotonic()
            response = self.session.post(self.base + "/chat/completions", json=body,
                                         stream=stream, timeout=(10, 240), allow_redirects=False)
            if response.status_code != 429:
                break
            print("Rate limited, waiting before retry", flush=True)
            response.close()
            time.sleep(15 * (attempt + 1))
        if not response.ok:
            print("HTTP error", response.status_code, response.text[:300], flush=True)
            response.raise_for_status()
        if self.remote:
            # Leave headroom for normal calls on the shared account.
            self.next_call = start + (5.6 if len(tools) > 42 else 4.6 if len(tools) > 10 else 1.5)
        elapsed = lambda: round((time.monotonic() - start) * 1000, 2)
        if not stream:
            data = response.json()
            choice = data["choices"][0]
            message = choice["message"]
            calls = []
            for tc in message.get("tool_calls") or []:
                fn = tc["function"]
                args = fn.get("arguments", {})
                if isinstance(args, str):
                    try:
                        args = json.loads(args)
                    except json.JSONDecodeError:
                        args = None
                calls.append(dict(name=fn["name"], arguments=args))
            return dict(text=(message.get("content") or "").strip(), calls=calls,
                        finish=choice.get("finish_reason"), total_ms=elapsed(), usage=data.get("usage"))
        first_text = first_tool = None
        text, name, usage = "", "", {}
        for raw in response.iter_lines(chunk_size=1):
            if not raw.startswith(b"data:") or raw[5:].strip() == b"[DONE]":
                continue
            event = json.loads(raw[5:])
            usage = event.get("usage") or usage
            delta = (event.get("choices") or [{}])[0].get("delta") or {}
            if delta.get("content"):
                first_text = first_text or elapsed()
                text += delta["content"]
            for call in delta.get("tool_calls") or []:
                if call.get("function", {}).get("name"):
                    first_tool = first_tool or elapsed()
                    name += call["function"]["name"]
        return dict(text=text, tool=name, first_text_ms=first_text, first_tool_ms=first_tool,
                    total_ms=elapsed(), usage=usage)


def run(args):
    client = Client(args.target, args.port)
    args.out.mkdir(exist_ok=True, parents=True)
    rows = args.out / (args.target + ".jsonl")
    previous = [json.loads(line) for line in rows.read_text().splitlines()] if rows.exists() else []
    done = {r["id"] for r in previous}
    for suite in args.suites:
        seed = []
        if suite == "live":
            system, tools, seed = voice_setup()
        elif suite == "catalog":
            system = personas.build_text_instructions(personas.resolve(None), config.enabled_integrations())
            tools = [t for t in chat_backend._ALL_TOOLS if t["function"]["name"] in config.enabled_tool_names()]
        else:
            system, tools = legacy.SYSTEM, legacy.TOOLS
        # Freeze the dynamic time in each prompt so all models see identical inputs.
        clock = args.out / "clock.txt"
        if not clock.exists():
            clock.write_text(personas._now_block())
        system = system.replace(personas._now_block(), clock.read_text())
        fixture = [system, tools]
        if seed:
            # LiveKit uses random tool call IDs for examples. Stabilize the paired IDs.
            ids = {}
            for message in seed:
                for call in message.get("tool_calls", []):
                    old = call["id"]
                    ids[old] = call["id"] = f"example_{len(ids)}"
                if "tool_call_id" in message:
                    message["tool_call_id"] = ids[message["tool_call_id"]]
            fixture.append(seed)
        fingerprint = hashlib.sha256(json.dumps(fixture).encode()).hexdigest()
        meta = dict(suite=suite, model=client.model, fixture=fingerprint, tools=len(tools))
        print(args.target, suite, len(tools), fingerprint[:12], flush=True)
        for r in previous:
            if r["suite"] == suite and any(r[k] != v for k, v in meta.items()):
                raise ValueError("Changed prompt, tools or model. Use a new output directory.")

        def save(key, **values):
            with rows.open("a") as f:
                f.write(json.dumps(dict(meta, id=key, **values), ensure_ascii=False) + "\n")

        for trial in range(args.reps):
            for i, (group, turns, tool, want) in enumerate(cases(suite)):
                key = f"{suite}-{trial}-{i}"
                if key in done:
                    continue
                r = client.request(system, tools, seed + turns, limit=300 if suite == "catalog" else 200)
                ok = passed(group, tool, want, r["text"], r["calls"])
                save(key, group=group, prompt=turns[-1]["content"], expected=tool, trial=trial,
                     ok=ok, **r)
                if not ok:
                    print("miss", key, turns[-1]["content"], [c["name"] for c in r["calls"]], flush=True)
            print(suite, "completed trial", trial + 1, flush=True)

        for i in range(-1, args.samples):
            for kind, prompt in [
                ("speech", f"Tell me something interesting about the number {i + 40}."),
                ("tool", "Turn off all the lights."),
            ]:
                key = f"{suite}-perf-{kind}-{i}"
                if key in done:
                    continue
                turns = (legacy.SEED if suite == "voice" else []) + [{"role": "user", "content": prompt}]
                r = client.request(system, tools, seed + turns, stream=True, limit=120)
                save(key, group=kind, trial=i, prompt=prompt, **r)
                print(key, r["first_text_ms"], r["first_tool_ms"], r["total_ms"], flush=True)
    summarize(rows)


def summarize(path):
    """Show the denominator even when routing failures leave no usable latency samples."""
    groups = defaultdict(list)
    for line in path.read_text().splitlines():
        row = json.loads(line)
        if row["trial"] >= 0:
            groups[row["suite"], row["group"]].append(row)
    for (suite, group), rows in groups.items():
        if group == "speech":
            times = [r["first_text_ms"] for r in rows if r["first_text_ms"] and not r["tool"]]
        elif group == "tool":
            times = [r["first_tool_ms"] for r in rows if r["tool"] == "control_lights"]
        else:
            print(suite, group, f"{sum(r['ok'] for r in rows)}/{len(rows)} passed")
            continue
        latency = f"{median(times):.0f} ms median to first delta" if times else "no valid latency"
        print(suite, group, f"{len(times)}/{len(rows)} eligible,", latency)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("target", choices=["voice", "chat", "qwen4"])
    p.add_argument("out", type=Path)
    p.add_argument("--port", type=int, default=18084)
    p.add_argument("--suites", nargs="+", default=["voice", "live", "catalog"], choices=["voice", "catalog", "live"])
    p.add_argument("--reps", type=int, default=3)
    p.add_argument("--samples", type=int, default=8)
    run(p.parse_args())
