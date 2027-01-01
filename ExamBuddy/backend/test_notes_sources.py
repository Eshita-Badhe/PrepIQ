import unittest
from unittest.mock import patch

from notes_sources import (
    SourceUnavailableError,
    extract_web_text,
    normalize_notes,
    structure_notes,
    validate_public_url,
    youtube_video_id,
)


class NotesSourcesTest(unittest.TestCase):
    def test_youtube_ids(self):
        self.assertEqual(youtube_video_id("https://youtu.be/dQw4w9WgXcQ"), "dQw4w9WgXcQ")
        self.assertEqual(
            youtube_video_id("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=4"),
            "dQw4w9WgXcQ",
        )
        self.assertEqual(
            youtube_video_id("https://www.youtube.com/shorts/dQw4w9WgXcQ"),
            "dQw4w9WgXcQ",
        )
        self.assertIsNone(youtube_video_id("https://example.com/watch?v=dQw4w9WgXcQ"))

    def test_rejects_local_and_non_http_urls(self):
        for url in ("http://localhost:5000/admin", "file:///etc/passwd", "not a url"):
            with self.assertRaises(SourceUnavailableError):
                validate_public_url(url)

    def test_web_text_strips_scripts(self):
        html = "<title>Cells</title><script>secret()</script><p>" + ("Mitochondria make energy. " * 20) + "</p>"
        with patch("notes_sources._fetch", return_value=("text/html", html)):
            title, text = extract_web_text("https://example.com/cells")
        self.assertEqual(title, "Cells")
        self.assertIn("Mitochondria", text)
        self.assertNotIn("secret", text)

    def test_unsupported_content_type_is_reported(self):
        with patch("notes_sources._fetch", return_value=("application/pdf", "%PDF")):
            with self.assertRaises(SourceUnavailableError):
                extract_web_text("https://example.com/file.pdf")

    def test_structure_and_mindmap(self):
        notes = normalize_notes("## Energy\n- **ATP** stores energy\n- [ ] Revise", "Cells")
        structured = structure_notes(notes, "Cells")
        self.assertTrue(notes.startswith("# Cells"))
        self.assertEqual(structured["sections"][0]["points"][0], "ATP stores energy")
        self.assertEqual(structured["mindmap"]["children"][0]["label"], "Energy")
        self.assertEqual(
            structured["mindmap"]["children"][0]["children"][1]["label"], "Revise"
        )


if __name__ == "__main__":
    unittest.main()
