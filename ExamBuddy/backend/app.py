import os
import random
import time
import re

from flask import Flask, json, request, jsonify, session
from flask_cors import CORS
from flask_mail import Mail, Message
from flask_login import LoginManager, UserMixin, login_user, current_user, logout_user
from werkzeug.security import generate_password_hash, check_password_hash
import dns.resolver

import uuid
from datetime import datetime 

from supabase import create_client, Client
from dotenv import load_dotenv

from rag_local import embed_local, search_faiss, ingest_single_file
from otp_utils import is_otp_expired, otp_matches
from planner_utils import generate_dummy_plan
from username_utils import normalize_username
from langchain_groq import ChatGroq
from langchain_core.messages import HumanMessage, SystemMessage, AIMessage

import io
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor, grey, black

from io import BytesIO
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4
from werkzeug.datastructures import FileStorage
from tempfile import NamedTemporaryFile
from markupsafe import escape

from datetime import datetime, date, timedelta

from pathlib import Path
# Load environment variables from .env file
BASE_DIR = Path(__file__).resolve().parents[1]  # goes to Root/ExamBuddy
ROOT_DIR = BASE_DIR.parent                      # goes to Root/
ENV_PATH = ROOT_DIR / ".env"

load_dotenv(dotenv_path=ENV_PATH)
GROQ_API_KEY = os.getenv("GROQ_API_KEY")


# ---------- Flask setup ----------
app = Flask(__name__)
app.secret_key = os.environ.get("SECRET_KEY", "fallback_dev_key")
CORS(app, supports_credentials=True, resources={r"/api/*": {"origins": "*"}})

app.config['MAIL_SERVER'] = 'smtp.gmail.com'
app.config['MAIL_PORT'] = int(os.getenv('MAIL_PORT', 587))
app.config['MAIL_USE_TLS'] = True
app.config['MAIL_USERNAME'] = os.getenv('MAIL_USERNAME')
app.config['MAIL_PASSWORD'] = os.getenv('MAIL_PASSWORD')
mail = Mail(app)

login_manager = LoginManager()
login_manager.init_app(app)

# ---------- Supabase setup ----------
SUPABASE_URL = os.environ.get("SUPABASE_URL")
SUPABASE_ANON_KEY = os.environ.get("SUPABASE_ANON_KEY")
SUPABASE_SERVICE_ROLE_KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")

if not SUPABASE_URL or not SUPABASE_SERVICE_ROLE_KEY:
    print("WARNING: SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY not set. Supabase server client will not work properly.")

supabase_server: Client | None = None
supabase_anon: Client | None = None

try:
    if SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY:
        # bypasses RLS – full CRUD for trusted backend logic
        supabase_server = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

    if SUPABASE_URL and SUPABASE_ANON_KEY:
        # respects RLS – use when you want policies to apply
        supabase_anon = create_client(SUPABASE_URL, SUPABASE_ANON_KEY)

except Exception as e:
    print("Error creating Supabase clients:", e)
    supabase_server = None
    supabase_anon = None

STORAGE_BUCKET = "user-resources"  # create this in Supabase

# ---------- Helpers ----------
def supabase_available():
    if supabase_server is None:
        print("Supabase client not initialized. Check SUPABASE_URL / SUPABASE_KEY.")
        return False
    return True

def safe_single_row(table_name: str, select_cols: str, **filters):
    """
    Helper to wrap maybe_single().execute() safely.
    Returns (data_dict_or_None, error_or_None).
    """
    if not supabase_available():
        return None, "Supabase not configured"

    try:
        query = supabase_server.table(table_name).select(select_cols)
        for col, val in filters.items():
            query = query.eq(col, val)
        response = query.maybe_single().execute()
    except Exception as e:
        print(f"Supabase query error on table {table_name}:", e)
        return None, str(e)

    # V2 client: response.data and response.error
    data = getattr(response, "data", None)
    error = getattr(response, "error", None)
    if error:
        print(f"Supabase returned error for table {table_name}:", error)
    return data, error

# ---------- User model for Flask-Login ----------
class User(UserMixin):
    def __init__(self, id, username, direct_login):
        self.id = id
        self.username = username
        self.direct_login = direct_login

@login_manager.user_loader
def load_user(user_id):
    data, error = safe_single_row("users", "id, username, direct_login", id=user_id)
    if error:
        return None
    if data:
        return User(data["id"], data["username"], data.get("direct_login", False))
    return None

def ensure_profile_row(user_id, username=None):
    """Insert the user's profiles row if it is missing.

    profiles.id is the users.id, so upserting on id creates the row once
    and never duplicates it. Existing values are left untouched because
    ignore_duplicates keeps the stored row on conflict.
    Returns True when a row is present afterwards.
    """
    if not supabase_available():
        return False
    try:
        supabase_server.table("profiles").upsert(
            {
                "id": str(user_id),
                "full_name": username or "",
                "role": "Student",
                "streak": 0,
                "details": "",
            },
            on_conflict="id",
            ignore_duplicates=True,
        ).execute()
        return True
    except Exception as e:
        print("ENSURE PROFILE ERROR:", e)
        return False


# ---------- Email validation ----------
def is_email_valid(email):
    pattern = r'^[\w\.-]+@[\w\.-]+\.\w+$'
    if not re.match(pattern, email):
        return False, "Invalid email format"

    domain = email.split('@')[1]
    try:
        records = dns.resolver.resolve(domain, 'MX')
        if not records:
            return False, "Email domain does not exist"
    except Exception:
        return False, "Email domain not reachable"

    # Supabase uniqueness check
    data, error = safe_single_row("users", "id", email=email)
    if error:
        return False, "Internal email check error"
    if data:
        return False, "Email already registered"

    return True, "Email is valid and available"

# ---------- OTP ----------
@app.route('/api/send-otp', methods=['POST'])
def api_send_otp():
    try:
        data = request.get_json(force=True, silent=True) or {}
        email = data.get('email')
        if not email:
            return jsonify({"success": False, "msg": "Email is required"}), 400

        valid, message = is_email_valid(email)
        if not valid:
            return jsonify({"success": False, "msg": message})

        otp = str(random.randint(100000, 999999))
        session['otp'] = otp
        session['otp_time'] = time.time()

        msg = Message("Your Exam Buddy OTP", sender=app.config['MAIL_USERNAME'], recipients=[email])
        msg.body = f"Your OTP is: {otp}. It expires in 5 minutes."
        mail.send(msg)
        return jsonify({"success": True, "msg": "OTP sent."})
    except Exception as e:
        print("SEND OTP ERROR:", e)
        return jsonify({"success": False, "msg": "Internal error: " + str(e)}), 500

@app.route('/api/verify-otp', methods=['POST'])
def api_verify_otp():
    data = request.get_json(force=True, silent=True) or {}
    user_otp = data.get('otp')
    stored_otp = session.get('otp')
    stored_time = session.get('otp_time')
    if is_otp_expired(stored_otp, stored_time):
        return jsonify({"success": False, "msg": "OTP expired"})
    if otp_matches(user_otp, stored_otp):
        session.pop('otp', None)
        return jsonify({"success": True, "msg": "OTP verified"})
    return jsonify({"success": False, "msg": "OTP does not match"})

# ---------- Register (no duplicate username or email) ----------
@app.route('/api/register', methods=['POST'])
def api_register():
    try:
        data = request.get_json(force=True, silent=True) or {}
        username = data.get('username', '').strip()
        password = data.get('password')
        confirm_password = data.get('confirmPassword')
        email = data.get('email', '').strip()
        age = data.get('age')
        account_type = data.get('accountType')
        direct_login = data.get('directLogin', False)
        terms_agreed = data.get('termsAgreed', False)

        if not all([username, password, email, terms_agreed]):
            return jsonify({"error": "Missing required fields"}), 400
        if password != confirm_password:
            return jsonify({"error": "Passwords do not match"}), 400

        # Username unique
        user_data, user_err = safe_single_row("users", "id", username=username)
        if user_err:
            return jsonify({"error": "Internal error checking username"}), 500
        if user_data:
            return jsonify({"error": "Username already taken"}), 400

        # Email unique
        valid, msg = is_email_valid(email)
        if not valid:
            return jsonify({"error": msg}), 400

        hashed_password = generate_password_hash(password)

        if not supabase_available():
            return jsonify({"error": "Supabase not configured"}), 500

        insert = supabase_server.table("users").insert({
            "username": username,
            "password_hash": hashed_password,
            "email": email,
            "age": age,
            "account_type": account_type,
            "direct_login": direct_login,
            "terms_agreed": terms_agreed
        }).execute()

        if getattr(insert, "error", None):
            return jsonify({"error": str(insert.error)}), 500

        # Create the matching profiles row (id = users.id, upserted so it
        # can never duplicate). If this fails, GET /api/profile retries it.
        inserted_rows = getattr(insert, "data", None) or []
        if inserted_rows and inserted_rows[0].get("id"):
            ensure_profile_row(inserted_rows[0]["id"], username)

        return jsonify({"success": True, "message": "User registered successfully!"}), 201

    except Exception as e:
        print("REGISTER ERROR:", e)
        return jsonify({"error": str(e)}), 500

