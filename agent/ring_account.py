"""Ring login shared by the live viewer, chat and voice worker processes."""
import json
import os
import uuid

import env_store

_PATH = env_store.PATH
_KEYS = ("RING_ENABLED", "RING_TOKEN_JSON", "RING_LISTEN_CREDENTIALS", "RING_LINK_ID")


def settings():
    values = env_store.settings(_PATH)
    return {k: values.get(k, os.getenv(k, "")) or "" for k in _KEYS}


def enabled():
    return settings()["RING_ENABLED"].strip().lower() in ("true", "1", "on", "yes")


def _save(changes, *, link_id=None):
    expected = {"RING_LINK_ID": link_id} if link_id is not None else None
    env_store.save(changes, path=_PATH, expected=expected)


def replace(token: dict | None):
    _save({"RING_ENABLED": "true" if token else "false",
           "RING_TOKEN_JSON": json.dumps(token) if token else "",
           "RING_LISTEN_CREDENTIALS": "", "RING_LINK_ID": uuid.uuid4().hex})


def refresh(link_id, token):
    _save({"RING_TOKEN_JSON": json.dumps(token)}, link_id=link_id)


def save_listener(link_id, credentials):
    _save({"RING_LISTEN_CREDENTIALS": json.dumps(credentials)}, link_id=link_id)
