"""Unit tests for OTP expiry and matching helpers (no mail/DB required)."""

import unittest

from otp_utils import OTP_EXPIRY_SECONDS, is_otp_expired, otp_matches


class TestOtpUtils(unittest.TestCase):
    def test_valid_otp_within_five_minutes_is_not_expired(self):
        self.assertFalse(is_otp_expired("123456", 1000.0, now=1200.0))

    def test_otp_at_exact_expiry_boundary_is_not_expired(self):
        self.assertFalse(
            is_otp_expired("123456", 1000.0, now=1000.0 + OTP_EXPIRY_SECONDS)
        )

    def test_otp_past_five_minutes_is_expired(self):
        self.assertTrue(
            is_otp_expired("123456", 1000.0, now=1000.0 + OTP_EXPIRY_SECONDS + 1)
        )

    def test_missing_or_invalid_values_are_expired(self):
        self.assertTrue(is_otp_expired(None, 1000.0, now=1005.0))
        self.assertTrue(is_otp_expired("", 1000.0, now=1005.0))
        self.assertTrue(is_otp_expired("123456", None, now=1005.0))
        self.assertTrue(is_otp_expired("123456", "not-a-timestamp", now=1005.0))
        self.assertTrue(is_otp_expired("123456", False, now=1005.0))

    def test_matching_otp_returns_true(self):
        self.assertTrue(otp_matches("123456", "123456"))

    def test_mismatched_otp_returns_false(self):
        self.assertFalse(otp_matches("123456", "654321"))

    def test_missing_or_non_string_otp_returns_false(self):
        self.assertFalse(otp_matches(None, "123456"))
        self.assertFalse(otp_matches("", "123456"))
        self.assertFalse(otp_matches("123456", None))
        self.assertFalse(otp_matches(123456, "123456"))


if __name__ == "__main__":
    unittest.main()