# ---------- Login ----------
@app.route('/api/check-login', methods=['POST'])
def check_login():
    data = request.get_json(force=True, silent=True) or {}
    username = data.get('username', '').strip()
    password = data.get('password')

    user_data, user_err = safe_single_row(
        "users",
        "id, username, direct_login, password_hash",
        username=username
    )
    if user_err:
        return jsonify(success=False, hint="internal"), 500

    if not user_data:
        return jsonify(success=False, hint='your pass')

    stored_hash = user_data["password_hash"]
    if not check_password_hash(stored_hash, password):
        return jsonify(success=False, hint='your pass')

    user_obj = User(user_data["id"], user_data["username"], user_data.get("direct_login", False))
    login_user(user_obj)
    return jsonify(success=True)

@app.route("/api/me", methods=["GET"])
def api_me():
    if not current_user.is_authenticated:
        return jsonify({"authenticated": False}), 200

    # current_user.id is Supabase users.id (uuid)
    return jsonify({
        "authenticated": True,
        "id": current_user.id,
        "username": current_user.username,
        "direct_login": getattr(current_user, "direct_login", False)
    }), 200

@app.route('/api/direct-login-status')
def direct_login_status():
    if current_user.is_authenticated:
        data, err = safe_single_row("users", "direct_login", id=current_user.id)
        if err:
            return jsonify({"status": "normal"})
        if data and data.get("direct_login"):
            return jsonify({"status": "direct"})
        return jsonify({"status": "normal"})
    return jsonify({"status": "login"})

@app.route("/api/logout", methods=["POST"])
def api_logout():
    try:
        # End Flask-Login session
        if current_user.is_authenticated:
            logout_user()

        # Clear any OTP / custom data from Flask session
        session_keys = ["otp", "otp_time"]
        for k in session_keys:
            session.pop(k, None)

        # Optionally nuke everything:
        # session.clear()

        return jsonify({"success": True, "msg": "Logged out"}), 200
    except Exception as e:
        print("LOGOUT ERROR:", e)
        return jsonify({"success": False, "msg": "Internal logout error"}), 500

# ---------- Profile APP -------------
@app.route("/api/profile", methods=["GET"])
def api_profile():
    if not current_user.is_authenticated:
        return jsonify(success=False, msg="Not authenticated"), 401

    try:
        # users table: get base info
        user_resp = (
            supabase_server.table("users")
            .select("id, username, email, account_type")
            .eq("id", str(current_user.id))
            .limit(1)
            .execute()
        )
        users_rows = getattr(user_resp, "data", None) or []
        if not users_rows:
            return jsonify(success=False, msg="User not found in users table"), 404

        user_row = users_rows[0]
        user_id = user_row["id"]
        username = user_row.get("username")
        email = user_row.get("email")
        account_type = user_row.get("account_type")

        # Older accounts may have no profiles row yet; insert it once.
        ensure_profile_row(user_id, username)

        # profiles table: matches screenshot columns
        prof_resp = (
            supabase_server.table("profiles")
            .select("full_name, role, streak, last_seen, details")
            .eq("id", str(user_id))
            .limit(1)
            .execute()
        )
        prof_rows = getattr(prof_resp, "data", None) or []
        row = prof_rows[0] if prof_rows else {}

        name = row.get("full_name") or username or "USER"
        role = row.get("role") or "Student"
        streak = row.get("streak") or 0
        last_seen = row.get("last_seen") or ""
        details = row.get("details") or ""

        # completeness is judged on stored values, not display fallbacks
        is_complete = (
            bool((row.get("full_name") or "").strip())
            and bool((row.get("role") or "").strip())
            and bool(details.strip())
        )

        # Progress/activity from data that already exists: chat threads
        # and LLM memories. Failures here must not break the profile.
        chat_threads = None
        memories_count = None
        recent_activity = []
        try:
            threads_resp = (
                supabase_server.table("chat_threads")
                .select("id, title, created_at", count="exact")
                .eq("user_id", str(user_id))
                .order("created_at", desc=True)
                .limit(5)
                .execute()
            )
            chat_threads = getattr(threads_resp, "count", None)
            for t in getattr(threads_resp, "data", None) or []:
                recent_activity.append({
                    "type": "chat",
                    "title": t.get("title") or "Chat",
                    "at": t.get("created_at"),
                })
        except Exception as e:
            print("PROFILE THREADS ERROR:", e)
        try:
            mem_resp = (
                supabase_server.table("memories")
                .select("summary", count="exact")
                .eq("user_id", str(user_id))
                .limit(1)
                .execute()
            )
            memories_count = getattr(mem_resp, "count", None)
        except Exception as e:
            print("PROFILE MEMORIES COUNT ERROR:", e)

        profile = {
            "id": user_id,
            "name": name,
            "username": username or "",
            "role": role,
            "streak": streak,
            "lastSeen": last_seen,
            "details": details,
            "email": email,
            "accountType": account_type or "",
            "isComplete": is_complete,
            "stats": {
                "chatThreads": chat_threads,
                "memories": memories_count,
            },
            "recentActivity": recent_activity,
        }

        return jsonify(success=True, profile=profile)

    except Exception as e:
        print("PROFILE ERROR:", e)
        return jsonify(success=False, msg=str(e)), 500
    
@app.route("/api/profile", methods=["POST"])
def api_profile_update():
    if not current_user.is_authenticated:
        return jsonify(success=False, msg="Not authenticated"), 401

    data = request.get_json(silent=True) or {}
    try:
        user_id = str(current_user.id)

        # Username lives in the users table and must stay unique. It is
        # only changed when explicitly sent, never synced from the name.
        new_username = data.get("username")
        if new_username is not None:
            new_username = str(new_username).strip()
            # Only a changed username is validated, so accounts created
            # before these rules can still save their other details.
            if new_username != current_user.username:
                if not re.fullmatch(r"[A-Za-z0-9_.-]{3,30}", new_username):
                    return jsonify(
                        success=False,
                        msg="Username must be 3-30 characters: letters, numbers, _ . -",
                    ), 400
                taken, taken_err = safe_single_row("users", "id", username=new_username)
                if taken_err:
                    return jsonify(success=False, msg="Could not check username"), 500
                if taken and str(taken.get("id")) != user_id:
                    return jsonify(success=False, msg="Username already taken"), 400
                supabase_server.table("users").update(
                    {"username": new_username}
                ).eq("id", user_id).execute()

        # Profile fields live in the profiles table. Upserting on id
        # inserts the row when it is missing and updates it otherwise,
        # so saving twice never creates a duplicate profile.
        update_fields = {"id": user_id}
        if "name" in data:
            update_fields["full_name"] = str(data.get("name") or "").strip()
        if "role" in data:
            update_fields["role"] = str(data.get("role") or "").strip()
        if "details" in data:
            update_fields["details"] = str(data.get("details") or "").strip()

        if len(update_fields) > 1:
            supabase_server.table("profiles").upsert(
                update_fields, on_conflict="id"
            ).execute()
        else:
            ensure_profile_row(user_id, new_username or current_user.username)

        return jsonify(success=True, username=new_username or current_user.username)

    except Exception as e:
        print("PROFILE UPDATE ERROR:", e)
        return jsonify(success=False, msg=str(e)), 500

