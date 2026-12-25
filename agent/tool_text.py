"""Time labels used in camera and session results."""


def format_age(seconds: float) -> str:
    """Human/agent-friendly 'last active' age, so Kronik can reason about staleness."""
    s = int(max(0, seconds))
    if s < 60:
        return "just now"
    m = s // 60
    if m < 60:
        return f"{m}m ago"
    h, rm = divmod(m, 60)
    if h < 24:
        return f"{h}h {rm}m ago" if rm else f"{h}h ago"
    d = h // 24
    return f"{d}d ago"
