"""Install local agent defaults without changing existing OpenCode settings."""
import json
import os
import shutil

_DIR = os.path.dirname(__file__)


def binary():
    default = os.path.expanduser("~/.opencode/bin/opencode")
    return default if os.access(default, os.X_OK) else shutil.which("opencode")


def configure():
    if not binary():
        raise FileNotFoundError("Install OpenCode on the host first")
    cfgdir = os.path.expanduser("~/.config/opencode")
    os.makedirs(os.path.join(cfgdir, "agent"), exist_ok=True)
    # install the lean 'local' agent (the prompt that drives dispatched sessions)
    tmpl = os.path.join(_DIR, "templates", "opencode_local_agent.md")
    dest = os.path.join(cfgdir, "agent", "local.md")
    if os.path.exists(dest):
        print("opencode 'local' agent already present:", dest)
    elif os.path.exists(tmpl):
        shutil.copy(tmpl, dest)
        print("installed opencode 'local' agent ->", dest)
    # ensure a provider pointing at the local LLM
    ocjson = os.path.join(cfgdir, "opencode.json")
    if os.path.exists(ocjson):
        print("opencode.json already exists — leaving it (ensure it has a provider for your local LLM).")
    else:
        base = os.environ.get("OPENAI_BASE_URL", "http://127.0.0.1:8080/v1")
        key = os.environ.get("OPENAI_API_KEY", "")
        model = os.environ.get("LLM_MODEL", "").strip()
        cfg = {
            "$schema": "https://opencode.ai/config.json",
            "provider": {"mlx-local": {
                "npm": "@ai-sdk/openai-compatible", "name": "Local LLM",
                "options": {"baseURL": base, "apiKey": key},
                "models": {(model or "local"): {"name": "Local model", "tools": True}}}},
            "default_agent": "local",
        }
        if model:
            cfg["model"] = f"mlx-local/{model}"
        with os.fdopen(os.open(ocjson, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:
            json.dump(cfg, f, indent=2)
        print("wrote opencode provider config ->", ocjson)