@app.route("/api/change-password", methods=["POST"])
def api_change_password():
    """Reset the password of the signed-in account.

    The current password must match the stored hash first; the new one
    follows the same strength rules as registration (Reg.jsx).
    """
    if not current_user.is_authenticated:
        return jsonify(success=False, msg="Not authenticated"), 401

    data = request.get_json(silent=True) or {}
    current_password = data.get("currentPassword") or ""
    new_password = data.get("newPassword") or ""
    confirm_password = data.get("confirmPassword") or ""

    if not current_password or not new_password:
        return jsonify(success=False, msg="Current and new password are required"), 400
    if new_password != confirm_password:
        return jsonify(success=False, msg="New passwords do not match"), 400
    if new_password == current_password:
        return jsonify(success=False, msg="New password must be different"), 400
    strong = (
        len(new_password) >= 8
        and re.search(r"[A-Z]", new_password)
        and re.search(r"[a-z]", new_password)
        and re.search(r"\d", new_password)
        and re.search(r"[!@#$%^&*(),.?\":{}|<>_\-~`[\]\\;/+=]", new_password)
        and not re.search(r"(password|qwerty|1234|prep|prepiq|admin|user)", new_password, re.I)
        and not re.search(r"\s", new_password)
    )
    if not strong:
        return jsonify(
            success=False,
            msg="Password needs 8+ characters with upper, lower, number and symbol, no spaces or common words",
        ), 400

    try:
        user_data, user_err = safe_single_row(
            "users", "id, password_hash", id=str(current_user.id)
        )
        if user_err or not user_data:
            return jsonify(success=False, msg="User not found"), 404
        if not check_password_hash(user_data["password_hash"], current_password):
            return jsonify(success=False, msg="Current password is incorrect"), 400

        supabase_server.table("users").update(
            {"password_hash": generate_password_hash(new_password)}
        ).eq("id", str(current_user.id)).execute()
        return jsonify(success=True, msg="Password updated")
    except Exception as e:
        print("CHANGE PASSWORD ERROR:", e)
        return jsonify(success=False, msg=str(e)), 500

@app.route("/api/delete-account", methods=["POST"])
def api_delete_account():
    if not current_user.is_authenticated:
        return jsonify(success=False, msg="Not authenticated"), 401

    user_id = str(current_user.id)

    try:
        # delete chat messages if not ON DELETE CASCADE from chat_threads
        try:
            supabase_server.table("chat_messages").delete().eq("user_id", user_id).execute()
        except Exception as e:
            print("DELETE chat_messages ERROR (maybe no user_id col):", e)

        # delete chat threads
        try:
            supabase_server.table("chat_threads").delete().eq("user_id", user_id).execute()
        except Exception as e:
            print("DELETE chat_threads ERROR:", e)

        # delete memories
        try:
            supabase_server.table("memories").delete().eq("user_id", user_id).execute()
        except Exception as e:
            print("DELETE memories ERROR:", e)

        # delete profile + user row
        supabase_server.table("profiles").delete().eq("id", user_id).execute()
        supabase_server.table("users").delete().eq("id", user_id).execute()

        # delete storage folders for this username
        if supabase_available():
            storage = supabase_server.storage.from_(STORAGE_BUCKET)
            username_norm = normalize_username(current_user.username)

            def delete_prefix(root_type: str):
                prefix = f"{root_type}/{username_norm}/"
                try:
                    resp = storage.list(prefix)
                    if isinstance(resp, list):
                        objects = resp
                    elif isinstance(resp, dict):
                        objects = resp.get("data", []) or []
                    else:
                        objects = []

                    keys = []
                    for obj in objects:
                        name = obj.get("name", "") or ""
                        if not name:
                            continue
                        # name is relative to prefix, so full key:
                        full_key = prefix + name
                        keys.append(full_key)

                    # delete in batches (Supabase storage.remove accepts list)
                    if keys:
                        print("REMOVING KEYS under", prefix, "=>", keys)
                        storage.remove(keys)
                except Exception as e:
                    print(f"DELETE STORAGE under {prefix} ERROR:", e)

            for root in [
                "uploaded",
                "generated_notes",
                "generated_sample_papers",
            ]:
                delete_prefix(root)

        # flask logout
        logout_user()
        return jsonify(success=True)

    except Exception as e:
        print("DELETE ACCOUNT ERROR:", e)
        return jsonify(success=False, msg=str(e)), 500

@app.route("/api/activity/ping", methods=["POST"])
def api_activity_ping():
    if not current_user.is_authenticated:
        return jsonify(success=False, msg="Not authenticated"), 401

    user_id = str(current_user.id)

    try:
        ensure_profile_row(user_id, current_user.username)
        prof_resp = (
            supabase_server.table("profiles")
            .select("streak, last_seen")
            .eq("id", user_id)
            .limit(1)
            .execute()
        )
        rows = getattr(prof_resp, "data", None) or []
        row = rows[0] if rows else {}
        streak = row.get("streak") or 0
        last_seen = row.get("last_seen")

        today = date.today()
        yesterday = today - timedelta(days=1)

        if last_seen:
            # if last_seen is date or iso string, normalise:
            if isinstance(last_seen, datetime):
                last_date = last_seen.date()
            elif isinstance(last_seen, date):
                last_date = last_seen
            else:
                last_date = date.fromisoformat(str(last_seen)[:10])
            if last_date == today:
                pass
            elif last_date == yesterday:
                streak += 1
            else:
                streak = 1
        else:
            streak = 1

        supabase_server.table("profiles").upsert(
            {"id": user_id, "streak": streak, "last_seen": today.isoformat()},
            on_conflict="id",
        ).execute()

        return jsonify(success=True, streak=streak)

    except Exception as e:
        print("ACTIVITY ERROR:", e)
        return jsonify(success=False, msg=str(e)), 500

@app.route("/api/memories", methods=["GET"])
def api_memories():
    if not current_user.is_authenticated:
        return jsonify(success=False, msg="Not authenticated"), 401

    user_id = str(current_user.id)

    try:
        resp = (
            supabase_server.table("memories")
            .select("summary, created_at")
            .eq("user_id", user_id)
            .order("created_at", desc=True)
            .limit(20)
            .execute()
        )
        rows = getattr(resp, "data", None) or []
        memories = [
            {"summary": r.get("summary", ""), "created_at": r.get("created_at")}
            for r in rows
            if r.get("summary")
        ]
        return jsonify(success=True, memories=memories)
    except Exception as e:
        print("MEMORIES FETCH ERROR:", e)
        return jsonify(success=False, msg=str(e)), 500

@app.route("/api/memories", methods=["DELETE"])
def api_memories_delete():
    """Delete one retained memory, or all of them with {"all": true}.

    Scoped to the signed-in user. Memories are matched by summary text
    because that (with user_id/created_at) is what the table exposes.
    """
    if not current_user.is_authenticated:
        return jsonify(success=False, msg="Not authenticated"), 401

    data = request.get_json(silent=True) or {}
    user_id = str(current_user.id)
    try:
        query = supabase_server.table("memories").delete().eq("user_id", user_id)
        if not data.get("all"):
            summary = str(data.get("summary") or "")
            if not summary.strip():
                return jsonify(success=False, msg="Memory summary is required"), 400
            query = query.eq("summary", summary)
        query.execute()
        return jsonify(success=True)
    except Exception as e:
        print("MEMORIES DELETE ERROR:", e)
        return jsonify(success=False, msg=str(e)), 500

def summarize_thread_for_memory(messages, username: str) -> str:
    """
    messages: list of {role: 'user'|'assistant', content: str}
    Returns a short memory summary about the user and this thread.
    """
    try:
        convo_text = ""
        for m in messages[-40:]:  # last N messages only
            role = m.get("role", "user")
            content = m.get("content", "")
            convo_text += f"{role.upper()}: {content}\n"

        prompt = (
            "You are building long-term memory for an exam-prep assistant.\n"
            "From the following conversation, extract concise facts about the student's goals, "
            "subjects, difficulties, preferences, and any commitments.\n"
            "Write 3-10 bullet-point style sentences. Avoid greetings or chit-chat.\n\n"
            f"Username: {username}\n\n"
            f"Conversation:\n{convo_text}\n"
        )

        msgs = [
            SystemMessage(
                content="You summarize chats into stable user memories for  PrepIQ."
            ),
            HumanMessage(content=prompt),
        ]
        resp = llm.invoke(msgs)
        text = resp.content if hasattr(resp, "content") else str(resp)
        return text.strip()
    except Exception as e:
        print("MEMORY SUMMARY ERROR:", e)
        return ""

# ---------- Upload Docs to Supabase Storage ----------
def normalize_title(t: str) -> str:
    return t.strip().replace(" ", "_")

