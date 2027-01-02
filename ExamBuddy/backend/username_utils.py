"""Pure helper for username normalization."""


def normalize_username(raw):
    """Normalize a username by trimming edges and replacing internal spaces with underscores."""
    if not raw:
        return None
    return raw.strip().replace(" ", "_")
