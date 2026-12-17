"""Local MLX chat launcher for the pinned Qwen4 runtime (see README)."""
import logging
import os
import time

import mlx.core as mx
from mlx_lm import server

# Keep Metal from wiring all memory on a Mac that also handles audio and video.
server.maybe_set_recommended_wired_limit = lambda: mx.set_wired_limit(24 * 1024**3)
mx.set_cache_limit(512 * 1024**2)

# launchd monitors the process. Don't leave an HTTP listener returning success
# for /models after its generation thread has exited.
class SupervisedGenerator(server.ResponseGenerator):
    def _run_generate(self):
        super()._run_generate()
        if self._generation_failed:
            logging.error("Generation failed, exiting for service restart")
            os._exit(1)

class SharedProvider(server.ModelProvider):
    def __init__(self, cli_args):
        super().__init__(cli_args)
        # Keep long-lived legacy_clients on the new model, including any
        # worker that inherited the retired path before its next restart.
        if "qwen4" in cli_args.model.lower():
            for name in (os.path.expanduser("~/mlx-qwen/0gm-1.0-4bit"), "0G-AI/0GM-1.0-35B-A3B-0427"):
                self._model_map[name] = cli_args.model

    def _load(self, *args, **kwargs):
        logging.info("Loading %s", os.path.basename(str(args[0])))
        start = time.monotonic()
        super()._load(*args, **kwargs)
        logging.info("Loaded %s in %.2fs, %.2f GiB active", os.path.basename(str(args[0])),
                     time.monotonic() - start, mx.get_active_memory() / 1024**3)

server.ResponseGenerator = SupervisedGenerator
server.ModelProvider = SharedProvider
server.main()
