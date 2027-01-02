"""Unit tests for auth_recovery (stdlib only, no Flask/Supabase needed).

Run:  python -m unittest test_auth_recovery -v
"""

import unittest

from auth_recovery import (
    GENERIC_RESET_MESSAGE,
    generate_otp,
    is_valid_email_format,
    make_challenge,
    password_policy_errors,
    resend_allowed,
    verify_challenge,
)


class OtpChallengeTests(unittest.TestCase):
    def test_generate_otp_is_six_digits(self):
        for _ in range(50):
            otp = generate_otp()
            self.assertEqual(len(otp), 6)
            self.assertTrue(otp.isdigit())

    def test_challenge_never_stores_plain_otp(self):
        challenge = make_challenge("123456", now=1000)
        self.assertNotIn("123456", str(challenge.values()))

    def test_correct_otp_verifies_once(self):
        challenge = make_challenge("123456", now=1000)
        status, updated = verify_challenge(challenge, "123456", now=1100)
        self.assertEqual(status, "ok")
        self.assertIsNone(updated)  # caller discards -> cannot be replayed

    def test_wrong_otp_consumes_attempt(self):
        challenge = make_challenge("123456", now=1000)
        status, updated = verify_challenge(challenge, "000000", now=1100)
        self.assertEqual(status, "mismatch")
        self.assertEqual(updated["attempts_left"], challenge["attempts_left"] - 1)

    def test_expired_otp_rejected_even_if_correct(self):
        challenge = make_challenge("123456", now=1000, ttl=300)
        status, updated = verify_challenge(challenge, "123456", now=1301)
        self.assertEqual(status, "expired")
        self.assertIsNone(updated)

    def test_lockout_after_max_attempts(self):
        challenge = make_challenge("123456", now=1000, max_attempts=2)
        status, challenge = verify_challenge(challenge, "000000", now=1001)
        self.assertEqual(status, "mismatch")
        status, challenge = verify_challenge(challenge, "000000", now=1002)
        self.assertEqual(status, "locked")
        self.assertIsNone(challenge)

    def test_missing_challenge(self):
        self.assertEqual(verify_challenge(None, "123456")[0], "missing")
        self.assertEqual(verify_challenge({}, "123456")[0], "missing")

    def test_resend_cooldown(self):
        challenge = make_challenge("123456", now=1000)
        self.assertFalse(resend_allowed(challenge, now=1030))
        self.assertTrue(resend_allowed(challenge, now=1061))
        self.assertTrue(resend_allowed(None, now=1000))


class PasswordPolicyTests(unittest.TestCase):
    def test_strong_password_passes(self):
        self.assertEqual(password_policy_errors("Str0ng!Pass"), [])

    def test_weak_passwords_report_rules_not_password(self):
        for pwd in ["short", "alllowercase1!", "ALLUPPER1!", "NoNumber!!", "NoSymbol123"]:
            errors = password_policy_errors(pwd)
            self.assertTrue(errors, pwd)
            self.assertNotIn(pwd, " ".join(errors))

    def test_common_words_and_spaces_rejected(self):
        self.assertTrue(password_policy_errors("Password1!"))
        self.assertTrue(password_policy_errors("PrepIQ123!"))
        self.assertTrue(password_policy_errors("Has Space1!"))

    def test_empty_password(self):
        self.assertTrue(password_policy_errors(""))
        self.assertTrue(password_policy_errors(None))


class EmailFormatTests(unittest.TestCase):
    def test_format_only(self):
        self.assertTrue(is_valid_email_format("user@example.com"))
        self.assertFalse(is_valid_email_format("not-an-email"))
        self.assertFalse(is_valid_email_format(""))
        self.assertFalse(is_valid_email_format(None))

    def test_generic_reset_message_does_not_confirm_account(self):
        self.assertIn("If an account exists", GENERIC_RESET_MESSAGE)


if __name__ == "__main__":
    unittest.main()
