"""Detached worker: run one opencode turn (new or resumed), capture the session id
and clean output, and write the result back to the sessions DB.
Usage: run_session.py <name> <workdir> <NEW|session_id> <message>"""
import json, sys, os, re, subprocess
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import session_db as db

# The detached worker can inherit an old model from a long-lived voice or
# scheduler process. Read the current job setting when each job starts.
from dotenv import dotenv_values
_settings = dotenv_values(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env.local"))
import opencode_setup
OC = opencode_setup.binary() or os.path.expanduser("~/.opencode/bin/opencode")


def setting(name):
    return (_settings.get(name, os.environ.get(name)) or "").strip()


def job_env(workdir, model):
    env = {**os.environ, "PWD": workdir}
    key_file = setting("OPENCODE_OPENAI_KEY_FILE")
    if model.startswith("openai/") and key_file:
        path = Path(key_file).expanduser()
        if not path.is_absolute() or not path.is_file() or not path.stat().st_size:
            raise ValueError("Missing OpenCode OpenAI key file")
        # The parent uses OpenAI-compatible settings for the local chat proxy.
        # Give OpenCode a file reference so shell tools don't inherit the key.
        for key in ("OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENAI_API_BASE"):
            env.pop(key, None)
        config = json.loads(env.get("OPENCODE_CONFIG_CONTENT") or "{}")
        options = config.setdefault("provider", {}).setdefault("openai", {}).setdefault("options", {})
        options.update(apiKey="{file:" + str(path) + "}", baseURL="https://api.openai.com/v1")
        env["OPENCODE_CONFIG_CONTENT"] = json.dumps(config)
    return env


def clean(raw: str) -> str:
    raw = re.sub(r"\x1b\[[0-9;]*m", "", raw)              # strip ANSI
    lines = [
        l for l in raw.splitlines()
        if not l.startswith("timestamp=") and not l.lstrip().startswith("> ")
    ]
    return "\n".join(l for l in lines if l.strip()).strip()


def main():
    name, workdir, sid_arg, message = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
    os.makedirs(workdir, exist_ok=True)

    cmd = [OC, "run", "--auto", "--agent", "local", "--dir", workdir,
           "--print-logs", "--log-level", "INFO"]
    model = setting("OPENCODE_MODEL")
    variant = setting("OPENCODE_VARIANT")
    if model:
        cmd += ["-m", model]
    if variant:
        cmd += ["--variant", variant]
    if sid_arg and sid_arg != "NEW":
        cmd += ["-s", sid_arg]
    cmd += [message]

    try:
        # cwd + --dir + PWD all set to the per-session workdir: cwd/--dir set the real dir,
        # PWD overrides the stale value inherited from the worker (opencode's shell reads $PWD).
        env = job_env(workdir, model)
        p = subprocess.run(cmd, cwd=workdir, env=env, capture_output=True, text=True, timeout=1200)
        raw, log = p.stdout, p.stderr
        status = "done" if p.returncode == 0 else "error"
    except subprocess.TimeoutExpired:
        raw, log, status = "", "", "error"
    except Exception as e:
        raw, log, status = "", str(e), "error"

    if sid_arg and sid_arg != "NEW":
        sid = sid_arg
    else:
        m = re.search(r"ses_[A-Za-z0-9]+", log)
        sid = m.group(0) if m else None

    out = clean(raw) or ("(the agent hit an error)" if status == "error" else "(no output)")
    db.finish(name, sid, status, out)


if __name__ == "__main__":
    main()
