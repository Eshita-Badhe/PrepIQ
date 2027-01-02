"""Every blueprint in app.py must be registered, or its routes return 404.

Run from ExamBuddy/backend/:  python3 -m unittest test_blueprints -v
The AI modules are faked and Supabase is switched off, so nothing is downloaded or called.
"""

import os
import sys
import unittest
from unittest import mock

FAKE_ENV = {
    "SUPABASE_URL": "",
    "SUPABASE_ANON_KEY": "",
    "SUPABASE_SERVICE_ROLE_KEY": "",
    "GROQ_API_KEY": "test-key",
}
FAKE_MODULES = {"rag_local": mock.MagicMock(), "agentic_core": mock.MagicMock()}

with mock.patch.dict(os.environ, FAKE_ENV), mock.patch.dict(sys.modules, FAKE_MODULES):
    import app as backend
    from flask import Blueprint

LOGIN_REQUIRED = [
    ("GET", "/api/planner/preferences"),
    ("POST", "/api/planner/generate"),
    ("POST", "/api/planner/save"),
    ("GET", "/api/notepad"),
    ("POST", "/api/notepad"),
    ("GET", "/api/notepad/download"),
]


def fake_user_row(table, columns, **filters):
    return {"id": filters["id"], "username": "asha", "direct_login": False}, None


class TestBlueprints(unittest.TestCase):
    def setUp(self):
        patcher = mock.patch.object(backend, "safe_single_row", fake_user_row)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.client = backend.app.test_client()

    def log_in(self):
        with self.client.session_transaction() as session:
            session["_user_id"] = "1"
            session["_fresh"] = True

    def test_every_blueprint_is_registered(self):
        defined = {bp.name for bp in vars(backend).values() if isinstance(bp, Blueprint)}
        self.assertEqual(defined, set(backend.app.blueprints))

    def test_routes_answer_a_logged_in_user(self):
        self.log_in()
        for method, url in LOGIN_REQUIRED:
            with self.subTest(f"{method} {url}"):
                body = {} if method == "POST" else None
                with self.client.open(url, method=method, json=body) as response:
                    self.assertEqual(response.status_code, 200)

    def test_routes_require_login(self):
        for method, url in LOGIN_REQUIRED:
            with self.subTest(f"{method} {url}"):
                self.assertEqual(self.client.open(url, method=method).status_code, 401)

    def test_planner_uses_the_preferences_it_is_given(self):
        self.log_in()
        preferences = {"focusAreas": ["Maths"], "hoursPerDay": 3}
        response = self.client.post("/api/planner/generate", json={"preferences": preferences})
        days = response.get_json()["plan"]["days"]
        self.assertEqual([day["tasks"] for day in days], [["Study Maths for 3 hours"]] * 7)


if __name__ == "__main__":
    unittest.main()
