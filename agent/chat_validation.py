"""Validate proposed text-chat calls without contacting a device."""
import json
import re

import config
import wiz_tools


_DEVICE_WORDS = {
    "wiz": r"lights?|lamps?|bulbs?",
    "roomba": r"roomba|vacuum",
    "tv": r"tv|television",
    "tesla": r"tesla|car",
    "petlibro": r"cat|pet|feeder|hopper",
    "nest": r"thermostat|ac",
    "ring": r"camera|doorbell",
}
_DEVICE_FOR = {tool: group for group in _DEVICE_WORDS
               for tool in config.INTEGRATIONS[group]["tools"]}


def _light_args(args, text, first_turn):
    action = args["action"]
    if action not in ("on", "off", "brightness", "color", "identify", "pulse_on", "pulse_off"):
        raise ValueError("Use a supported light action.")
    if (action == "color") != bool(args.get("color")):
        raise ValueError("A color or scene requires action=color and a color value.")
    if action == "brightness" and "brightness" not in args:
        raise ValueError("Specify brightness for this action.")
    if "brightness" in args and not 1 <= args["brightness"] <= 100:
        raise ValueError("Brightness must be from 1 to 100.")
    target = args.get("which", "")
    if target and not wiz_tools.resolve(target):
        raise ValueError("Choose a configured light or group.")
    # WiZ defaults to every light if 'which' is omitted. Preserve an explicit
    # group even if the model selected the right action but lost the room.
    if re.search(r"\b(and|then|except|but|or)\b", text):
        return
    # Resolve explicit labels and room names against the same configuration
    # as the actual dispatcher. Prefer a specific lamp over its group.
    groups = {"bedside", "living room", "bedroom"}
    for label, _ in wiz_tools.lights():
        groups.update((label, re.sub(r"\s+\d+$", "", label)))
        if label[-1:].isdigit() and " " in label:
            groups.add(" ".join(label.split()[-2:]))
    for group in sorted(groups, key=len, reverse=True):
        if group and re.search(r"\b" + re.escape(group) + r"\b", text):
            requested = wiz_tools.resolve(group)
            if requested:
                # Narrow an omitted (all-lights) target only for a literal,
                # configured name. Never overwrite a conflicting explicit one.
                if not target:
                    args["which"] = group
                    return
                if set(wiz_tools.resolve(target)) != set(requested):
                    raise ValueError("Use the requested light or group in which: " + group)
                return
    if (re.search(r"\b(all|every) (the )?(lights?|lamps?|bulbs?)\b", text)
            or (first_turn and re.search(r"\b(the )?(lights|lamps|bulbs)\b", text))):
        if target.lower() not in wiz_tools._ALL_WORDS:
            raise ValueError("For all lights, omit which.")


def _device_args(name, args, text, first_turn):
    group = _DEVICE_FOR.get(name)
    if not group:
        return
    mentioned = {family for family, pattern in _DEVICE_WORDS.items()
                 if re.search(r"\b(?:" + pattern + r")\b", text)}
    if len(mentioned) == 1 and group not in mentioned:
        raise ValueError("The selected device does not match the request.")
    if name == "control_lights":
        _light_args(args, text, first_turn)
    if name == "feed_cat" and args.get("portions", 2) < 1:
        raise ValueError("Portions must be positive.")
    if name in {"feed_cat", "tesla_charging", "tesla_lock", "tesla_climate"}:
        if re.match(r"^(is|are|has|was|how|what|when|where|does|did|check|tell me if)\b", text):
            raise ValueError("Use the read-only status tool for a state question.")
    if name == "control_tv" and args["action"] == "set_volume" and not 0 <= args.get("level", -1) <= 100:
        raise ValueError("Set TV volume with a level from 0 to 100.")
    if name == "tesla_charging" and args["action"] == "limit" and not 1 <= args.get("limit", 0) <= 100:
        raise ValueError("Provide the requested charge limit.")


def validate_batch(calls, text, schemas, *, first_turn=True):
    """Validate the complete batch before running any call, including the first."""
    allowed = config.enabled_tool_names()
    functions = {s["function"]["name"]: s["function"]["parameters"] for s in schemas}
    parsed = []
    if not isinstance(calls, list):
        raise ValueError("Return a list of tool calls.")
    for call in calls:
        if not isinstance(call, dict) or not isinstance(call.get("function"), dict):
            raise ValueError("Use a structured function call.")
        fn = call.get("function", {})
        name = fn.get("name")
        if not isinstance(name, str) or name not in allowed or name not in functions:
            raise ValueError("Use only the tools listed for this chat.")
        schema = functions[name]
        raw = fn.get("arguments", "{}")
        args = json.loads(raw) if isinstance(raw, str) else raw
        if not isinstance(args, dict) or not args.keys() <= schema["properties"].keys():
            raise ValueError("Use a JSON object with only the listed arguments.")
        args = dict(args)
        for field in schema.get("required", []):
            if args.get(field) in (None, ""):
                raise ValueError(f"Missing {field} for {name}.")
        for field, value in args.items():
            kind = schema["properties"][field]["type"]
            if kind == "integer" and isinstance(value, str) and re.fullmatch(r"-?[0-9]+", value):
                args[field] = int(value)
            if type(args[field]) is not {"boolean": bool, "integer": int, "string": str}[kind]:
                raise ValueError(f"Expected {kind} for {field}.")
        _device_args(name, args, text.strip().lower(), first_turn)
        parsed.append((name, args))
    return parsed