@app.route("/api/upload-docs", methods=["POST"])
def api_upload_docs():
    if not current_user.is_authenticated:
        return jsonify(success=False, msg="Not authenticated"), 401

    if not supabase_available():
        return jsonify(success=False, msg="Supabase not configured"), 500

    root_type = request.form.get("root_type", "").strip() or "uploaded"
    if root_type not in {"uploaded", "generated_notes", "generated_sample_papers"}:
        return jsonify(success=False, msg="Invalid root_type"), 400

    username_form = request.form.get("username", "").strip()
    title = request.form.get("title", "").strip()
    files = request.files.getlist("files")

    if not username_form or not title or not files:
        return jsonify(success=False, msg="Missing username, title, or files"), 400

    username = normalize_username(current_user.username)
    title_norm = normalize_title(title)

    # uploaded/<user>/<title>/..., generated_notes/<user>/<title>/..., etc.
    base_prefix = f"{root_type}/{username}/{title_norm}/"

    saved_paths = []

    try:
        storage = supabase_server.storage.from_(STORAGE_BUCKET)

        for f in files:
            if not f.filename:
                continue

            filename = os.path.basename(f.filename)
            key = base_prefix + filename

            # delete old version (ignore failure)
            try:
                storage.remove(key)   # if this errors, print and continue
            except Exception as e:
                print("DELETE BEFORE REPLACE ERROR for", key, ":", e)
                
            file_bytes = f.read()
            print("UPLOADING", key, "size:", len(file_bytes))

            resp = storage.upload(
                key,
                file_bytes,
                {"content-type": f.mimetype or "application/octet-stream"},
            )
            print("UPLOAD RESP for", key, "=>", resp)

            if isinstance(resp, dict) and resp.get("error"):
                return jsonify(success=False, msg=str(resp["error"])), 500

            saved_paths.append(key)

            # ingest into embeddings
            try:
                ingest_single_file(
                    username=username,
                    title=title_norm,
                    path_in_bucket=key,
                )
            except Exception as e:
                print("INGEST ERROR for", key, ":", e)

        if not saved_paths:
            return jsonify(success=False, msg="No valid files uploaded"), 400

        return jsonify(success=True, paths=saved_paths)
    except Exception as e:
        print("UPLOAD DOCS ERROR:", e)
        return jsonify(success=False, msg=str(e)), 500
    
@app.route("/api/list-root-folders", methods=["GET"])
def api_list_root_folders():
    if not current_user.is_authenticated:
        return jsonify(success=False, msg="Not authenticated"), 401

    root_type = request.args.get("root_type", "").strip()
    if root_type not in {"uploaded", "generated_notes", "generated_sample_papers"}:
        return jsonify(success=False, msg="Invalid root_type"), 400

    if not supabase_available():
        return jsonify(success=False, msg="Supabase not configured"), 500

    username = normalize_username(current_user.username)
    prefix = f"{root_type}/{username}/"     # e.g. "uploaded/Eshita_Badhe/"

    # IMPORTANT: pass prefix to list; returned "name" will be RELATIVE
    resp = supabase_server.storage.from_(STORAGE_BUCKET).list(prefix)

    if isinstance(resp, list):
        objects = resp
    elif isinstance(resp, dict):
        objects = resp.get("data", []) or []
    else:
        objects = []

    print("ROOT TYPE:", root_type)
    print("PREFIX USED:", prefix)
    print("RAW RESP:", resp)
    for o in objects:
        print("OBJ NAME:", o.get("name"))

    folders = set()
    for obj in objects:
        # For prefix listing, 'name' is like "Cyber_Security/CHAPTER 5.pdf"
        name = obj.get("name", "") or ""
        rest = name  # already relative to prefix
        if not rest:
            continue

        folder_name = rest.split("/", 1)[0]   # "Cyber_Security"
        if folder_name:
            folders.add(folder_name)

    return jsonify(success=True, folders=sorted(folders))

@app.route("/api/list-root-folder-files", methods=["GET"])
def api_list_root_folder_files():
    if not current_user.is_authenticated:
        return jsonify(success=False, msg="Not authenticated"), 401

    root_type = request.args.get("root_type", "").strip()
    folder = request.args.get("folder", "").strip()   # e.g. "Cyber_Security"

    if root_type not in {"uploaded", "generated_notes", "generated_sample_papers"}:
        return jsonify(success=False, msg="Invalid root_type"), 400
    if not folder:
        return jsonify(success=False, msg="Missing folder"), 400

    if not supabase_available():
        return jsonify(success=False, msg="Supabase not configured"), 500

    username = normalize_username(current_user.username)
    prefix = f"{root_type}/{username}/{folder}/"      # e.g. uploaded/Eshita_Badhe/Cyber_Security/

    resp = supabase_server.storage.from_(STORAGE_BUCKET).list(prefix)

    if isinstance(resp, list):
        objects = resp
    elif isinstance(resp, dict):
        objects = resp.get("data", []) or []
    else:
        objects = []

    files = []
    for obj in objects:
        # For prefix listing, 'name' is RELATIVE to prefix, e.g. "CHAPTER 5.pdf"
        name = obj.get("name", "") or ""
        if not name or "/" in name:
            # ignore nested subfolders for now
            continue

        files.append({
            "name": name,
            "full_path": prefix + name,
            "size": (obj.get("metadata") or {}).get("size"),
            "last_modified": obj.get("updated_at") or obj.get("created_at"),
        })

    return jsonify(success=True, files=files)

@app.route("/api/file-url", methods=["GET"])
def api_file_url():
    if not current_user.is_authenticated:
        return jsonify(success=False, msg="Not authenticated"), 401

    key = request.args.get("path", "").strip()
    if not key:
        return jsonify(success=False, msg="Missing path"), 400

    if not supabase_available():
        return jsonify(success=False, msg="Supabase not configured"), 500

    public_url = supabase_server.storage.from_(STORAGE_BUCKET).get_public_url(key)
    if not public_url:
        return jsonify(success=False, msg=f"No public URL for key: {key}"), 404

    return jsonify(success=True, url=public_url)

    stored_hash = user_data["password_hash"]
    if not check_password_hash(stored_hash, password):
        return jsonify(success=False, hint='your pass')

# ---------- Chat Bot ----------
llm = ChatGroq(
    groq_api_key=GROQ_API_KEY,
    model_name="llama-3.3-70b-versatile",
    temperature=0.2,
    max_tokens=4096,
    timeout=60,
)

SYSTEM_PROMPT = (
    "You are  PrepIQ, a helpful exam tutor.\n"
    "You can use the student's uploaded notes (Context) when available.\n"
    "If the answer is not clearly in the context, you may answer from your own knowledge, "
    "but prefer to ground answers in the context when possible."
)

