"""The dream loop: a nightly job (spawned by the automations runner at DREAM_AT, default 03:00)
that reads the previous day's voice conversations and decides — conservatively — whether
any recurring pattern is worth automating on the user's behalf:

  - repeated device habits  -> a scheduled device action ("lights off at 23:00")
  - repeated info requests  -> a daily brief (a background research session whose result
                               appears in Activity in the web app)

Results are saved in Activity, and every automation can be undone by
voice ("remove the X automation"), so the loop stays transparent and reversible.
"""
import json
import os
import re
import sys
import time
import urllib.request
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from dotenv import load_dotenv
load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env.local"))

import activity
import automations
import config
import convo_log

MAX_NEW_PER_NIGHT = 2      # conservative: at most 2 new automations per dream

_PROMPT = """You are the overnight planning brain of a home voice assistant. Below are the \
user's voice conversations from yesterday (times are local, 24h) and the automations that \
already exist. Decide whether any RECURRING pattern deserves a new automation. Be very \
conservative: only propose an automation when the SAME kind of request appears at least \
twice, or the user explicitly wished for something to happen automatically. Most nights \
the right answer is NO new automations.

Available automation kinds:
- "device": schedule one device action daily at HH:MM. Tools: {tools}.
  spec = {{"tool": <tool>, "args": {{...}}}} — control_lights args: action (on/off/brightness/color), \
which (light group or empty for all), brightness (1-100), color. set_thermostat_temperature args: \
temperature (F). control_roomba args: action (clean/dock). feed_cat args: portions (int, default 1). \
set_thermostat_mode args: mode (heat/cool/auto/off). doordash_order args: store_query (exact \
restaurant name), item_query (exact item), quantity, max_total_cents (price cap incl. tip) — \
THIS SPENDS MONEY: propose only on an explicit user wish, never from inferred patterns; it \
will be created paused for the user to approve.
- "brief": a daily research brief prepared at HH:MM and posted in Activity. spec = {{"task": <clear research instruction ending with 'Reply in 3-5 short \
sentences.'>}}. Good for topics the user asks about repeatedly (weather, markets, news on X).

EXISTING automations (do NOT duplicate these or anything close to them):
{existing}

YESTERDAY'S CONVERSATIONS:
{convo}

Reply with ONLY a JSON object:
{{"proposals": [{{"name": "<short name>", "kind": "device"|"brief"|"reminder",
   "cron": "<5-field cron: min hour day-of-month month day-of-week, e.g. '30 9 * * *' for
            every day at 09:30, '0 8 * * 1-5' for weekdays at 08:00>",
   "spec": {{...}}, "why": "<one sentence citing the observed pattern>"}}, ...]}}
For kind "reminder" the spec is {{"text": "<the message to send>"}}.
An empty proposals list is a perfectly good answer."""


def _openai_plan(prompt: str, model: str) -> str:
    # The chat endpoint and bearer token belong to the local MLX proxy.
    # Only this request should use the cloud credential.
    key_path = Path(os.environ["DREAM_OPENAI_KEY_FILE"]).expanduser()
    key = key_path.read_text().strip()
    if not key:
        raise ValueError("Empty overnight planning key file")
    body = {
        "model": model,
        "input": prompt,
        "reasoning": {"effort": os.environ.get("DREAM_REASONING_EFFORT") or "medium"},
        "text": {"format": {"type": "json_object"}},
        "store": False,
    }
    req = urllib.request.Request(
        "https://api.openai.com/v1/responses",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"},
    )
    with urllib.request.urlopen(req, timeout=300) as response:
        result = json.load(response)
    if result.get("status") != "completed":
        raise RuntimeError("Overnight planning response did not complete")
    return "".join(
        part["text"] for item in result["output"] if item["type"] == "message"
        for part in item["content"] if part["type"] == "output_text"
    )


