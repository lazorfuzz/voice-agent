"""Speaker enrollment + verification for ambient mode.

ECAPA-TDNN speaker embeddings (SpeechBrain `spkrec-ecapa-voxceleb`, 192-d). Trained on
VoxCeleb (in-the-wild, noisy, varied channels), it is FAR more robust to far-field / clipped
/ reverberant ambient audio than the old resemblyzer d-vector — measured cross-speaker
cosine ~0.24 vs same-speaker ~0.5-0.9 (a wide ~0.25+ margin), where resemblyzer overlapped
legit voice (0.59-0.66) with a stranger (0.51-0.57) and could not separate them.

Enrolled speakers are stored as per-sample .npy embeddings under voices/enrolled/. In ambient
mode the STT embeds each utterance and DROPS it (empty transcript) unless it matches an
enrolled speaker, so only enrolled people can wake or talk to the agent.

ONLINE ADAPTATION: when an utterance matches with comfortable margin, its embedding is folded
into that speaker's profile (a rolling buffer). The gate thus self-improves and adapts to the
actual room / mic / distance from a single quick enrollment — no need to record many samples
up front. Enrollment samples are permanent; adapted samples are capped and roll over, so a
profile can't grow unbounded or be permanently poisoned by a borderline accept.
"""
from contextlib import contextmanager
import fcntl
import logging
import os
from pathlib import Path
import threading

import numpy as np

_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "voices", "enrolled")
_MODEL_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models", "ecapa")
os.makedirs(_DIR, exist_ok=True)

# ECAPA needs ~1s to give a stable embedding; below this, skip (treat as unknown/dropped).
MIN_SAMPLES_16K = 16000  # 1.0s @ 16kHz

# ECAPA cosine: same-speaker 0.5-0.9 in MATCHED conditions, but a clean close-mic enrollment
# vs noisy far-field ambient audio drops legit same-speaker to ~0.33-0.44 (measured: additive
# noise/reverb, not gain — ECAPA is gain-invariant). Cross-speaker maxes ~0.24. 0.30 fits that
# real-world gap. Single source of truth (local_stt reads this, not a hardcode).
DEFAULT_THRESHOLD = 0.30

# Online adaptation: fold an utterance into a profile when it clears the threshold by this
# margin. Kept SMALL so it can BOOTSTRAP out of a cross-condition cold start — a clean
# enrollment yields low ambient sims, and only by folding in the user's better ambient
# utterances does the profile gain noisy-condition coverage (verify = max over samples) and
# future sims rise. Still a positive margin so we never adapt at the very edge. Rolling cap.
_ADAPT_MARGIN = 0.05
_MAX_ADAPT = 20
# With >1 enrolled speaker, only adapt when the winner beats the runner-up speaker by at least
# this cosine gap — guarantees a borderline/ambiguous utterance never trains the wrong profile
# (keeps two enrolled voices from drifting together). Enrollments here separate by ~0.12 cross
# vs ~0.35+ same, so this never blocks a legit self-improve.
_ADAPT_SEPARATION = 0.10

_encoder_lock = threading.Lock()
_model = None


def _enc():
    global _model
    if _model is None:
        import warnings
        warnings.filterwarnings("ignore")
        os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
        from speechbrain.inference.speaker import EncoderClassifier
        _model = EncoderClassifier.from_hparams(
            source="speechbrain/spkrec-ecapa-voxceleb",
            savedir=_MODEL_DIR, run_opts={"device": "cpu"})
    return _model


def warm():
    """Preload the model (call from prewarm so the first real utterance isn't cold)."""
    try:
        embed(np.zeros(16000, dtype=np.float32))
    except Exception:
        pass


def embed(wav16k):
    """L2-normalized 192-d ECAPA speaker embedding for 16k mono float32 audio."""
    import torch
    w = np.asarray(wav16k, dtype=np.float32)
    with _encoder_lock, torch.no_grad():
        e = _enc().encode_batch(torch.from_numpy(w).unsqueeze(0)).squeeze().cpu().numpy()
    return e / (np.linalg.norm(e) + 1e-9)


def _safe(name: str) -> str:
    n = "".join(c for c in (name or "").lower() if c.isalnum() or c in "-_ ").strip()
    return n.replace(" ", "_") or "me"