@app.route("/chat", methods=["POST"])
def chat():
    data = request.get_json(silent=True) or {}
    print("Chat request data:", data)
    user_message = data.get("message", "").strip()
    print("User message:", user_message)
    username = data.get("username")
    username = normalize_username(username)
    print("Chat request from user:", username)
    history_payload = data.get("history", [])  # [{role, content}]
    thread_id = data.get("thread_id")  # optional, if you start sending it later
    mode = data.get("mode", "default")  # chat or other modes in future
    topic = data.get("topic")
    extra = data.get("extra", "")
    agentic = bool(data.get("agentic", False))


    # ========== MIND MAP MODE ==========
    if mode == "mindmap":
        if not topic.strip():
            return jsonify({"error": "Topic is required."}), 400

        try:
            print(f"[MINDMAP] Starting generation for topic: {topic}")
            
            # Step 1: Call LLM for JSON tree
            mindmap_tree = call_llm_for_mindmap(topic, extra)
            print(f"[MINDMAP] Tree generated successfully")
            
            # Step 2: Generate PDF bytes
            pdf_bytes = generate_mindmap_pdf_bytes(topic, mindmap_tree)
            print(f"[MINDMAP] PDF generated ({len(pdf_bytes)} bytes)")
            
            # Step 3: Upload to Supabase
            pdf_url = upload_mindmap_to_supabase(username, topic, pdf_bytes)
            print(f"[MINDMAP] Uploaded successfully: {pdf_url}")
            
            return jsonify({
                "success": True,
                "mindmap": mindmap_tree,
                "pdf_url": pdf_url,
            }), 200

        except Exception as e:
            print(f"[MINDMAP FATAL ERROR] {e}")
            import traceback
            traceback.print_exc()
            return jsonify({
                "error": str(e),
                "details": "Check server logs for full error."
            }), 500

    if not user_message:
        return jsonify({"reply": "Please enter a question."}), 400
    if not username:
        return jsonify({"reply": "Username is missing."}), 400

    AUTO_AGENTIC_KEYWORDS = [
        "my progress",
        "what do you know about me",
        "study plan",
        "schedule",
        "timetable",
        "time table",
        "analyze my progress",
    ]

    def looks_agentic(text: str) -> bool:
        t = text.lower()
        return any(k in t for k in AUTO_AGENTIC_KEYWORDS)

    use_agentic = agentic or looks_agentic(user_message)

    if use_agentic and current_user.is_authenticated:
        user_id = str(current_user.id)
        result = run_agentic_flow(
            groq_api_key=GROQ_API_KEY,
            supabase_server=supabase_server,
            supabase_available=supabase_available,
            system_prompt=SYSTEM_PROMPT,
            user_id=user_id,
            username=username,
            message=user_message,
            history=history_payload,
        )
        return jsonify({
            "reply": result["reply"],
            "agent": result.get("agent"),
            "meta": result.get("meta", {}),
        })
    
    memory_summaries = []
    try:
        if current_user.is_authenticated:
            mem_resp = (
                supabase_server.table("memories")
                .select("summary, created_at")
                .eq("user_id", str(current_user.id))
                .order("created_at", desc=True)
                .limit(5)
                .execute()
            )
            mem_rows = getattr(mem_resp, "data", None) or []
            memory_summaries = [m["summary"] for m in mem_rows if m.get("summary")]
    except Exception as e:
        print("MEMORY READ FOR CHAT ERROR:", e)

    memory_block = "\n\n".join(memory_summaries)

    system_text = SYSTEM_PROMPT
    if memory_block:
        system_text += (
            "\n\nHere are some long-term memories about this student. "
            "Use them to personalize answers when relevant:\n"
            f"{memory_block}\n"
        )

    messages = [
        SystemMessage(content=system_text),
        # plus your previous context + user message
    ]

    # Build history for LLM from history_payload
    history_msgs = []
    for h in history_payload:
        role = h.get("role")
        content = h.get("content", "")
        if role == "user":
            history_msgs.append(HumanMessage(content=content))
        elif role == "assistant":
            history_msgs.append(AIMessage(content=content))

    # Your existing embed + retrieve logic (unchanged)
    try:
        q_emb = embed_local([user_message])[0]
    except Exception as e:
        print("embed_local error:", e)
        return jsonify({"reply": "Error embedding your question."}), 500

    try:
        results = search_faiss(username, None, q_emb, top_k=5)
    except Exception as e:
        print("search_faiss error:", e)
        results = []

    context = ""
    if results:
        blocks = []
        for r in results:
            blocks.append(
                f"[{r['folder_title']} / {r['section_title']}] {r['content']}"
            )
        context = "\n\n".join(blocks)

    messages = [SystemMessage(content=SYSTEM_PROMPT)]
    if context:
        messages.append(SystemMessage(content=f"Context:\n{context}"))
    messages.extend(history_msgs)
    messages.append(HumanMessage(content=user_message))

        # After saving current message and AI response to chat_messages

    try:
        if current_user.is_authenticated and thread_id:
            # Fetch recent messages for this thread for summarization
            msg_resp = (
                supabase_server.table("chat_messages")
                .select("role, content, created_at")
                .eq("thread_id", thread_id)
                .order("created_at", asc=True)
                .limit(80)
                .execute()
            )
            msg_rows = getattr(msg_resp, "data", None) or []

            messages_for_summary = [
                {"role": r.get("role", "user"), "content": r.get("content", "")}
                for r in msg_rows
            ]

            if messages_for_summary:
                summary = summarize_thread_for_memory(messages_for_summary, username)
                if summary:
                    supabase_server.table("memories").insert(
                        {
                            "user_id": str(current_user.id),
                            "thread_id": thread_id,
                            "summary": summary,
                        }
                    ).execute()
    except Exception as e:
        print("MEMORY INSERT ERROR:", e)

    # Call Groq LLM
    try:
        resp = llm.invoke(messages)
        answer = resp.content.strip()
    except Exception as e:
        print("Groq LLM error:", e)
        answer = "I had trouble generating an answer. Please try again."
 
    return jsonify({"reply": answer})

from flask import Blueprint
from agentic_core import run_agentic_flow 

@app.route("/api/agentic-chat", methods=["POST"])
def api_agentic_chat():
    data = request.get_json(silent=True) or {}
    message = (data.get("message") or "").strip()
    username = (data.get("username") or "").strip()
    history = data.get("history") or []   # [{role, content}]

    if not message:
        return jsonify({"error": "message required"}), 400
    if not username:
        return jsonify({"error": "username required"}), 400

    user_id = get_user_id_by_username(username)
    if not user_id:
        return jsonify({"error": "unknown user"}), 400

    from agentic_core import run_agentic_flow  # local import to avoid circular issues

    result = run_agentic_flow(user_id=str(user_id), username=username, message=message, history=history)

    return jsonify(result), 200

def get_user_id_by_username(username: str) -> str | None:
    if not username:
        return None

    resp = (
        supabase_server
        .table("users") 
        .select("id")
        .eq("username", username)
        .limit(1)
        .execute()
    )
    rows = resp.data or []
    if not rows:
        return None
    
    print("rows from users:", rows)
    return rows[0]["id"]

# ---------- threads API (Supabase persistence) ----------

@app.route("/api/chat-threads", methods=["GET"])
def list_threads():
    username = request.args.get("username")
    if not username:
        return jsonify({"threads": []}), 200

    user_id = get_user_id_by_username(username)
    if not user_id:
        return jsonify({"threads": []}), 200

    resp = (
        supabase_server
        .table("chat_threads")
        .select("id, title, created_at")
        .eq("user_id", user_id)
        .order("created_at", desc=True)
        .execute()
    )
    threads = resp.data or []

    return jsonify({"threads": [{"id": t["id"], "title": t["title"]} for t in threads]})


@app.route("/api/chat-threads/<thread_id>", methods=["GET"])
def get_thread(thread_id):
    # RLS disabled; user_id already enforced via FK and username→id logic
    resp = (
        supabase_server
        .table("chat_messages")
        .select("role, content, created_at")
        .eq("thread_id", thread_id)
        .order("created_at", desc=False)   # ascending
        .execute()
    )
    backend_msgs = resp.data or []

    messages = []
    for m in backend_msgs:
        from_ = "user" if m.get("role") == "user" else "bot"
        messages.append({
            "from": from_,
            "text": m.get("content", ""),
        })

    return jsonify({"messages": messages})


@app.route("/api/chat-threads", methods=["POST"])
def save_thread():
    data = request.get_json(silent=True) or {}
    username = data.get("username")
    thread_id = data.get("thread_id")
    title = data.get("title") or "New chat"
    frontend_messages = data.get("messages") or []

    if not username:
        return jsonify({"error": "username required"}), 400

    user_id = get_user_id_by_username(username)
    if not user_id:
        return jsonify({"error": "unknown user"}), 400

    # 1) Create thread if new
    if not thread_id:
        thread_id = str(uuid.uuid4())
        supabase_server.table("chat_threads").insert({
            "id": thread_id,
            "user_id": user_id,
            "title": title,
        }).execute()
    else:
        supabase_server.table("chat_threads").update({
            "title": title,
        }).eq("id", thread_id).eq("user_id", user_id).execute()

    # 2) Replace messages for this thread
    supabase_server.table("chat_messages").delete().eq("thread_id", thread_id).execute()

    now = datetime.utcnow().isoformat()

    backend_rows = []
    for m in frontend_messages:
        role = "user" if m.get("from") == "user" else "assistant"
        backend_rows.append({
            "thread_id": thread_id,
            "role": role,
            "content": m.get("text", ""),
            "created_at": now,
        })

    if backend_rows:
        supabase_server.table("chat_messages").insert(backend_rows).execute()

    return jsonify({"thread": {"id": thread_id, "title": title}})


def _owned_thread_user_id(username):
    """Resolve username -> user_id for thread rename/delete, or None."""
    if not username or supabase_server is None:
        return None
    return get_user_id_by_username(username)


