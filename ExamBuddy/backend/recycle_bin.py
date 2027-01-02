"""Recycle Bin storage lifecycle for PrepIQ Explorer files.

Design (shared by issue #25 Explorer delete and issue #26 Recycle Bin)
----------------------------------------------------------------------
Live files keep their existing Supabase Storage layout in the
``user-resources`` bucket::

    <root>/<username_norm>/<folder>/<file>
    root in {"uploaded", "generated_notes", "generated_sample_papers"}

Deleting a file *moves* it (``storage.move``) to::

    deleted/<username_norm>/<root>/<folder>/<file>

and writes a small JSON sidecar next to the deleted tree::

    deleted/<username_norm>/.meta/<root>__<folder>__<file>.json
    {"original_path": ..., "root_type": ..., "folder": ...,
     "file_name": ..., "deleted_file_name": ...,
     "deleted_at": "<ISO-8601 UTC>", "expires_at": "<ISO-8601 UTC>"}

Why a sidecar instead of trusting the object's ``updated_at``?
``updated_at`` is the file's last content update, not necessarily the
moment it was deleted, so deriving the retention clock from it could
permanently delete a file early.  The sidecar records the real
deletion time and the exact original location (needed when a name
collision renamed the deleted copy).  Readers still fall back to
``updated_at``/``created_at`` and to the path itself if a sidecar is
missing or unreadable, so manually moved objects remain restorable.

Retention: 30 days by default (``RECYCLE_BIN_RETENTION_DAYS`` env var
overrides it).  The issue asks the admin to confirm the interval, so
it lives in exactly one constant.  Expired items are permanently
removed lazily when the Recycle Bin is listed (issue #26) -- there is
no scheduler in this codebase, so nothing is deleted while the bin is
never opened; "Empty Recycle Bin" removes everything immediately.

This module is deliberately dependency-light: the path/metadata/expiry
helpers are pure stdlib and unit-testable without Flask or Supabase.
Flask is imported lazily inside :func:`register_recycle_bin_routes`,
and every storage call goes through the injected ``get_storage``
callable, so ``app.py`` only needs one import + one register call.
"""

import json
import math
import os
from datetime import datetime, timedelta, timezone

ROOT_TYPES = ("uploaded", "generated_notes", "generated_sample_papers")
DELETED_ROOT = "deleted"
META_DIR = ".meta"
DEFAULT_RETENTION_DAYS = 30
_PLACEHOLDER = ".emptyFolderPlaceholder"


# ---------------------------------------------------------------------------
# Pure helpers: paths, validation, metadata, expiry (no Flask / Supabase)
# ---------------------------------------------------------------------------

def retention_days_from_env(env=None):
    """Retention interval in days; invalid/non-positive values fall back."""
    raw = (env if env is not None else os.environ).get(
        "RECYCLE_BIN_RETENTION_DAYS", ""
    )
    try:
        days = int(str(raw).strip())
    except (TypeError, ValueError):
        return DEFAULT_RETENTION_DAYS
    return days if days > 0 else DEFAULT_RETENTION_DAYS


def _clean_segment(segment):
    """Return the segment if it is a single safe path component, else None."""
    if not isinstance(segment, str):
        return None
    segment = segment.strip()
    if (
        not segment
        or segment in (".", "..", _PLACEHOLDER)
        or "/" in segment
        or "\\" in segment
        or "\x00" in segment
    ):
        return None
    return segment


def _split_path(path):
    """Split a storage key into clean segments, or None if malformed.

    Rejects absolute keys, backslashes, empty segments (``//`` or a
    trailing slash), and ``.``/``..`` traversal segments.
    """
    if not isinstance(path, str):
        return None
    path = path.strip()
    if not path or path.startswith("/") or "\\" in path or "\x00" in path:
        return None
    parts = path.split("/")
    cleaned = [_clean_segment(part) for part in parts]
    if any(part is None for part in cleaned):
        return None
    return cleaned