@contextmanager
def _profiles():
    # Settings and ambient calls run in different processes. Serialize the
    # decision to add a sample with profile changes, including removals.
    with open(os.path.join(_DIR, ".profiles.lock"), "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield Path(_DIR)


def _samples(directory):
    for path in directory.iterdir():
        if path.suffix == ".npy":
            yield path.stem.rsplit("__", 1)[0], path


def enroll(name: str, wav16k) -> str:
    """Add PERMANENT enrollment embedding(s) for `name`. From one recording we store the full
    clip PLUS two overlapping sub-windows (when long enough) as separate exemplars — verify
    takes MAX over samples, so this gives more to match against at zero extra user effort."""
    name = _safe(name)
    w = np.asarray(wav16k, dtype=np.float32)
    clips = [w]
    if len(w) >= 4 * MIN_SAMPLES_16K:      # ~>=4s: add two overlapping halves for variation
        h = len(w) // 2
        clips += [w[: h + MIN_SAMPLES_16K // 2], w[h - MIN_SAMPLES_16K // 2:]]
    vectors = [embed(c) for c in clips]
    with _profiles() as directory:
        for vector in vectors:
            _append(directory, name, vector)
    return name


def _append(directory, name, vector, *, adapted=False):
    prefix = name + ("__adapt_" if adapted else "__")
    paths = [p for owner, p in _samples(directory)
             if owner == name and p.stem.startswith(prefix) and p.stem[len(prefix):].isdigit()]
    paths.sort(key=lambda p: int(p.stem[len(prefix):]))
    index = int(paths[-1].stem[len(prefix):]) + 1 if paths else 0
    path = directory / f"{prefix}{index}.npy"
    tmp = path.with_suffix(".tmp")
    with tmp.open("wb") as f:
        np.save(f, vector)
    tmp.replace(path)
    if adapted:
        for path in paths[:max(0, len(paths) + 1 - _MAX_ADAPT)]:
            path.unlink()


def _signatures(directory):
    sigs = {}
    for name, path in _samples(directory):
        try:
            v = np.load(path, allow_pickle=False)
            if v.shape == (256,):  # legacy resemblyzer sample
                continue
            if v.shape == (192,) and np.isfinite(v).all():
                sigs.setdefault(name, []).append(v)
                continue
        except (ValueError, EOFError, OSError):
            pass
        # An unreadable profile still counts as enrolled. It can be removed
        # from Settings, but it must never turn off the gate for everyone.
        sigs.setdefault(name, [])
    return sigs


def enrolled_names() -> list:
    with _profiles() as directory:
        return sorted(_signatures(directory))


def delete(name: str) -> int:
    if not name or not any(c.isalnum() for c in name):
        return 0
    name = _safe(name)
    with _profiles() as directory:
        paths = [path for owner, path in _samples(directory) if owner == name]
        for path in paths:
            path.unlink()
        return len(paths)


def _cos(a, b) -> float:
    return float(a @ (b / (np.linalg.norm(b) + 1e-9)))


def _rank(emb, sigs):
    """[(name, best_sim), ...] across enrolled speakers, sorted high→low. best_sim = MAX
    cosine over that speaker's samples (enrollment + adapted)."""
    scored = [(name, max(_cos(emb, v) for v in embs)) for name, embs in sigs.items() if embs]
    scored.sort(key=lambda x: x[1], reverse=True)
    return scored


def allows_ambient(wav16k) -> bool:
    """Without enrollments, anyone may speak. Recheck on every ambient turn."""
    with _profiles() as directory:
        if not _signatures(directory):
            return True
    if len(wav16k) < MIN_SAMPLES_16K:
        return False

    # Encoding is slow. Don't hold up Settings while it runs, and don't
    # authorize or adapt against a snapshot taken before somebody was removed.
    vector = embed(wav16k)
    with _profiles() as directory:
        ranked = _rank(vector, _signatures(directory))
        if not ranked:
            return False
        name, score = ranked[0]
        if not np.isfinite(score) or score < DEFAULT_THRESHOLD:
            return False
        runner = ranked[1][1] if len(ranked) > 1 else -1.0
        if score >= DEFAULT_THRESHOLD + _ADAPT_MARGIN and score - runner >= _ADAPT_SEPARATION:
            try:
                _append(directory, name, vector, adapted=True)
            except OSError:
                logging.getLogger(__name__).warning("Could not save speaker adaptation")
        return True
