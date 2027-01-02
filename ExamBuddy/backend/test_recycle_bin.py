"""Standalone tests for recycle_bin.py (no Flask/Supabase needed).

Run from this directory:  python -m unittest test_recycle_bin -v

Route handlers are exercised through a tiny fake Flask module and an
in-memory fake storage bucket, so the full delete -> list -> restore /
permanent-delete / empty / expiry lifecycle is covered offline.
Recycle Bin route tests skip themselves against the issue-#25-only
module, which registers just the Explorer delete endpoint.
"""

import sys
import types
import unittest
from datetime import datetime, timedelta, timezone

import recycle_bin as rb

USER = "Ayush_Kumar"
NOW = datetime(2027, 1, 2, 12, 0, tzinfo=timezone.utc)


class FakeStorage:
    """In-memory bucket with Supabase-like list/move/remove semantics."""

    def __init__(self):
        self.objects = {}  # key -> bytes
        self.updated_at = {}

    def list(self, prefix):
        entries, seen_folders = [], set()
        for key in sorted(self.objects):
            if not key.startswith(prefix):
                continue
            rest = key[len(prefix):]
            if "/" in rest:
                folder = rest.split("/", 1)[0]
                if folder not in seen_folders:
                    seen_folders.add(folder)
                    entries.append({"name": folder, "id": None})
            elif rest:
                entries.append({
                    "name": rest,
                    "id": key,
                    "updated_at": self.updated_at.get(key),
                    "metadata": {"size": len(self.objects[key])},
                })
        return entries

    def move(self, source, destination):
        if source not in self.objects:
            raise RuntimeError("source not found")
        if destination in self.objects:
            raise RuntimeError("destination exists")
        self.objects[destination] = self.objects.pop(source)
        self.updated_at[destination] = self.updated_at.pop(source, None)
        return {"message": "ok"}

    def remove(self, keys):
        for key in keys:
            self.objects.pop(key, None)
            self.updated_at.pop(key, None)
        return {"message": "ok"}

    def upload(self, key, data, options=None):
        if key in self.objects:
            raise RuntimeError("already exists")
        self.objects[key] = bytes(data)
        return {"path": key}

    def download(self, key):
        if key not in self.objects:
            raise RuntimeError("not found")
        return self.objects[key]


class PathValidationTests(unittest.TestCase):
    def test_valid_original_path(self):
        parsed = rb.parse_original_path(
            "uploaded/Ayush_Kumar/Cyber_Security/CHAPTER 5.pdf", USER)
        self.assertEqual(parsed["root_type"], "uploaded")
        self.assertEqual(parsed["folder"], "Cyber_Security")
        self.assertEqual(parsed["file_name"], "CHAPTER 5.pdf")

    def test_all_roots_accepted(self):
        for root in rb.ROOT_TYPES:
            self.assertIsNotNone(
                rb.parse_original_path(f"{root}/{USER}/F/a.pdf", USER))

    def test_rejects_other_users_files(self):
        self.assertIsNone(rb.parse_original_path(
            "uploaded/Someone_Else/F/a.pdf", USER))
        self.assertIsNone(rb.parse_deleted_path(
            "deleted/Someone_Else/uploaded/F/a.pdf", USER))

    def test_rejects_traversal_and_malformed(self):
        bad = [
            "uploaded/Ayush_Kumar/../a.pdf",
            "uploaded/Ayush_Kumar/F/../../etc/passwd",
            "/uploaded/Ayush_Kumar/F/a.pdf",
            "uploaded//Ayush_Kumar/F/a.pdf",
            "uploaded/Ayush_Kumar/F/",
            "uploaded\\Ayush_Kumar\\F\\a.pdf",
            "uploaded/Ayush_Kumar/F/sub/a.pdf",   # nested: unsupported
            "uploaded/Ayush_Kumar/a.pdf",          # missing folder
            "deleted/Ayush_Kumar/uploaded/F/a.pdf",  # already deleted
            "unknown_root/Ayush_Kumar/F/a.pdf",
            "",
            None,
        ]
        for path in bad:
            self.assertIsNone(rb.parse_original_path(path, USER), path)

    def test_deleted_path_round_trip_and_meta_key(self):
        parsed = rb.parse_original_path(
            "generated_notes/Ayush_Kumar/Bio/cells.pdf", USER)
        deleted = rb.deleted_path_for(parsed)
        self.assertEqual(
            deleted, "deleted/Ayush_Kumar/generated_notes/Bio/cells.pdf")
        parsed_deleted = rb.parse_deleted_path(deleted, USER)
        self.assertEqual(parsed_deleted["original_path"], parsed["path"])
        self.assertEqual(
            rb.meta_path_for(parsed_deleted),
            "deleted/Ayush_Kumar/.meta/generated_notes__Bio__cells.pdf.json")
        # Sidecars themselves are not valid restore/delete targets.
        self.assertIsNone(rb.parse_deleted_path(
            rb.meta_path_for(parsed_deleted), USER))
        # "__" in folder/file names cannot collide sidecar keys.
        a = rb.parse_deleted_path(
            "deleted/Ayush_Kumar/uploaded/a__b/c.pdf", USER)
        b = rb.parse_deleted_path(
            "deleted/Ayush_Kumar/uploaded/a/b__c.pdf", USER)
        self.assertNotEqual(rb.meta_path_for(a), rb.meta_path_for(b))