def parse_original_path(path, username_norm):
    """Validate a live file key owned by ``username_norm``.

    Expected shape: ``<root>/<username_norm>/<folder>/<file>`` with the
    root whitelisted.  Returns a dict or ``None`` when invalid / not
    owned by this user.  This is the ownership check: a caller can
    never delete (or probe) another user's prefix.
    """
    if not username_norm:
        return None
    parts = _split_path(path)
    if parts is None or len(parts) != 4:
        return None
    root_type, owner, folder, file_name = parts
    if root_type not in ROOT_TYPES or owner != username_norm:
        return None
    return {
        "root_type": root_type,
        "username": owner,
        "folder": folder,
        "file_name": file_name,
        "path": "/".join(parts),
    }


def parse_deleted_path(path, username_norm):
    """Validate a Recycle Bin key owned by ``username_norm``.

    Expected shape: ``deleted/<username_norm>/<root>/<folder>/<file>``.
    Sidecar keys under ``.meta`` are intentionally not valid here, so
    restore/permanent-delete can never be aimed at metadata directly.
    """
    if not username_norm:
        return None
    parts = _split_path(path)
    if parts is None or len(parts) != 5:
        return None
    deleted_root, owner, root_type, folder, file_name = parts
    if deleted_root != DELETED_ROOT or owner != username_norm:
        return None
    if root_type not in ROOT_TYPES:
        return None
    return {
        "root_type": root_type,
        "username": owner,
        "folder": folder,
        "file_name": file_name,
        "path": "/".join(parts),
        "original_path": f"{root_type}/{owner}/{folder}/{file_name}",
    }


def deleted_path_for(parsed_original, deleted_file_name=None):
    """Recycle Bin key for a parsed live path (optionally renamed)."""
    name = deleted_file_name or parsed_original["file_name"]
    return (
        f"{DELETED_ROOT}/{parsed_original['username']}/"
        f"{parsed_original['root_type']}/{parsed_original['folder']}/{name}"
    )


def _meta_segment(segment):
    """Percent-encode a segment so "__" only ever means the separator.

    Without this, folder ``a__b`` + file ``c.pdf`` and folder ``a`` +
    file ``b__c.pdf`` would share one sidecar key and clobber each
    other's metadata.
    """
    from urllib.parse import quote

    return quote(segment, safe="").replace("_", "%5F")


def meta_path_for(parsed_deleted):
    """Sidecar key for a parsed deleted path.

    The key is derived deterministically from the deleted key, so a
    reader never has to parse it back -- the JSON content is the
    source of truth for the original location and deletion time.
    """
    return (
        f"{DELETED_ROOT}/{parsed_deleted['username']}/{META_DIR}/"
        f"{parsed_deleted['root_type']}__"
        f"{_meta_segment(parsed_deleted['folder'])}__"
        f"{_meta_segment(parsed_deleted['file_name'])}.json"
    )


def unique_file_name(existing_names, file_name, label=None):
    """First free variant of ``file_name`` given names already present.

    ``label`` inserts a marker before the extension, e.g. restoring
    ``notes.pdf`` over an existing copy yields ``notes (restored).pdf``
    then ``notes (restored 2).pdf``.  Without a label, plain
    ``notes (2).pdf`` numbering is used (deleted-copy collisions).
    """
    existing = set(existing_names or [])
    if file_name not in existing:
        return file_name
    stem, dot, ext = file_name.rpartition(".")
    if not dot or not stem:  # no extension, or a dotfile like ".env"
        stem, ext = file_name, ""
    else:
        ext = dot + ext
    counter = 1
    while True:
        if label:
            suffix = f" ({label})" if counter == 1 else f" ({label} {counter})"
        else:
            counter = max(counter, 2)
            suffix = f" ({counter})"
        candidate = f"{stem}{suffix}{ext}"
        if candidate not in existing:
            return candidate
        counter += 1


