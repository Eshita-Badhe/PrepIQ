"""Unit tests for username normalization (no DB or external services required)."""

import unittest

from username_utils import normalize_username


class TestNormalizeUsername(unittest.TestCase):
    def test_missing_or_empty_returns_none(self):
        self.assertIsNone(normalize_username(None))
        self.assertIsNone(normalize_username(""))

    def test_whitespace_only_trims_to_empty_string(self):
        self.assertEqual(normalize_username("   "), "")

    def test_trims_leading_and_trailing_whitespace(self):
        self.assertEqual(normalize_username("  Moulishaa  "), "Moulishaa")

    def test_replaces_internal_spaces_with_underscores(self):
        self.assertEqual(normalize_username("Moulishaa Dewangan"), "Moulishaa_Dewangan")

    def test_handles_leading_trailing_and_internal_spaces_together(self):
        self.assertEqual(normalize_username("  Eshita Badhe  "), "Eshita_Badhe")

    def test_preserves_multiple_internal_spaces_and_normal_usernames(self):
        self.assertEqual(normalize_username("a  b"), "a__b")
        self.assertEqual(normalize_username("alice_01"), "alice_01")


if __name__ == "__main__":
    unittest.main()