class HelperTests(unittest.TestCase):
    def test_unique_file_name(self):
        self.assertEqual(rb.unique_file_name([], "a.pdf"), "a.pdf")
        self.assertEqual(rb.unique_file_name(["a.pdf"], "a.pdf"), "a (2).pdf")
        self.assertEqual(
            rb.unique_file_name(["a.pdf", "a (2).pdf"], "a.pdf"), "a (3).pdf")
        self.assertEqual(
            rb.unique_file_name(["a.pdf"], "a.pdf", label="restored"),
            "a (restored).pdf")
        self.assertEqual(
            rb.unique_file_name(["a.pdf", "a (restored).pdf"], "a.pdf",
                                label="restored"),
            "a (restored 2).pdf")
        self.assertEqual(rb.unique_file_name(["README"], "README"), "README (2)")
        self.assertEqual(rb.unique_file_name([".env"], ".env"), ".env (2)")

    def test_metadata_round_trip(self):
        parsed = rb.parse_original_path("uploaded/Ayush_Kumar/F/a.pdf", USER)
        meta = rb.build_metadata(parsed, "a (2).pdf", NOW, retention_days=30)
        self.assertEqual(meta["deleted_at"], "2027-01-02T12:00:00Z")
        self.assertEqual(meta["expires_at"], "2027-02-01T12:00:00Z")
        self.assertEqual(
            rb.metadata_from_bytes(rb.metadata_to_bytes(meta)), meta)
        self.assertIsNone(rb.metadata_from_bytes(b"not json"))
        self.assertIsNone(rb.metadata_from_bytes(b"[1, 2]"))

    def test_expiry_boundary_and_days_left(self):
        deleted = NOW - timedelta(days=30)
        self.assertTrue(rb.is_expired(deleted, NOW, 30))       # exactly 30d
        self.assertFalse(rb.is_expired(deleted + timedelta(seconds=1), NOW, 30))
        self.assertEqual(rb.days_left(NOW, NOW, 30), 30)
        self.assertEqual(rb.days_left(NOW - timedelta(days=29, hours=12), NOW, 30), 1)
        self.assertEqual(rb.days_left(deleted, NOW, 30), 0)
        self.assertFalse(rb.is_expired(None, NOW, 30))         # never guess
        self.assertFalse(rb.is_expired("garbage", NOW, 30))

    def test_parse_iso_variants(self):
        self.assertEqual(rb.parse_iso("2027-01-02T12:00:00Z"), NOW)
        self.assertEqual(rb.parse_iso("2027-01-02T17:30:00+05:30"), NOW)
        self.assertEqual(rb.parse_iso("2027-01-02T12:00:00"), NOW)  # naive=UTC
        self.assertIsNone(rb.parse_iso("not a date"))

    def test_retention_env(self):
        self.assertEqual(rb.retention_days_from_env({}), 30)
        self.assertEqual(
            rb.retention_days_from_env({"RECYCLE_BIN_RETENTION_DAYS": "7"}), 7)
        for bad in ("0", "-5", "soon", ""):
            self.assertEqual(
                rb.retention_days_from_env(
                    {"RECYCLE_BIN_RETENTION_DAYS": bad}), 30)