def to_iso(dt):
    """Aware datetime -> ISO-8601 UTC string with a ``Z`` suffix."""
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def parse_iso(value):
    """Parse an ISO-8601 string to an aware UTC datetime, or None."""
    if isinstance(value, datetime):
        dt = value
    elif isinstance(value, str) and value.strip():
        text = value.strip()
        if text.endswith(("Z", "z")):
            text = text[:-1] + "+00:00"
        try:
            dt = datetime.fromisoformat(text)
        except ValueError:
            return None
    else:
        return None
    if dt.tzinfo is None:  # treat naive timestamps as UTC
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def build_metadata(parsed_original, deleted_file_name, deleted_at,
                   retention_days=DEFAULT_RETENTION_DAYS):
    """Sidecar dict for a file being moved into the Recycle Bin."""
    expires_at = deleted_at + timedelta(days=retention_days)
    return {
        "original_path": parsed_original["path"],
        "root_type": parsed_original["root_type"],
        "folder": parsed_original["folder"],
        "file_name": parsed_original["file_name"],
        "deleted_file_name": deleted_file_name,
        "deleted_at": to_iso(deleted_at),
        "expires_at": to_iso(expires_at),
        "retention_days": retention_days,
    }


def metadata_to_bytes(metadata):
    return json.dumps(metadata, ensure_ascii=False, sort_keys=True).encode("utf-8")


def metadata_from_bytes(raw):
    """Parse sidecar bytes/str back to a dict, or None if unreadable."""
    try:
        if isinstance(raw, (bytes, bytearray)):
            raw = raw.decode("utf-8")
        data = json.loads(raw)
    except (ValueError, UnicodeDecodeError, TypeError):
        return None
    return data if isinstance(data, dict) else None


def is_expired(deleted_at, now, retention_days=DEFAULT_RETENTION_DAYS):
    """True once ``now`` reaches ``deleted_at + retention_days``."""
    deleted_at = parse_iso(deleted_at)
    now = parse_iso(now)
    if deleted_at is None or now is None:
        return False  # unknown deletion time: never auto-delete
    return now >= deleted_at + timedelta(days=retention_days)


def days_left(deleted_at, now, retention_days=DEFAULT_RETENTION_DAYS):
    """Whole days remaining before permanent deletion (0 when expired)."""
    deleted_at = parse_iso(deleted_at)
    now = parse_iso(now)
    if deleted_at is None or now is None:
        return retention_days
    remaining = (deleted_at + timedelta(days=retention_days) - now).total_seconds()
    if remaining <= 0:
        return 0
    return int(math.ceil(remaining / 86400))


# ---------------------------------------------------------------------------
# Storage helpers (duck-typed: anything with list/move/remove/upload/download)
# ---------------------------------------------------------------------------

def _objects(resp):
    """Normalise a storage.list() response to a list of object dicts."""
    if isinstance(resp, list):
        return [obj for obj in resp if isinstance(obj, dict)]
    if isinstance(resp, dict):
        data = resp.get("data") or []
        return [obj for obj in data if isinstance(obj, dict)]
    return []


def _relative_name(obj, prefix):
    """Object name relative to ``prefix`` (list() names already are)."""
    name = (obj.get("name") or "").strip("/")
    if prefix and name.startswith(prefix):
        name = name[len(prefix):].strip("/")
    return name


def _list_entries(storage, prefix):
    """[(relative_name, object_dict)] under prefix, placeholders removed."""
    entries = []
    for obj in _objects(storage.list(prefix)):
        name = _relative_name(obj, prefix)
        if name and name != _PLACEHOLDER:
            entries.append((name, obj))
    return entries


def _names_in_folder(storage, folder_prefix):
    """Single-segment names directly inside a folder prefix."""
    names = []
    for name, _obj in _list_entries(storage, folder_prefix):
        first = name.split("/", 1)[0]
        if first and first not in names:
            names.append(first)
    return names


def _check_storage_resp(resp, action):
    """Raise RuntimeError when a storage call reports an error dict."""
    if isinstance(resp, dict) and resp.get("error"):
        raise RuntimeError(f"{action} failed: {resp['error']}")
    return resp


def _remove_quietly(storage, keys):
    try:
        storage.remove(list(keys))
    except Exception as exc:  # best-effort cleanup only
        print("RECYCLE BIN cleanup remove failed for", keys, ":", exc)


def _write_metadata(storage, meta_path, metadata):
    # Remove any stale sidecar first: upload() without upsert fails on
    # an existing key, and a stale sidecar must never survive a delete.
    _remove_quietly(storage, [meta_path])
    resp = storage.upload(
        meta_path,
        metadata_to_bytes(metadata),
        {"content-type": "application/json"},
    )
    _check_storage_resp(resp, "metadata upload")


