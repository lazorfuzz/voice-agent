"""Tool schemas for chat requests and validation of scheduled device actions."""


def _tool(name, desc, props, required):
    return {"type": "function", "function": {
        "name": name, "description": desc,
        "parameters": {"type": "object", "properties": props, "required": required}}}

# Plain param types only (no ["type","null"] lists — those crash the mlx qwen3_coder parser).
# The full catalog; _llm() sends only the tools whose integration is enabled (config-gated).
TOOLS = [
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


def missing_required(tool: str, args: dict) -> list[str]:
    for entry in TOOLS:
        fn = entry["function"]
        if fn["name"] == tool:
            return [key for key in fn["parameters"]["required"] if args.get(key) in (None, "")]
    return []
