"""OpenAI Responses requests with credentials isolated from the local chat proxy."""
import json
from pathlib import Path
import urllib.request


def request_text(*, key_file: str, model: str, effort: str, content, timeout: int,
                 json_mode: bool = False, max_output_tokens: int | None = None) -> str:
    key = Path(key_file).expanduser().read_text().strip()
    if not key:
        raise ValueError("Empty OpenAI key file")
    body = {
        "model": model, "input": content, "reasoning": {"effort": effort}, "store": False,
    }
    if json_mode:
        body["text"] = {"format": {"type": "json_object"}}
    if max_output_tokens:
        body["max_output_tokens"] = max_output_tokens
    req = urllib.request.Request(
        "https://api.openai.com/v1/responses",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as response:
        result = json.load(response)
    if result.get("status") != "completed":
        raise RuntimeError("OpenAI response did not complete")
    text = "".join(
        part["text"] for item in result["output"] if item["type"] == "message"
        for part in item["content"] if part["type"] == "output_text"
    ).strip()
    if not text:
        raise RuntimeError("No text in OpenAI response")
    return text