def _read_metadata(storage, meta_path):
    try:
        raw = storage.download(meta_path)
    except Exception:
        return None
    return metadata_from_bytes(raw)



def _enumerate_deleted(storage, username):
    """All deleted files for a user as [(parsed_deleted, object_dict)].

    Walks ``deleted/<user>/<root>/<folder>/`` level by level, which
    matches how storage.list() returns one level at a time.  Entries
    whose names already contain ``folder/file`` (nested listing) are
    accepted too, so either listing behaviour works.  Sidecars under
    ``.meta`` are never returned as items.
    """
    found = {}
    for root_type in ROOT_TYPES:
        root_prefix = f"{DELETED_ROOT}/{username}/{root_type}/"
        for name, obj in _list_entries(storage, root_prefix):
            if "/" in name:
                folder, _, file_name = name.partition("/")
                if "/" in file_name:
                    continue  # deeper nesting is not a supported layout
                candidates = [(folder, file_name, obj)]
            else:
                folder_prefix = f"{root_prefix}{name}/"
                candidates = [
                    (name, entry_name, entry_obj)
                    for entry_name, entry_obj in _list_entries(storage, folder_prefix)
                    if "/" not in entry_name
                ]
            for folder, file_name, file_obj in candidates:
                path = f"{root_prefix}{folder}/{file_name}"
                parsed = parse_deleted_path(path, username)
                if parsed is not None and path not in found:
                    found[path] = (parsed, file_obj)
    return list(found.values())


def _deleted_item(storage, parsed, obj, now, retention_days):
    """API dict for one deleted file, from its sidecar when present."""
    metadata = _read_metadata(storage, meta_path_for(parsed)) or {}
    deleted_at = parse_iso(metadata.get("deleted_at")) or parse_iso(
        obj.get("updated_at") or obj.get("created_at")
    )
    # Trust the sidecar's original location only if it still validates
    # as this user's live path; otherwise rebuild it from the key.
    original = parse_original_path(metadata.get("original_path"),
                                   parsed["username"])
    original_path = original["path"] if original else parsed["original_path"]
    expires_at = (
        deleted_at + timedelta(days=retention_days) if deleted_at else None
    )
    return {
        "name": original["file_name"] if original else parsed["file_name"],
        "deleted_path": parsed["path"],
        "original_path": original_path,
        "root_type": parsed["root_type"],
        "folder": parsed["folder"],
        "size": (obj.get("metadata") or {}).get("size"),
        "deleted_at": to_iso(deleted_at) if deleted_at else None,
        "expires_at": to_iso(expires_at) if expires_at else None,
        "days_left": days_left(deleted_at, now, retention_days),
        "_expired": is_expired(deleted_at, now, retention_days),
        "_meta_path": meta_path_for(parsed),
    }


# ---------------------------------------------------------------------------
# Flask routes (issue #25: Explorer delete; issue #26: Recycle Bin)
# ---------------------------------------------------------------------------

