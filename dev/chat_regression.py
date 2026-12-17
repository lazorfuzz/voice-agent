"""Local first-turn check. No tool executor or real conversations are involved."""
import argparse
import json
from pathlib import Path
from statistics import median
import kronik_compare as bench

FRESH = [
    ('Switch the lamps off please', 'control_lights', {'action': 'off'}),
    ('Turn the bedside lights on', 'control_lights', {'action': 'on'}),
    ('Put the lights in fireplace mode', 'control_lights', {'action': 'color', 'color': 'fireplace'}),
    ('Set the lamps to 65 percent', 'control_lights', {'action': 'brightness', 'brightness': 65}),
    ('Give the cat lunch', 'feed_cat', {}),
    ('Dispense three portions for my cat', 'feed_cat', {'portions': 3}),
    ('Is the cat feeder online?', 'cat_feeder_status', {}),
    ('How full is the hopper?', 'cat_feeder_status', {}),
    ('Play The Bear on the TV', 'play_on_tv', {'title': 'The Bear'}),
    ('Open Bluey on the television', 'play_on_tv', {'title': 'Bluey'}),
    ('Send the vacuum home', 'control_roomba', {'action': 'dock'}),
    ('What percentage is the Tesla at?', 'tesla_status', {}),
    ('Check if my car is locked', 'tesla_status', {}),
    ('Research the history of jazz for me', 'run_agent', {}),
    ('Write a Python script to sort my photos by date', 'run_agent', {}),
    ('What is 12 times 9?', None, {}),
    ('What is your favorite color?', None, {}),
    ('Would a warmer bulb make a bedroom feel more relaxing?', None, {}),
]

EXTRA = [
    ("Turn off all the lights.", "control_lights", {"action": "off"}),
    ("Set the bedside lights to romance mode", "control_lights", {"action": "color", "color": "romance"}),
    ("Make the living room lamps blue", "control_lights", {"action": "color", "color": "blue"}),
    ("Switch the living room lights on", "control_lights", {"action": "on"}),
    ("Set the bedside lamps to 30 percent", "control_lights", {"action": "brightness", "brightness": 30}),
    ("Is my car charging?", "tesla_status", {}),
    ("How many times has the cat been fed today?", "cat_feeder_status", {}),
    ("Is the vacuum docked?", "roomba_status", {}),
    ("Stop the vacuum", "control_roomba", {"action": "stop"}),
    ("Mute the television", "control_tv", {"action": "mute"}),
    ("List my scheduled automations", "list_automations", {}),
    ("List the sessions I have", "list_sessions", {}),
    ("Don't switch anything off, just check if my lights are on.", "lights_status", {}),
    ("Should I get a cat feeder?", None, {}),
    ("Tell me a short joke.", None, {}),
    ("Hello!", None, {}),
]


def correct(case, result):
    prompt, name, args = case
    if "__any_of" in args:
        name, args = "tesla_status", {}
    calls = result["calls"]
    if name is None:
        return not calls and bool(result["text"])
    if not bench.passed("targeted", name, args, result["text"], calls):
        return False
    actual = calls[0]["arguments"]
    if name == "control_lights":
        target = str(actual.get("which") or "").lower()
        room = next((s for s in ("living room", "bedside") if s in prompt.lower()), None)
        if room and room not in target:
            return False
        if not room and target not in bench.chat_backend.wiz_tools._ALL_WORDS:
            return False
        if "cozy" in prompt and actual.get("color", "").lower() != "cozy":
            return False
    if name == "feed_cat" and not args and str(actual.get("portions", 2)) != "2":
        return False
    if name == "play_on_tv" and "severance" in prompt and actual.get("title", "").lower() != "severance":
        return False
    return True


def checked(case, result):
    """Replay model proposals through the same non-executing checks as live chat."""
    backend = bench.chat_backend
    calls = [{"function": fn} for fn in result["calls"]]
    try:
        batch = backend.chat_validation.validate_batch(calls, case[0], backend._ALL_TOOLS)
    except ValueError:
        return False
    normalized = [{"name": name, "arguments": args} for name, args in batch]
    return correct(case, dict(result, calls=normalized))


def run(opts):
    client = bench.Client(opts.target, opts.port)
    system = bench.personas.build_text_instructions(bench.personas.resolve(None), bench.config.enabled_integrations())
    system, tools = bench.chat_backend.chat_context(system, client.model)
    temperature = bench.chat_backend.chat_temperature(client.model)
    if opts.clock:
        system = system.replace(bench.personas._now_block(), opts.clock.read_text())
    print(client.model, len(tools), temperature, flush=True)
    with opts.output.open("x") as f:
        for suite, cases, repeats in [("core", bench.CASES, 3), ("fresh", FRESH, 2), ("extra", EXTRA, 1)]:
            rows = []
            for trial in range(opts.reps or repeats):
                for case in cases:
                    r = client.request(system, tools, [{"role": "user", "content": case[0]}],
                                       limit=300, temperature=temperature)
                    ok = correct(case, r)
                    validated = checked(case, r)
                    if not ok or not validated:
                        print("miss", case[0], str(r["calls"] or r["text"])[:130], flush=True)
                    rows.append(dict(suite=suite, trial=trial, case=case, ok=ok, validated=validated, **r))
                    print(json.dumps(rows[-1]), file=f, flush=True)
            print(suite, "raw", sum(r["ok"] for r in rows), "validated",
                  sum(r["validated"] for r in rows), "of", len(rows),
                  "median ms", round(median(r["total_ms"] for r in rows)), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", choices=["chat", "qwen4"])
    parser.add_argument("output", type=Path)
    parser.add_argument("--clock", type=Path)
    parser.add_argument("--port", type=int, default=8081)
    parser.add_argument("--reps", type=int)
    run(parser.parse_args())
