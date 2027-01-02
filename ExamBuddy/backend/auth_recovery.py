"""Pure helpers for password-recovery and email-OTP MFA challenges.

Kept dependency-free (stdlib only) so the OTP/password rules can be unit
tested without Flask, Supabase, or mail configuration.

Security notes:
- OTPs are generated with ``secrets`` and only an HMAC-SHA256 digest (with a
  per-challenge random salt) is stored in the session -- never the OTP itself.
- A challenge expires after ``OTP_TTL_SECONDS`` and locks after
  ``OTP_MAX_ATTEMPTS`` wrong guesses, after which a new code must be requested.
- Callers must return generic responses that do not reveal whether an
  account/email exists (see ``GENERIC_RESET_MESSAGE``).
"""

import hashlib
import hmac
import re
import secrets
import time

OTP_TTL_SECONDS = 300  # 5 minutes, matching the existing registration OTP
OTP_MAX_ATTEMPTS = 5
OTP_RESEND_COOLDOWN_SECONDS = 60

GENERIC_RESET_MESSAGE = (
    "If an account exists for that email, a verification code has been sent."
)
GENERIC_LOGIN_ERROR = "Invalid username or password."
GENERIC_OTP_ERROR = "That code is invalid or has expired. Request a new code."

_EMAIL_RE = re.compile(r"^[\w.\-]+@[\w.\-]+\.\w+$")
_COMMON_PASSWORD_RE = re.compile(
    r"(password|qwerty|1234|prep|prepiq|admin|user)", re.IGNORECASE
)
_SYMBOL_RE = re.compile(r"[!@#$%^&*(),.?\":{}|<>_\-~`\[\]\\;/+=]")


def is_valid_email_format(email):
    """Format check only -- says nothing about whether the account exists."""
    return bool(email) and bool(_EMAIL_RE.match(email.strip()))


def generate_otp():
    """Return a zero-padded 6-digit code from a CSPRNG."""
    return f"{secrets.randbelow(1_000_000):06d}"


def _digest(otp, salt, pepper=""):
    # The pepper is a server secret (Flask secret key). The challenge lives in
    # a signed-but-readable session cookie, so keying the digest with a secret
    # stops offline brute-forcing of the 6-digit code from a stolen cookie.
    key = f"{pepper}:{salt}".encode("utf-8")
    return hmac.new(key, str(otp).strip().encode("utf-8"), hashlib.sha256).hexdigest()


def make_challenge(otp, now=None, ttl=OTP_TTL_SECONDS, max_attempts=OTP_MAX_ATTEMPTS, pepper=""):
    """Build a JSON/session-serializable challenge dict for ``otp``."""
    now = time.time() if now is None else now
    salt = secrets.token_hex(16)
    return {
        "digest": _digest(otp, salt, pepper),
        "salt": salt,
        "created_at": now,
        "expires_at": now + ttl,
        "attempts_left": max_attempts,
    }


def verify_challenge(challenge, otp, now=None, pepper=""):
    """Check ``otp`` against ``challenge``.

    Returns ``(status, updated_challenge)`` where status is one of
    ``"ok"``, ``"missing"``, ``"expired"``, ``"locked"`` or ``"mismatch"``.
    ``updated_challenge`` is the challenge to store back in the session
    (with one fewer attempt on mismatch), or ``None`` when it should be
    discarded (success, expiry, or lockout).
    """
    now = time.time() if now is None else now
    if not challenge or not isinstance(challenge, dict):
        return "missing", None
    if now > challenge.get("expires_at", 0):
        return "expired", None
    if challenge.get("attempts_left", 0) <= 0:
        return "locked", None
    candidate = _digest(otp or "", challenge.get("salt", ""), pepper)
    if hmac.compare_digest(candidate, challenge.get("digest", "")):
        return "ok", None
    updated = dict(challenge)
    updated["attempts_left"] = challenge.get("attempts_left", 0) - 1
    if updated["attempts_left"] <= 0:
        return "locked", None
    return "mismatch", updated


def resend_allowed(challenge, now=None, cooldown=OTP_RESEND_COOLDOWN_SECONDS):
    """True when a fresh code may be sent (no challenge, or cooldown passed)."""
    if not challenge or not isinstance(challenge, dict):
        return True
    now = time.time() if now is None else now
    return now - challenge.get("created_at", 0) >= cooldown


def password_policy_errors(password):
    """Same strength rules the registration form enforces (Reg.jsx).

    Returns a list of human-readable problems; empty means acceptable.
    Messages describe the rule only -- they never echo the password.
    """
    pwd = password or ""
    errors = []
    if len(pwd) < 8:
        errors.append("at least 8 characters")
    if not re.search(r"[A-Z]", pwd):
        errors.append("an uppercase letter")
    if not re.search(r"[a-z]", pwd):
        errors.append("a lowercase letter")
    if not re.search(r"\d", pwd):
        errors.append("a number")
    if not _SYMBOL_RE.search(pwd):
        errors.append("a symbol")
    if re.search(r"\s", pwd):
        errors.append("no spaces")
    if _COMMON_PASSWORD_RE.search(pwd):
        errors.append("no common words (e.g. password, prepiq, admin)")
    return errors