@app.route("/api/chat-threads/<thread_id>", methods=["PATCH"])
def rename_thread(thread_id):
    data = request.get_json(silent=True) or {}
    username = data.get("username")
    title = (data.get("title") or "").strip()[:80]

    if not title:
        return jsonify({"error": "title required"}), 400

    user_id = _owned_thread_user_id(username)
    if not user_id:
        return jsonify({"error": "unknown user"}), 400

    resp = (
        supabase_server.table("chat_threads")
        .update({"title": title})
        .eq("id", thread_id)
        .eq("user_id", user_id)
        .execute()
    )
    if not (resp.data or []):
        return jsonify({"error": "thread not found"}), 404

    return jsonify({"thread": {"id": thread_id, "title": title}})


@app.route("/api/chat-threads/<thread_id>", methods=["DELETE"])
def delete_thread(thread_id):
    username = request.args.get("username")

    user_id = _owned_thread_user_id(username)
    if not user_id:
        return jsonify({"error": "unknown user"}), 400

    # Only the owner can delete: verify the thread belongs to this user first.
    resp = (
        supabase_server.table("chat_threads")
        .select("id")
        .eq("id", thread_id)
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    if not (resp.data or []):
        return jsonify({"error": "thread not found"}), 404

    supabase_server.table("chat_messages").delete().eq(
        "thread_id", thread_id
    ).execute()
    supabase_server.table("chat_threads").delete().eq("id", thread_id).eq(
        "user_id", user_id
    ).execute()

    return jsonify({"ok": True})

# ---------- NOTES --------------
@app.route("/api/generate-notes", methods=["POST"])
def api_generate_notes():
    data = request.get_json() or {}

    topic = (data.get("topic") or "").strip()
    note_format = (data.get("note_format") or "detailed").strip()
    custom_prompt = (data.get("custom_prompt") or "").strip()
    username_raw = (data.get("username") or "").strip()

    if not topic or not username_raw:
        return jsonify(success=False, error="Missing topic or username"), 400

    username = normalize_username(username_raw)

    # ---------- 1) RAG QUERY ----------
    try:
        rag_query = f"{topic} {custom_prompt}".strip()
        q_emb = embed_local([rag_query])[0]
        results = search_faiss(username, None, q_emb, top_k=8)
    except Exception as e:
        print("RAG error:", e)
        results = []

    if not results:
        return jsonify(
            success=False,
            error="No relevant uploaded notes found. Please upload notes first."
        ), 400

    context = "\n\n".join(
        f"[{r['folder_title']} / {r['section_title']}] {r['content']}"
        for r in results
    )

    # ---------- 2) STRICT PROMPT ----------
    strict_system_prompt = (
        "You are PrepIQ.\n"
        "You MUST generate notes strictly and ONLY from the provided context.\n"
        "If something is missing, explicitly write: 'Not found in uploaded notes'.\n"
        "Do NOT use outside knowledge."
    )

    format_instruction = build_format_instruction(note_format)

    user_prompt = (
        f"Topic: {topic}\n\n"
        f"Format: {format_instruction}\n\n"
        f"Additional instructions: {custom_prompt}\n"
    )

    messages = [
        SystemMessage(content=strict_system_prompt),
        SystemMessage(content=f"Context:\n{context}"),
        HumanMessage(content=user_prompt),
    ]

    # ---------- 3) LLM ----------
    try:
        resp = llm.invoke(messages)
        raw_notes = resp.content.strip()
    except Exception as e:
        print("LLM error:", e)
        return jsonify(success=False, error="LLM failed"), 500

    if not raw_notes:
        return jsonify(success=False, error="Empty notes generated"), 500

    # ---------- 4) PDF ----------
    pdf_bytes = notes_to_pdf_bytes(topic, note_format, raw_notes)

    tmp = NamedTemporaryFile(delete=False, suffix=".pdf")
    tmp.write(pdf_bytes)
    tmp.flush()

    pdf_file = FileStorage(
        stream=open(tmp.name, "rb"),
        filename=f"{topic.replace(' ', '_')}_{note_format}.pdf",
        content_type="application/pdf",
    )

    # ---------- 5) UPLOAD ----------
    paths = upload_generated_file_to_supabase(
        root_type="generated_notes",
        username=username,
        title=f"{topic}_{note_format}_notes",
        file_obj=pdf_file,
    )

    return jsonify(
        success=True,
        notes=raw_notes,
        pdf_paths=paths,
    )

def build_format_instruction(fmt: str) -> str:
    mapping = {
        "detailed": "Detailed, hierarchical point-wise notes with headings, subheadings, and bullet points.",
        "summarization": "Concise summary capturing key ideas, arguments, formulas, and results.",
        "cheatsheet": "Highly compressed cheat sheet with formulas, definitions, and must-remember facts.",
        "mindmap": "Mind map style: central topic, main branches as headings, sub-branches as nested bullet points.",
        "checklist": "Checklist of most important topics and subtopics with checkboxes syntax.",
        "qa": "Question-and-answer pairs that cover the topic comprehensively.",
        "differentiation": "Side-by-side style explanations of differences between related concepts.",
        "keywords": "List of important keywords with 1–2 line definitions each.",
        "diagrams": "Textual descriptions of diagrams, labeled parts, and how to draw them step by step.",
        "pyqs": "Solved previous year questions with step-by-step solutions.",
        "practice_papers": "Practice question paper: sections, marks, and a variety of question types.",
    }
    return mapping.get(fmt, mapping["detailed"])

def notes_to_pdf_bytes(topic: str, note_format: str, notes: str) -> bytes:
    buf = BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    width, height = A4

    left = 50
    top = height - 50

    # Title
    c.setFont("Helvetica-Bold", 16)
    c.drawString(left, top, f"{topic} ({note_format})")

    text = c.beginText(left, top - 30)
    text.setFont("Helvetica", 11)
    text.setLeading(14)

    for line in notes.splitlines():
        if text.getY() < 60:
            c.drawText(text)
            c.showPage()
            text = c.beginText(left, height - 50)
            text.setFont("Helvetica", 11)
            text.setLeading(14)

        text.textLine(line)

    c.drawText(text)
    c.showPage()
    c.save()
    return buf.getvalue()

def upload_generated_file_to_supabase(root_type: str, username: str, title: str, file_obj):
    if not supabase_available():
        raise RuntimeError("Supabase not configured")

    username_norm = normalize_username(username)
    title_norm = normalize_title(title)

    base_prefix = f"{root_type}/{username_norm}/{title_norm}/"

    storage = supabase_server.storage.from_(STORAGE_BUCKET)

    if not file_obj or not file_obj.filename:
        raise RuntimeError("Invalid file")

    filename = os.path.basename(file_obj.filename)
    key = base_prefix + filename

    try:
        storage.remove(key)
    except Exception:
        pass

    file_bytes = file_obj.read()

    resp = storage.upload(
        key,
        file_bytes,
        {"content-type": file_obj.mimetype or "application/pdf"},
    )

    if isinstance(resp, dict) and resp.get("error"):
        raise RuntimeError(resp["error"])

    try:
        ingest_single_file(
            username=username_norm,
            title=title_norm,
            path_in_bucket=key,
        )
    except Exception as e:
        print("INGEST ERROR:", e)

    return [key]

# ---------- Mind Map ----------
def extract_json_from_response(text: str) -> dict:
    """
    Extract JSON from LLM response, handling code fences and noise.
    Returns dict or raises Exception with detailed error.
    """
    text = text.strip()

    # Remove code fences (``` or ```json)
    text = re.sub(r'^```(?:json)?\s*', '', text, flags=re.MULTILINE)
    text = re.sub(r'\s*```$', '', text, flags=re.MULTILINE)
    text = text.strip()

    # Try to find JSON object in the text (handles trailing text)
    match = re.search(r'\{.*\}', text, re.DOTALL)
    if match:
        json_str = match.group(0)
    else:
        json_str = text

    try:
        data = json.loads(json_str)
        return data
    except json.JSONDecodeError as e:
        print(f"JSON decode error: {e}")
        print(f"Attempted to parse: {json_str[:200]}...")
        raise ValueError(f"Failed to parse JSON from LLM response: {e}")

def build_mindmap_prompt(topic: str, extra: str) -> str:
    """
    Build a crystal-clear prompt for JSON mind map generation.
    """
    prompt = f"""Create a hierarchical mind map for exam preparation on: {topic}

            Return ONLY a valid JSON object (no other text) with this exact structure:
            {{
            "label": "Main Topic Name",
            "children": [
                {{
                "label": "Subtopic 1",
                "children": [
                    {{"label": "Key point 1.1", "children": []}},
                    {{"label": "Key point 1.2", "children": []}}
                ]
                }},
                {{
                "label": "Subtopic 2",
                "children": [
                    {{"label": "Key point 2.1", "children": []}}
                ]
                }}
            ]
            }}

            Guidelines:
            - Each label should be 5-10 words max
            - Go 2-3 levels deep
            - Use clear, exam-focused terminology
            - Return ONLY the JSON, nothing else"""

    if extra:
        prompt += f"Additional instructions: {extra}"

    return prompt

def call_llm_for_mindmap(topic: str, extra: str) -> dict:
    prompt = build_mindmap_prompt(topic, extra)

    try:
        resp = llm.invoke([HumanMessage(content=prompt)])
        raw = resp.content.strip()
        return extract_json_from_response(raw)

    except Exception as e:
        print("MINDMAP ERROR:", e)
        return {
            "label": topic,
            "children": [
                {"label": "Main concepts", "children": []},
                {"label": "Key definitions", "children": []},
                {"label": "Important formulas", "children": []},
            ],
        }

def draw_node(c: canvas.Canvas, node: dict, x: float, y: float,
              indent: float, line_height: float = 18, max_width: float = 500) -> float:
    """
    Recursively draw mind map nodes on PDF canvas.
    """
    label = str(node.get("label", "Untitled"))
    
    # Wrap long labels
    if len(label) > 60:
        label = label[:60] + "..."
    
    # Determine font/indent based on depth
    depth_level = int(indent / 12)
    if depth_level == 0:
        c.setFont("Helvetica-Bold", 12)
        prefix = "●"
    elif depth_level == 1:
        c.setFont("Helvetica-Bold", 11)
        prefix = "◆"
    else:
        c.setFont("Helvetica", 10)
        prefix = "○"
    
    # Draw the node
    c.drawString(x + indent, y, f"{prefix} {label}")
    y -= line_height

    # Process children
    children = node.get("children") or []
    for child in children:
        # Page break if needed
        if y < 60:
            c.showPage()
            y = A4 - 50
            c.setFont("Helvetica", 10)
        
        y = draw_node(c, child, x, y, indent + 20, line_height, max_width)
    
    return y

def generate_mindmap_pdf_bytes(topic: str, mindmap: dict) -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    width, height = A4

    # Title
    c.setFont("Helvetica-Bold", 18)
    c.setFillColor(HexColor("#2563eb"))  # Use HexColor directly
    c.drawString(50, height - 40, f"Mind Map: {topic}")
    
    # Subtitle
    c.setFont("Helvetica", 10)
    c.setFillColor(grey)  # Use grey directly
    c.drawString(50, height - 60, "Exam preparation guide")
    
    # Draw the tree
    c.setFillColor(black)  # Use black directly
    c.setFont("Helvetica", 11)
    y = height - 90
    y = draw_node(c, mindmap, x=50, y=y, indent=0, line_height=18)

    c.showPage()
    c.save()
    buf.seek(0)
    return buf.read()

def upload_mindmap_to_supabase(username: str, topic: str, pdf_bytes: bytes) -> str:
    username = normalize_username(username)
    topic = normalize_title(topic)

    key = f"generated_notes/{username}/{topic}/mindmap.pdf"

    supabase_server.storage.from_(STORAGE_BUCKET).upload(
        path=key,
        file=pdf_bytes,
        file_options={
            "content-type": "application/pdf",
            "upsert": "true",
        },
    )

    return f"{SUPABASE_URL}/storage/v1/object/public/{STORAGE_BUCKET}/{key}"

# ---------- Settings App------------------
# settings_routes.py
from flask import Blueprint
from flask_login import login_required
from werkzeug.utils import secure_filename

settings_bp = Blueprint("settings", __name__, url_prefix="/api/settings")

UPLOAD_DIR = "static/backgrounds"

@settings_bp.route("", methods=["GET"])
@login_required
def get_settings():
    # Example: settings stored on user model
    return jsonify({
        "theme": current_user.theme or "light",
        "background_url": current_user.background_url or ""
    })

@settings_bp.route("/theme", methods=["POST"])
@login_required
def update_theme():
    data = request.get_json() or {}
    theme = data.get("theme", "light")
    if theme not in ["light", "dark"]:
        return jsonify({"error": "invalid theme"}), 400
    current_user.theme = theme
    # db.session.commit()
    return jsonify({"theme": theme})

@settings_bp.route("/background", methods=["POST"])
@login_required
def update_background():
    if "background" not in request.files:
        return jsonify({"error": "no file"}), 400
    f = request.files["background"]
    filename = secure_filename(f.filename)
    os.makedirs(UPLOAD_DIR, exist_ok=True)
    path = os.path.join(UPLOAD_DIR, filename)
    f.save(path)
    url = f"/{path}"
    current_user.background_url = url
    # db.session.commit()
    return jsonify({"background_url": url})

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")

@auth_bp.route("/signout", methods=["POST"])
@login_required
def signout():
    logout_user()
    return jsonify({"success": True})

#--------- FeedBack App -----------
# feedback_routes.py
from flask import Blueprint, request, jsonify
from flask_login import login_required, current_user
from datetime import datetime

feedback_bp = Blueprint("feedback", __name__, url_prefix="/api/feedback")

@feedback_bp.route("", methods=["POST"])
@login_required
def create_feedback():
    data = request.get_json() or {}
    text = data.get("text", "").strip()
    if not text:
        return jsonify({"error": "empty"}), 400

    # Example: persist feedback
    # fb = Feedback(user_id=current_user.id, text=text, created_at=datetime.utcnow())
    # db.session.add(fb); db.session.commit()

    return jsonify({"success": True, "timestamp": datetime.utcnow().isoformat()})

#---------Games App-----------
# games_routes.py
from flask import Blueprint, request, jsonify
from flask_login import login_required, current_user
import random

games_bp = Blueprint("games", __name__, url_prefix="/api/games")

@games_bp.route("/profile", methods=["GET"])
@login_required
def games_profile():
    # Example: compute from DB and feedback
    return jsonify({
        "user_id": current_user.id,
        "level": 3,
        "xp": 1200,
        "preferred_methods": ["quiz", "flashcards", "active_recall"],
        "progress": {"completed_challenges": 42}
    })

@games_bp.route("/leaderboard", methods=["GET"])
@login_required
def leaderboard():
    # Example static data; in real app query aggregated stats
    entries = [
        {"user_id": 1, "username": "Alice", "points": 2500},
        {"user_id": 2, "username": "Bob", "points": 2200},
    ]
    return jsonify({"entries": entries})

@games_bp.route("/challenge", methods=["POST"])
@login_required
def challenge():
    data = request.get_json() or {}
    mode = data.get("mode", "quiz")
    # Use user prefs + feedback-driven rules to generate challenge
    base_prompt = {
        "quiz": "Answer this MCQ about today's topic.",
        "flashcards": "Recall the definition of spaced repetition.",
        "riddles": "Solve this logic riddle related to algorithms.",
        "talks": "Explain this concept in your own words.",
        "active_recall": "Write everything you remember about linked lists.",
    }.get(mode, "Practice a concept in your own words.")
    return jsonify({
        "mode": mode,
        "prompt": base_prompt,
        "difficulty": random.choice(["easy", "medium", "hard"])
    })

#------------Voice Bot--------------
# voicebot_routes.py
from flask import Blueprint, request, jsonify
from flask_login import login_required, current_user
from datetime import datetime

voicebot_bp = Blueprint("voicebot", __name__, url_prefix="/api/voicebot")

@voicebot_bp.route("/message", methods=["POST"])
@login_required
def voicebot_message():
    data = request.get_json() or {}
    content = data.get("content", "")
    history = data.get("history", [])

    # Here you would call your LLM / RAG pipeline
    reply = f"I heard: {content}. Let's keep going with your study plan."

    # Persist context
    # conv = Conversation(user_id=current_user.id, messages=history + [{"role": "assistant", "content": reply}])
    # db.session.add(conv); db.session.commit()

    return jsonify({
        "reply": reply,
        "timestamp": datetime.utcnow().isoformat()
    })

#-------------Planner App------------------
# planner_routes.py
from flask import Blueprint, request, jsonify
from flask_login import login_required, current_user

planner_bp = Blueprint("planner", __name__, url_prefix="/api/planner")

@planner_bp.route("/preferences", methods=["GET"])
@login_required
def get_preferences():
    # Example placeholders
    preferences = {
        "hoursPerDay": 2,
        "focusAreas": ["DSA", "OS"]
    }
    plan = generate_dummy_plan(preferences)
    return jsonify({"preferences": preferences, "plan": plan})

@planner_bp.route("/generate", methods=["POST"])
@login_required
def generate_plan():
    data = request.get_json() or {}
    preferences = data.get("preferences", {})
    plan = generate_dummy_plan(preferences)
    return jsonify({"plan": plan})

@planner_bp.route("/save", methods=["POST"])
@login_required
def save_plan():
    data = request.get_json() or {}
    plan = data.get("plan")
    # Persist plan and sync with calendar
    # db.session.add(...); db.session.commit()
    return jsonify({"success": True})

#----------------News App -----------------
# news_routes.py
from flask import Blueprint, request, jsonify

news_bp = Blueprint("news", __name__, url_prefix="/api/news")

@news_bp.route("", methods=["GET"])
def get_news():
    domain = request.args.get("domain", "ai")
    # Call external news API / your scraper here
    # For now, dummy articles:
    articles = [
        {"id": 1, "title": f"Latest {domain} update 1", "url": "https://example.com/1"},
        {"id": 2, "title": f"Latest {domain} update 2", "url": "https://example.com/2"},
    ]
    return jsonify({"articles": articles})

#-------------- Browser App----------------
# Resource search + SSRF-safe scraping live in browser_sources.py
# (stdlib only). The old stub fetched arbitrary user URLs with
# requests.get (SSRF) and this blueprint was never registered.
from flask import Blueprint, request, jsonify
from browser_sources import (
    BrowserSourceError,
    scrape_url,
    search_resources,
)

browser_bp = Blueprint("browser", __name__, url_prefix="/api/browser")

@browser_bp.route("/search", methods=["GET"])
def browser_search():
    q = request.args.get("q", "")
    try:
        results = search_resources(q)
    except BrowserSourceError as exc:
        return jsonify({"error": str(exc)}), exc.status
    return jsonify({"results": results})

@browser_bp.route("/scrape", methods=["POST"])
def browser_scrape():
    data = request.get_json(silent=True) or {}
    url = data.get("url")
    if not url:
        return jsonify({"error": "url required"}), 400
    try:
        page = scrape_url(url)
    except BrowserSourceError as exc:
        return jsonify({"error": str(exc)}), exc.status
    return jsonify(page)

app.register_blueprint(browser_bp)

#--------------------Note Pad -----------------
# notepad_routes.py
from flask import Blueprint, request, jsonify, send_file
from flask_login import login_required, current_user
from io import BytesIO
import json

notepad_bp = Blueprint("notepad", __name__, url_prefix="/api/notepad")

@notepad_bp.route("", methods=["GET"])
@login_required
def get_note():
    # Example: load from user profile / notes table
    note = {
        "content": "",
        "style": {"color": "#000000", "fontFamily": "Arial", "fontSize": 16},
    }
    return jsonify(note)

@notepad_bp.route("", methods=["POST"])
@login_required
def save_note():
    data = request.get_json() or {}
    content = data.get("content", "")
    style = data.get("style", {})
    # Save to DB
    # note = Note(user_id=current_user.id, content=content, style=json.dumps(style))
    # db.session.add(note); db.session.commit()
    return jsonify({"success": True})

@notepad_bp.route("/download", methods=["GET"])
@login_required
def download_note():
    # Load content from DB; placeholder:
    content = "Your note content here"
    buf = BytesIO()
    buf.write(content.encode("utf-8"))
    buf.seek(0)
    return send_file(
        buf,
        as_attachment=True,
        download_name="note.txt",
        mimetype="text/plain"
    )

# Games
def get_topic_chunks(username: str, topic: str, top_k=12):
    q_emb = embed_local([topic])[0]
    results = search_faiss(username, None, q_emb, top_k=top_k)

    if not results:
        return []

    return [
        {
            "text": r["content"],
            "section": r["section_title"],
            "folder": r["folder_title"],
        }
        for r in results
    ]

def generate_game_content(game_type: str, topic: str, chunks: list):
    context = "\n\n".join(c["text"] for c in chunks[:8])

    PROMPTS = {
        "quiz": """
Generate EXACTLY 6 multiple-choice questions strictly from the context.

Rules:
- Use ONLY the context
- 4 options per question
- correctIndex must be 0–3
- No markdown
- No explanations outside JSON

Return ONLY valid JSON:

[
  {
    "question": "string",
    "options": ["string","string","string","string"],
    "correctIndex": 0,
    "explanation": "string"
  }
]
""",

        "flashcards": """
Generate multiple flashcards strictly from the context.

Return ONLY valid JSON:

[
  { "front": "string", "back": "string" }
]
""",

        "riddles": """
Generate multiple riddles strictly from the context.

Return ONLY valid JSON:

[
  { "prompt": "string", "answer": "string" }
]
""",

        "recall": """
Generate multiple active recall prompts strictly from the context.

Return ONLY valid JSON:

[
  { "question": "string", "hint": "string" }
]
""",

        "mystery": """
Generate multiple scenario-based cases strictly from the context.

Return ONLY valid JSON:

[
  {
    "scenario": "string",
    "question": "string",
    "solution": "string"
  }
]
"""
    }

    msgs = [
        SystemMessage(content="You generate educational games strictly from provided context."),
        SystemMessage(content=f"Context:\n{context}"),
        HumanMessage(content=PROMPTS[game_type]),
    ]

    resp = llm.invoke(msgs)
    return safe_json_loads(resp.content)

@app.route("/api/games/generate", methods=["POST"])
def generate_game():
    data = request.get_json(silent=True) or {}

    username = normalize_username(data.get("username")) if isinstance(data.get("username"), str) else None
    topic = data.get("topic").strip() if isinstance(data.get("topic"), str) else ""
    game_type = data.get("game_type").strip() if isinstance(data.get("game_type"), str) else ""

    if not username:
        return jsonify(error="Username missing"), 400
    if not topic or not game_type:
        return jsonify(error="Topic or game type missing"), 400
    if game_type not in ("quiz", "flashcards", "riddles", "recall", "mystery"):
        return jsonify(error="Unsupported game type"), 400

    chunks = get_topic_chunks(username, topic)
    if not chunks:
        return jsonify(error="No uploaded notes found"), 400

    try:
        content = generate_game_content(game_type, topic, chunks)
    except Exception as e:
        print("❌ GAME GENERATION ERROR:", e)
        return jsonify(error="Failed to generate game"), 500

    if not isinstance(content, list) or not content:
        return jsonify(error="Failed to generate game"), 502

    return jsonify(success=True, content=content), 200

@app.route("/api/games/submit", methods=["POST"])
def submit_game():
    data = request.get_json(silent=True) or {}

    username = normalize_username(data.get("username")) if isinstance(data.get("username"), str) else None
    game_type = data.get("game_type").strip() if isinstance(data.get("game_type"), str) else ""
    topic = data.get("topic").strip() if isinstance(data.get("topic"), str) else ""
    score = data.get("score")

    if not username or not game_type or not topic:
        return jsonify(error="Username, game type and topic are required"), 400
    if score is not None and (isinstance(score, bool) or not isinstance(score, (int, float))):
        return jsonify(error="Score must be a number"), 400

    user_id = get_user_id_by_username(username)
    if not user_id:
        return jsonify(error="User not found"), 404

    supabase_server.table("game_sessions").insert({
        "user_id": user_id,
        "game_type": game_type,
        "topic": topic,
        "title": data.get("title"),
        "score": score,
    }).execute()

    return jsonify(success=True)

def safe_json_loads(text):
    if not text or not text.strip():
        raise ValueError("Empty LLM response")

    # Try direct JSON
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass

    # Try extracting JSON block from markdown
    match = re.search(r"\{[\s\S]*\}|\[[\s\S]*\]", text)
    if match:
        return json.loads(match.group())

    raise ValueError("LLM response is not valid JSON")

@app.route("/api/games/history")
def game_history():
    username = request.args.get("username")
    if not username:
        return jsonify([])

    user_id = get_user_id_by_username(username)
    if not user_id:
        return jsonify([])

    res = (
        supabase_server
        .table("game_sessions")
        .select("*")
        .eq("user_id", user_id)
        .order("created_at", desc=True)
        .limit(20)
        .execute()
    )

    return jsonify(res.data or [])

if __name__ == "__main__":
    app.run(debug=True)
