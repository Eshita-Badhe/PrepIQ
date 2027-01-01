"""Pure helpers for OTP expiry checks and constant-time matching."""

import hmac
import time

OTP_EXPIRY_SECONDS = 300  # 5 minutes


def is_otp_expired(stored_otp, stored_time, now=None, expiry_seconds=OTP_EXPIRY_SECONDS):
    """Return True if the OTP or timestamp is missing/invalid or older than expiry_seconds."""
    if not stored_otp or stored_time is None:
        return True
    if isinstance(stored_time, bool) or not isinstance(stored_time, (int, float)):
        return True
    current_time = time.time() if now is None else now
    return (current_time - stored_time) > expiry_seconds


def otp_matches(user_otp, stored_otp):
    """Return True only when both OTP values are non-empty strings and match safely."""
    if not isinstance(user_otp, str) or not isinstance(stored_otp, str):
        return False
    if not user_otp or not stored_otp:
        return False
    return hmac.compare_digest(user_otp, stored_otp)
