#!/usr/bin/env python3
"""Loopback proxy in front of the Cerebras API that absorbs rate limits.

WHY THIS EXISTS
---------------
Cerebras allows 150,000 tokens/minute. An agentic loop resends the whole conversation every
turn, so ~3 turns at 50k blows the ceiling and the API answers:

    HTTP 429  {"message": "Tokens per minute limit exceeded - too many tokens processed."}

opencode then MISCLASSIFIES that as a context overflow: its rate-limit exclusion list checks
for "rate limit" / "too many requests", neither of which appears in that wording, while its
overflow list contains /too many tokens/i — which does match "too many tokens processed".
Two harms follow. The error is marked non-retryable, so opencode never backs off on the one
error that most deserves it; and it triggers a compaction, which fires inside the same
rate-limited minute, 429s again, and kills the session with the misleading
"Session too large to compact".

Rather than work around that per-provider, this proxy makes the 429 never reach opencode:
it waits and retries, honouring Retry-After when present. A rate limit becomes latency
instead of a fatal error, which is what it always should have been.

Deliberately narrow: everything that is not a 429 (including real 400 context overflows) is
passed straight through, so genuine errors still surface with their original status and body.
"""
import http.client
import json
import os
import random
import sys
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

UPSTREAM = os.environ.get("CEREBRAS_PROXY_UPSTREAM", "api.cerebras.ai")
PORT = int(os.environ.get("CEREBRAS_PROXY_PORT", "8792"))
MAX_RETRIES = int(os.environ.get("CEREBRAS_PROXY_MAX_RETRIES", "6"))
MAX_WAIT = float(os.environ.get("CEREBRAS_PROXY_MAX_WAIT", "90"))   # s, per attempt
HOP_BY_HOP = {"connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
              "te", "trailers", "transfer-encoding", "upgrade", "host", "content-length"}


def _log(msg):
    print(f"[cerebras-proxy] {msg}", flush=True)


def _backoff(attempt, retry_after):
    """Seconds to wait. Retry-After wins; otherwise exponential with jitter.

    The window is per-MINUTE, so the useful range is seconds-to-a-minute, not milliseconds:
    retrying instantly just burns another request against the same exhausted budget.
    """
    if retry_after:
        try:
            return min(float(retry_after), MAX_WAIT)
        except ValueError:
            pass
    return min(MAX_WAIT, (2 ** attempt) * 1.5 + random.uniform(0, 1.5))


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):        # default logging is one noisy line per request
        pass

    def _relay(self, method):
        body = b""
        n = int(self.headers.get("Content-Length") or 0)
        if n:
            body = self.rfile.read(n)
        headers = {k: v for k, v in self.headers.items() if k.lower() not in HOP_BY_HOP}
        headers["Host"] = UPSTREAM
        # urllib's default agent is 403'd by Cloudflare (error 1010); callers usually set
        # their own, but make sure something sane is always present.
        headers.setdefault("User-Agent", "kronik-cerebras-proxy/1.0")

        for attempt in range(MAX_RETRIES + 1):
            try:
                conn = http.client.HTTPSConnection(UPSTREAM, timeout=600)
                conn.request(method, self.path, body=body, headers=headers)
                resp = conn.getresponse()
            except Exception as e:
                _log(f"upstream error: {type(e).__name__}: {e}")
                self.send_error(502, "upstream error")
                return

            if resp.status != 429 or attempt >= MAX_RETRIES:
                if resp.status == 429:
                    _log(f"giving up after {MAX_RETRIES} retries — passing 429 through")
                self._forward(resp)
                conn.close()
                return

            # 429: swallow it, wait, retry. The body is read and discarded so the socket can
            # be closed cleanly before sleeping.
            raw = resp.read()
            wait = _backoff(attempt, resp.getheader("Retry-After"))
            conn.close()
            try:
                why = json.loads(raw or b"{}").get("message", "")[:80]
            except Exception:
                why = ""
            _log(f"429 ({why}) — retry {attempt + 1}/{MAX_RETRIES} in {wait:.1f}s")
            time.sleep(wait)

    def _forward(self, resp):
        """Stream the upstream response back verbatim, chunk by chunk.

        Streamed (SSE) completions must not be buffered: opencode renders tokens as they
        arrive, and holding the whole body would turn every call into a long stall.
        """
        self.send_response(resp.status)
        streaming = False
        for k, v in resp.getheaders():
            if k.lower() in HOP_BY_HOP:
                continue
            if k.lower() == "content-type" and "event-stream" in v.lower():
                streaming = True
            self.send_header(k, v)
        if streaming:
            self.send_header("Transfer-Encoding", "chunked")
        self.end_headers()
        try:
            while True:
                chunk = resp.read(8192)
                if not chunk:
                    break
                if streaming:
                    self.wfile.write(b"%X\r\n%s\r\n" % (len(chunk), chunk))
                else:
                    self.wfile.write(chunk)
                self.wfile.flush()
            if streaming:
                self.wfile.write(b"0\r\n\r\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass                                  # client hung up mid-stream; nothing to do

    def do_POST(self):
        self._relay("POST")

    def do_GET(self):
        self._relay("GET")


if __name__ == "__main__":
    _log(f"listening on 127.0.0.1:{PORT} -> https://{UPSTREAM} "
         f"(retry 429 up to {MAX_RETRIES}x, max {MAX_WAIT}s each)")
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