class RouteFlowTests(unittest.TestCase):
    """Full lifecycle through the registered handlers + fake storage."""

    def setUp(self):
        self.storage = FakeStorage()
        self.routes = {}
        self.request = types.SimpleNamespace(body={})
        self.user = types.SimpleNamespace(
            is_authenticated=True, username="Ayush Kumar")

        flask_stub = types.ModuleType("flask")
        flask_stub.jsonify = lambda **kwargs: kwargs
        flask_stub.request = types.SimpleNamespace(
            get_json=lambda silent=True: self.request.body)
        self._saved_flask = sys.modules.get("flask")
        sys.modules["flask"] = flask_stub

        class FakeApp:
            def route(inner_self, rule, methods=None):
                def decorator(fn):
                    self.routes[(rule, tuple(methods or ["GET"]))] = fn
                    return fn
                return decorator

        rb.register_recycle_bin_routes(
            FakeApp(),
            get_storage=lambda: self.storage,
            current_user=self.user,
            normalize_username=lambda raw: raw.strip().replace(" ", "_"),
            supabase_available=lambda: True,
        )
        self.has_recycle_routes = ("/api/recycle-bin", ("GET",)) in self.routes

    def tearDown(self):
        if self._saved_flask is None:
            sys.modules.pop("flask", None)
        else:
            sys.modules["flask"] = self._saved_flask

    def call(self, rule, method="POST", body=None):
        self.request.body = body or {}
        result = self.routes[(rule, (method,))]()
        return result if isinstance(result, tuple) else (result, 200)

    def seed(self, key, data=b"content"):
        self.storage.objects[key] = data

    def delete(self, path="uploaded/Ayush_Kumar/Bio/cells.pdf"):
        return self.call("/api/files/delete", body={"path": path})

    def test_delete_moves_file_and_writes_sidecar(self):
        self.seed("uploaded/Ayush_Kumar/Bio/cells.pdf")
        data, status = self.delete()
        self.assertEqual(status, 200)
        self.assertTrue(data["success"])
        self.assertNotIn("uploaded/Ayush_Kumar/Bio/cells.pdf",
                         self.storage.objects)
        self.assertIn("deleted/Ayush_Kumar/uploaded/Bio/cells.pdf",
                      self.storage.objects)
        meta_key = "deleted/Ayush_Kumar/.meta/uploaded__Bio__cells.pdf.json"
        meta = rb.metadata_from_bytes(self.storage.objects[meta_key])
        self.assertEqual(meta["original_path"],
                         "uploaded/Ayush_Kumar/Bio/cells.pdf")
        self.assertEqual(data["retention_days"], 30)

    def test_delete_collision_keeps_both_copies(self):
        self.seed("uploaded/Ayush_Kumar/Bio/cells.pdf", b"v1")
        self.delete()
        self.seed("uploaded/Ayush_Kumar/Bio/cells.pdf", b"v2")
        data, status = self.delete()
        self.assertEqual(status, 200)
        self.assertTrue(data["deleted_path"].endswith("cells (2).pdf"))
        self.assertEqual(
            self.storage.objects["deleted/Ayush_Kumar/uploaded/Bio/cells.pdf"],
            b"v1")

    def test_delete_rejects_foreign_missing_and_unauthenticated(self):
        self.seed("uploaded/Other_User/Bio/cells.pdf")
        _data, status = self.delete("uploaded/Other_User/Bio/cells.pdf")
        self.assertEqual(status, 400)
        _data, status = self.delete()  # own path, but file absent
        self.assertEqual(status, 404)
        self.user.is_authenticated = False
        _data, status = self.delete()
        self.assertEqual(status, 401)

    def test_recycle_bin_lifecycle(self):
        if not self.has_recycle_routes:
            self.skipTest("issue #25 module: delete endpoint only")
        self.seed("uploaded/Ayush_Kumar/Bio/cells.pdf")
        self.delete()

        data, status = self.call("/api/recycle-bin", method="GET")
        self.assertEqual(status, 200)
        self.assertEqual(len(data["items"]), 1)
        item = data["items"][0]
        self.assertEqual(item["name"], "cells.pdf")
        self.assertEqual(item["folder"], "Bio")
        self.assertEqual(item["days_left"], 30)
        self.assertNotIn("_meta_path", item)

        # Restore over a re-uploaded copy -> renamed, never overwritten.
        self.seed("uploaded/Ayush_Kumar/Bio/cells.pdf", b"newer")
        data, status = self.call(
            "/api/recycle-bin/restore",
            body={"deleted_path": item["deleted_path"]})
        self.assertEqual(status, 200)
        self.assertTrue(data["renamed"])
        self.assertTrue(data["restored_path"].endswith("cells (restored).pdf"))
        self.assertEqual(
            self.storage.objects["uploaded/Ayush_Kumar/Bio/cells.pdf"],
            b"newer")
        # Sidecar cleaned up after restore.
        self.assertFalse(any(".meta" in k for k in self.storage.objects))

    def test_permanent_delete_and_empty_bin(self):
        if not self.has_recycle_routes:
            self.skipTest("issue #25 module: delete endpoint only")
        self.seed("uploaded/Ayush_Kumar/Bio/a.pdf")
        self.seed("generated_notes/Ayush_Kumar/Bio/b.pdf")
        self.delete("uploaded/Ayush_Kumar/Bio/a.pdf")
        self.delete("generated_notes/Ayush_Kumar/Bio/b.pdf")

        data, _ = self.call(
            "/api/recycle-bin/delete-permanent",
            body={"deleted_path": "deleted/Ayush_Kumar/uploaded/Bio/a.pdf"})
        self.assertTrue(data["success"])
        self.assertFalse(any(k.endswith("a.pdf") or "a.pdf.json" in k
                             for k in self.storage.objects))

        data, _ = self.call("/api/recycle-bin/empty")
        self.assertEqual(data["removed"], 1)
        self.assertEqual(self.storage.objects, {})

        _data, status = self.call(
            "/api/recycle-bin/restore",
            body={"deleted_path": "deleted/Other_User/uploaded/Bio/b.pdf"})
        self.assertEqual(status, 400)

    def test_expired_items_cleaned_on_list(self):
        if not self.has_recycle_routes:
            self.skipTest("issue #25 module: delete endpoint only")
        old = datetime.now(timezone.utc) - timedelta(days=31)
        parsed = rb.parse_original_path("uploaded/Ayush_Kumar/Bio/old.pdf", USER)
        meta = rb.build_metadata(parsed, "old.pdf", old, retention_days=30)
        self.seed("deleted/Ayush_Kumar/uploaded/Bio/old.pdf")
        self.seed("deleted/Ayush_Kumar/.meta/uploaded__Bio__old.pdf.json",
                  rb.metadata_to_bytes(meta))
        # Fresh item without a sidecar: falls back to updated_at.
        fresh_key = "deleted/Ayush_Kumar/uploaded/Bio/fresh.pdf"
        self.seed(fresh_key)
        self.storage.updated_at[fresh_key] = rb.to_iso(
            datetime.now(timezone.utc))

        data, status = self.call("/api/recycle-bin", method="GET")
        self.assertEqual(status, 200)
        self.assertEqual(data["cleaned_expired"], 1)
        self.assertEqual([i["name"] for i in data["items"]], ["fresh.pdf"])
        self.assertNotIn("deleted/Ayush_Kumar/uploaded/Bio/old.pdf",
                         self.storage.objects)


if __name__ == "__main__":
    unittest.main()