def register_recycle_bin_routes(app, *, get_storage, current_user,
                                normalize_username, supabase_available):
    """Register Recycle Bin endpoints on the Flask ``app``.

    Dependencies are injected from app.py (which owns the Supabase
    client and Flask-Login setup) to avoid a circular import.
    """
    from flask import jsonify, request

    retention_days = retention_days_from_env()

    def _authenticated_username():
        if not current_user.is_authenticated:
            return None
        return normalize_username(current_user.username)

    @app.route("/api/files/delete", methods=["POST"])
    def api_delete_file():
        """Move one Explorer file into the Recycle Bin (issue #25).

        Body: {"path": "<root>/<username>/<folder>/<file>"}
        The file is not destroyed: it lands under
        ``deleted/<username>/<root>/<folder>/`` with a metadata
        sidecar, ready for the Recycle Bin app (issue #26) to list,
        restore, or permanently delete after the retention interval.
        """
        username = _authenticated_username()
        if not username:
            return jsonify(success=False, msg="Not authenticated"), 401
        if not supabase_available():
            return jsonify(success=False, msg="Supabase not configured"), 500

        body = request.get_json(silent=True) or {}
        parsed = parse_original_path(body.get("path") or body.get("full_path"),
                                     username)
        if parsed is None:
            return jsonify(
                success=False,
                msg="Invalid file path",
            ), 400

        try:
            storage = get_storage()

            source_folder = (
                f"{parsed['root_type']}/{username}/{parsed['folder']}/"
            )
            if parsed["file_name"] not in _names_in_folder(storage, source_folder):
                return jsonify(success=False, msg="File not found"), 404

            # A re-uploaded file deleted a second time must not
            # overwrite the copy already sitting in the bin.
            deleted_folder = (
                f"{DELETED_ROOT}/{username}/{parsed['root_type']}/"
                f"{parsed['folder']}/"
            )
            deleted_name = unique_file_name(
                _names_in_folder(storage, deleted_folder), parsed["file_name"]
            )
            deleted_path = deleted_path_for(parsed, deleted_name)
            parsed_deleted = parse_deleted_path(deleted_path, username)
            meta_path = meta_path_for(parsed_deleted)

            deleted_at = datetime.now(timezone.utc)
            metadata = build_metadata(parsed, deleted_name, deleted_at,
                                      retention_days)

            # Sidecar first: if the move then fails we remove the
            # sidecar and the file stays exactly where it was.  If the
            # sidecar cannot be written we abort before touching the
            # file, so a deleted file never loses its deletion time.
            _write_metadata(storage, meta_path, metadata)
            try:
                resp = storage.move(parsed["path"], deleted_path)
                _check_storage_resp(resp, "move to Recycle Bin")
            except Exception:
                _remove_quietly(storage, [meta_path])
                raise

            return jsonify(
                success=True,
                msg="Moved to Recycle Bin",
                deleted_path=deleted_path,
                original_path=parsed["path"],
                deleted_at=metadata["deleted_at"],
                expires_at=metadata["expires_at"],
                retention_days=retention_days,
            )
        except Exception as exc:
            print("DELETE FILE ERROR:", exc)
            return jsonify(
                success=False, msg="Could not move file to Recycle Bin"
            ), 500

    def _parsed_deleted_from_body(username):
        body = request.get_json(silent=True) or {}
        return parse_deleted_path(
            body.get("deleted_path") or body.get("path"), username
        )

    def _deleted_file_exists(storage, parsed):
        folder_prefix = (
            f"{DELETED_ROOT}/{parsed['username']}/{parsed['root_type']}/"
            f"{parsed['folder']}/"
        )
        return parsed["file_name"] in _names_in_folder(storage, folder_prefix)

    @app.route("/api/recycle-bin", methods=["GET"])
    def api_list_recycle_bin():
        """List deleted files; permanently remove expired ones first.

        This lazy cleanup is the retention enforcement: items older
        than ``retention_days`` are removed from Supabase (file +
        sidecar) and excluded from the response, with the count
        reported as ``cleaned_expired``.
        """
        username = _authenticated_username()
        if not username:
            return jsonify(success=False, msg="Not authenticated"), 401
        if not supabase_available():
            return jsonify(success=False, msg="Supabase not configured"), 500
        try:
            storage = get_storage()
            now = datetime.now(timezone.utc)
            items = []
            cleaned_expired = 0
            for parsed, obj in _enumerate_deleted(storage, username):
                item = _deleted_item(storage, parsed, obj, now, retention_days)
                if item["_expired"]:
                    try:
                        storage.remove([item["deleted_path"], item["_meta_path"]])
                        cleaned_expired += 1
                        continue
                    except Exception as exc:
                        # Keep it listed (days_left 0) so the user can
                        # still empty the bin manually.
                        print("RECYCLE BIN expiry cleanup failed:", exc)
                items.append(item)
            for item in items:
                item.pop("_expired", None)
                item.pop("_meta_path", None)
            items.sort(key=lambda i: i["deleted_at"] or "", reverse=True)
            return jsonify(
                success=True,
                items=items,
                retention_days=retention_days,
                cleaned_expired=cleaned_expired,
            )
        except Exception as exc:
            print("LIST RECYCLE BIN ERROR:", exc)
            return jsonify(success=False, msg="Could not load Recycle Bin"), 500

    @app.route("/api/recycle-bin/restore", methods=["POST"])
    def api_restore_recycle_bin_item():
        """Move a deleted file back to its original location.

        Body: {"deleted_path": "deleted/<user>/<root>/<folder>/<file>"}
        If a file with the original name exists again, the restored
        copy is renamed ``name (restored).ext`` instead of
        overwriting it; the response reports the actual path.
        """
        username = _authenticated_username()
        if not username:
            return jsonify(success=False, msg="Not authenticated"), 401
        if not supabase_available():
            return jsonify(success=False, msg="Supabase not configured"), 500
        parsed = _parsed_deleted_from_body(username)
        if parsed is None:
            return jsonify(success=False, msg="Invalid deleted file path"), 400
        try:
            storage = get_storage()
            if not _deleted_file_exists(storage, parsed):
                return jsonify(success=False, msg="Deleted file not found"), 404

            metadata = _read_metadata(storage, meta_path_for(parsed)) or {}
            original = parse_original_path(
                metadata.get("original_path"), username
            ) or parse_original_path(parsed["original_path"], username)

            dest_folder = (
                f"{original['root_type']}/{username}/{original['folder']}/"
            )
            restored_name = unique_file_name(
                _names_in_folder(storage, dest_folder),
                original["file_name"],
                label="restored",
            )
            restored_path = dest_folder + restored_name

            resp = storage.move(parsed["path"], restored_path)
            _check_storage_resp(resp, "restore from Recycle Bin")
            _remove_quietly(storage, [meta_path_for(parsed)])

            return jsonify(
                success=True,
                msg="Restored",
                restored_path=restored_path,
                renamed=restored_name != original["file_name"],
            )
        except Exception as exc:
            print("RESTORE RECYCLE BIN ERROR:", exc)
            return jsonify(success=False, msg="Could not restore file"), 500

    @app.route("/api/recycle-bin/delete-permanent", methods=["POST"])
    def api_delete_recycle_bin_item_permanently():
        """Permanently delete one Recycle Bin item (file + sidecar)."""
        username = _authenticated_username()
        if not username:
            return jsonify(success=False, msg="Not authenticated"), 401
        if not supabase_available():
            return jsonify(success=False, msg="Supabase not configured"), 500
        parsed = _parsed_deleted_from_body(username)
        if parsed is None:
            return jsonify(success=False, msg="Invalid deleted file path"), 400
        try:
            storage = get_storage()
            if not _deleted_file_exists(storage, parsed):
                return jsonify(success=False, msg="Deleted file not found"), 404
            storage.remove([parsed["path"], meta_path_for(parsed)])
            return jsonify(success=True, msg="Permanently deleted")
        except Exception as exc:
            print("PERMANENT DELETE ERROR:", exc)
            return jsonify(
                success=False, msg="Could not permanently delete file"
            ), 500

    @app.route("/api/recycle-bin/empty", methods=["POST"])
    def api_empty_recycle_bin():
        """Permanently delete every Recycle Bin item for this user.

        Removes deleted files, their sidecars, and any orphaned
        sidecars left under ``.meta``.
        """
        username = _authenticated_username()
        if not username:
            return jsonify(success=False, msg="Not authenticated"), 401
        if not supabase_available():
            return jsonify(success=False, msg="Supabase not configured"), 500
        try:
            storage = get_storage()
            keys = []
            removed = 0
            for parsed, _obj in _enumerate_deleted(storage, username):
                keys.append(parsed["path"])
                keys.append(meta_path_for(parsed))
                removed += 1
            meta_prefix = f"{DELETED_ROOT}/{username}/{META_DIR}/"
            for name, _obj in _list_entries(storage, meta_prefix):
                if "/" not in name:
                    key = meta_prefix + name
                    if key not in keys:
                        keys.append(key)
            for start in range(0, len(keys), 100):
                storage.remove(keys[start:start + 100])
            return jsonify(
                success=True,
                msg="Recycle Bin emptied",
                removed=removed,
            )
        except Exception as exc:
            print("EMPTY RECYCLE BIN ERROR:", exc)
            return jsonify(success=False, msg="Could not empty Recycle Bin"), 500