def _llm(prompt: str) -> str:
    model = os.environ.get("DREAM_OPENAI_MODEL", "").strip()
    if model:
        return _openai_plan(prompt, model)
    body = {
        "model": os.environ["LLM_MODEL"],
        "messages": [{"role": "user", "content": prompt}],
        "temperature": 0.2,
        "chat_template_kwargs": {"enable_thinking": False},
    }
    req = urllib.request.Request(
        os.environ["OPENAI_BASE_URL"].rstrip("/") + "/chat/completions",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json",
                 "Authorization": f"Bearer {os.environ.get('OPENAI_API_KEY', 'x')}"})
    resp = json.load(urllib.request.urlopen(req, timeout=300))
    return resp["choices"][0]["message"].get("content") or ""


def _digest(records: list[dict], limit=120) -> str:
    lines = []
    for r in records[-limit:]:
        role = {"user": "USER", "assistant": "ASSISTANT", "tool": "TOOL"}.get(r["role"], r["role"])
        lines.append(f"{r.get('hm', '?')} {role}: {r['text'][:200]}")
    return "\n".join(lines) or "(no conversations yesterday)"


def main():
    try:
        _plan()
    except Exception as exc:
        activity.add("The overnight review couldn’t finish. Check the planner logs.",
                     "dream", status="error")
        print(f"[dream] review failed: {type(exc).__name__}", flush=True)
        raise


def _plan():
    # normally mines yesterday (the runner fires at DREAM_AT, deep of night); an explicit
    # YYYY-MM-DD argv lets us dry-run against any day's transcript.
    yesterday = (sys.argv[1] if len(sys.argv) > 1
                 else time.strftime("%Y-%m-%d", time.localtime(time.time() - 86400)))
    records = convo_log.read_day(yesterday)
    if len(records) < 4:
        activity.add("There wasn’t enough conversation yesterday to suggest a new routine.",
                     "dream", status="skipped")
        print(f"[dream] {yesterday}: only {len(records)} records — nothing to learn, skipping")
        return

    tools = sorted(set(automations._allowed_tools()) & automations.DREAM_TOOLS) \
        or ["(no device tools enabled)"]
    existing = json.dumps([{k: a.get(k) for k in ("name", "kind", "cron")}
                           for a in automations.list_all()]) or "[]"
    prompt = _PROMPT.format(tools=", ".join(tools), existing=existing,
                            convo=_digest(records))

    raw = _llm(prompt)
    m = re.search(r"\{.*\}", raw, re.DOTALL)
    if not m:
        raise ValueError("Missing overnight plan")
    proposals = json.loads(m.group())["proposals"]
    if not isinstance(proposals, list):
        raise ValueError("Invalid overnight proposals")
    proposals = proposals[:MAX_NEW_PER_NIGHT]

    allowed = set(automations._allowed_tools()) & automations.DREAM_TOOLS
    created = []
    for p in proposals:
        try:
            kind, spec = p["kind"], p.get("spec") or {}
            if kind == "device" and spec.get("tool") not in allowed:
                continue                      # never schedule an unallowlisted action
            if kind == "brief" and not (spec.get("task") or "").strip():
                continue
            if kind == "reminder" and not (spec.get("text") or "").strip():
                continue
            if kind not in ("device", "brief", "reminder"):
                continue
            money = kind == "device" and spec.get("tool") in automations.MONEY_TOOLS
            r = automations.add(p["name"], kind, p["cron"], spec, created_by="dream",
                                enabled=not money)   # money proposals await explicit enabling
            if not r.startswith("(internal"):
                created.append(p)
                print(f"[dream] created: {p['name']} @ {p['cron']} ({p.get('why','')})")
        except Exception as e:
            print(f"[dream] skipped bad proposal {p!r}: {e}")

    if not proposals:
        activity.add("No new patterns stood out in yesterday’s conversations. Your routines stayed the same.",
                     "dream", status="unchanged")
    elif len(created) < len(proposals):
        activity.add("One or more suggestions couldn’t be scheduled. Existing routines are still available.",
                     "dream", status="error")
    for p in created:
        when = automations.describe_schedule({"cron": p["cron"]})
        money = (p.get("spec") or {}).get("tool") in automations.MONEY_TOOLS
        detail = f"{when.capitalize()}. {p.get('why', '')}".strip()
        if money:
            detail += " No order will be placed until you enable this routine."
        activity.add(detail, "dream", title=p["name"], status="paused" if money else "created")
    print(f"[dream] done: {len(created)} automation(s) created")


if __name__ == "__main__":
    main()
