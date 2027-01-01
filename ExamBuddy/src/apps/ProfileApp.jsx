// src/apps/ProfileApp.jsx
import React, { useState, useEffect, useCallback } from "react";
import userImg from "../assets/user.png";

const API = "http://localhost:5000";

function formatDate(value) {
  if (!value) return "Not recorded yet";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString();
}

export default function ProfileApp() {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [section, setSection] = useState(""); // edit | password | progress | memory
  const [profileForm, setProfileForm] = useState({
    name: "",
    username: "",
    role: "",
    details: "",
  });
  const [savingProfile, setSavingProfile] = useState(false);

  const [passwordForm, setPasswordForm] = useState({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });
  const [savingPassword, setSavingPassword] = useState(false);

  const [memories, setMemories] = useState([]);
  const [memoriesLoading, setMemoriesLoading] = useState(false);
  const [deletingMemory, setDeletingMemory] = useState("");

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      // Record today's activity first so streak / last-seen are current.
      // A ping failure (e.g. not signed in) must not block the profile.
      await fetch(`${API}/api/activity/ping`, {
        method: "POST",
        credentials: "include",
      }).catch(() => null);

      const res = await fetch(`${API}/api/profile`, {
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!data.success) {
        setUser(null);
        setError(
          res.status === 401
            ? "Please sign in to view your profile."
            : data.msg || "Failed to load profile"
        );
        return;
      }
      setUser(data.profile);
      setProfileForm({
        name: data.profile.name || "",
        username: data.profile.username || "",
        role: data.profile.role || "",
        details: data.profile.details || "",
      });
    } catch (e) {
      setUser(null);
      setError("Network error: " + e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  const loadMemories = useCallback(async () => {
    setMemoriesLoading(true);
    try {
      const res = await fetch(`${API}/api/memories`, {
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!data.success) {
        setNotice(data.msg || "Failed to load memories");
        setMemories([]);
        return;
      }
      // Backend returns {summary, created_at}; tolerate plain strings too.
      setMemories(
        (data.memories || []).map((m) =>
          typeof m === "string" ? { summary: m, created_at: null } : m
        )
      );
    } catch (e) {
      setNotice("Network error: " + e.message);
    } finally {
      setMemoriesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (section === "memory") loadMemories();
  }, [section, loadMemories]);

  async function saveProfile() {
    setSavingProfile(true);
    setNotice("");
    try {
      const res = await fetch(`${API}/api/profile`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(profileForm),
      });
      const data = await res.json().catch(() => ({}));
      if (!data.success) {
        setNotice(data.msg || "Failed to update profile");
        return;
      }
      setNotice("Profile updated.");
      await loadProfile();
    } catch (err) {
      setNotice("Network error: " + err.message);
    } finally {
      setSavingProfile(false);
    }
  }

  async function changePassword() {
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      setNotice("New passwords do not match.");
      return;
    }
    setSavingPassword(true);
    setNotice("");
    try {
      const res = await fetch(`${API}/api/change-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(passwordForm),
      });
      const data = await res.json().catch(() => ({}));
      if (!data.success) {
        setNotice(data.msg || "Failed to update password");
        return;
      }
      setPasswordForm({
        currentPassword: "",
        newPassword: "",
        confirmPassword: "",
      });
      setNotice("Password updated. Use the new password next time you sign in.");
    } catch (err) {
      setNotice("Network error: " + err.message);
    } finally {
      setSavingPassword(false);
    }
  }

  async function deleteMemory(summary) {
    setDeletingMemory(summary || "__all__");
    setNotice("");
    try {
      const res = await fetch(`${API}/api/memories`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(summary ? { summary } : { all: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!data.success) {
        setNotice(data.msg || "Failed to delete memory");
        return;
      }
      setMemories((prev) =>
        summary ? prev.filter((m) => m.summary !== summary) : []
      );
      setNotice(summary ? "Memory deleted." : "All memories cleared.");
      loadProfile();
    } catch (err) {
      setNotice("Network error: " + err.message);
    } finally {
      setDeletingMemory("");
    }
  }

  async function handleDeleteAccount() {
    const ok = window.confirm(
      "This will permanently delete your account, chats, and profile. Continue?"
    );
    if (!ok) return;
    try {
      const res = await fetch(`${API}/api/delete-account`, {
        method: "POST",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (data.success) {
        alert("Account deleted. You will be logged out.");
        window.location.href = "/";
      } else {
        setNotice(data.msg || "Failed to delete account");
      }
    } catch (err) {
      setNotice("Network error: " + err.message);
    }
  }

  if (loading) return <div style={{ padding: 16 }}>Loading user profile...</div>;

  if (!user) {
    return (
      <div style={{ padding: 16, fontSize: 12 }}>
        <p>Unable to load profile. {error}</p>
        <button className="action-btn" onClick={loadProfile}>
          ↻ Retry
        </button>
      </div>
    );
  }

  const stats = user.stats || {};
  const recentActivity = user.recentActivity || [];
  const toggle = (name) => setSection((s) => (s === name ? "" : name));
  const field = (label, key, type = "text") => (
    <div className="form-group" style={{ marginBottom: 8 }}>
      <label style={{ display: "block", marginBottom: 4 }}>{label}</label>
      <input
        style={{ width: "100%" }}
        type={type}
        value={profileForm[key]}
        onChange={(e) =>
          setProfileForm((f) => ({ ...f, [key]: e.target.value }))
        }
      />
    </div>
  );
  const passwordField = (label, key) => (
    <div className="form-group" style={{ marginBottom: 8 }}>
      <label style={{ display: "block", marginBottom: 4 }}>{label}</label>
      <input
        style={{ width: "100%" }}
        type="password"
        autoComplete={key === "currentPassword" ? "current-password" : "new-password"}
        value={passwordForm[key]}
        onChange={(e) =>
          setPasswordForm((f) => ({ ...f, [key]: e.target.value }))
        }
      />
    </div>
  );

  return (
    <div
      className="profile-dashboard"
      style={{ overflowY: "auto", paddingRight: 4 }}
    >
      {/* Header with account details */}
      <div className="profile-header">
        <img
          src={userImg}
          alt="User"
          width={200}
          height={200}
          className="profile-pic"
          onError={(e) => (e.currentTarget.style.display = "none")}
        />
        <div style={{ fontSize: 12 }}>
          <h3 style={{ margin: "0 0 4px 0" }}>{user.name}</h3>
          {user.username && <div style={{ color: "#666" }}>@{user.username}</div>}
          <div style={{ color: "#666" }}>{user.role}</div>
          {user.details && <div style={{ color: "#2f6ab8" }}>{user.details}</div>}
          {user.email && <div style={{ color: "#666" }}>{user.email}</div>}
          {user.accountType && (
            <div style={{ color: "#666" }}>Account: {user.accountType}</div>
          )}
          <div style={{ color: "#888", fontSize: 11, marginTop: 4 }}>
            Last seen: {formatDate(user.lastSeen)}
          </div>
        </div>
      </div>

      {notice && (
        <div style={{ fontSize: 12, color: "#2f6ab8" }}>{notice}</div>
      )}

      {/* Dashboard grid: real values from the backend */}
      <div className="stats-grid">
        <div className="stat-card">
          <div style={{ fontSize: 11, color: "#666" }}>CURRENT STREAK</div>
          <div className="stat-val">🔥 {user.streak || 0} Days</div>
        </div>
        <div className="stat-card">
          <div style={{ fontSize: 11, color: "#666" }}>PROFILE</div>
          <div
            className="stat-val"
            style={{ color: user.isComplete ? "green" : "#c47f00" }}
          >
            {user.isComplete ? "Complete" : "Incomplete"}
          </div>
        </div>
        <div className="stat-card">
          <div style={{ fontSize: 11, color: "#666" }}>CHAT THREADS</div>
          <div className="stat-val">
            {stats.chatThreads == null ? "—" : stats.chatThreads}
          </div>
        </div>
        <div className="stat-card">
          <div style={{ fontSize: 11, color: "#666" }}>MEMORIES</div>
          <div className="stat-val">
            {stats.memories == null ? "—" : stats.memories}
          </div>
        </div>
      </div>

      {/* Actions */}
      <div>
        <button className="action-btn" onClick={() => toggle("edit")}>
          ✏️ {user.isComplete ? "Edit Profile" : "Complete your Profile"}
        </button>
        <button className="action-btn" onClick={() => toggle("password")}>
          🔑 Change / Reset Password
        </button>
        <button className="action-btn" onClick={() => toggle("progress")}>
          📊 Progress &amp; Activity
        </button>
        <button
          className="action-btn"
          style={{ borderLeft: "4px solid gold" }}
          onClick={() => toggle("memory")}
        >
          🧠 {section === "memory" ? "Hide Memory" : "View Memory Bank"}
        </button>
      </div>

      {section === "edit" && (
        <div style={{ fontSize: 12 }}>
          <h3 style={{ marginTop: 0 }}>Profile details</h3>
          {field("Full Name", "name")}
          {field("Username", "username")}
          {field("Role", "role")}
          {field("Details / Tagline", "details")}
          <button
            className="action-btn"
            disabled={savingProfile}
            onClick={saveProfile}
          >
            {savingProfile ? "Saving..." : "💾 Save"}
          </button>
        </div>
      )}

      {section === "password" && (
        <div style={{ fontSize: 12 }}>
          <h3 style={{ marginTop: 0 }}>Change / reset password</h3>
          <p style={{ color: "#666" }}>
            Enter your current password, then a new one (8+ characters with
            upper, lower, number and symbol, no spaces or common words).
          </p>
          {passwordField("Current Password", "currentPassword")}
          {passwordField("New Password", "newPassword")}
          {passwordField("Confirm New Password", "confirmPassword")}
          <button
            className="action-btn"
            disabled={savingPassword}
            onClick={changePassword}
          >
            {savingPassword ? "Updating..." : "🔑 Update Password"}
          </button>
        </div>
      )}

      {section === "progress" && (
        <div style={{ fontSize: 12 }}>
          <h3 style={{ marginTop: 0 }}>Progress &amp; activity</h3>
          <ul style={{ paddingLeft: 18, marginTop: 0 }}>
            <li>Current streak: {user.streak || 0} day(s)</li>
            <li>Last seen: {formatDate(user.lastSeen)}</li>
            <li>
              Chat threads:{" "}
              {stats.chatThreads == null ? "not available" : stats.chatThreads}
            </li>
            <li>
              Retained memories:{" "}
              {stats.memories == null ? "not available" : stats.memories}
            </li>
          </ul>
          <h4 style={{ marginBottom: 6 }}>Recent activity</h4>
          {recentActivity.length === 0 ? (
            <p style={{ color: "#666" }}>
              No chat activity yet. Start a chat and it will show up here.
            </p>
          ) : (
            <ul style={{ paddingLeft: 18, marginTop: 0 }}>
              {recentActivity.map((a, i) => (
                <li key={i}>
                  💬 {a.title}
                  {a.at ? ` — ${formatDate(a.at)}` : ""}
                </li>
              ))}
            </ul>
          )}
          <button className="action-btn" onClick={loadProfile}>
            ↻ Refresh
          </button>
        </div>
      )}

      {section === "memory" && (
        <div style={{ fontSize: 12 }}>
          <h3 style={{ marginTop: 0 }}>Memory bank</h3>
          <p style={{ color: "#666" }}>
            What the assistant remembers about you from your chats. Delete
            anything you do not want it to keep.
          </p>
          {memoriesLoading ? (
            <p>Loading memories...</p>
          ) : memories.length === 0 ? (
            <p style={{ color: "#666" }}>No memories stored yet.</p>
          ) : (
            <>
              {memories.map((m, i) => (
                <div
                  key={i}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 8,
                    marginBottom: 8,
                  }}
                >
                  <span>
                    • {m.summary}
                    {m.created_at && (
                      <span style={{ color: "#888", fontSize: 11 }}>
                        {" "}
                        ({formatDate(m.created_at)})
                      </span>
                    )}
                  </span>
                  <button
                    disabled={deletingMemory === m.summary}
                    onClick={() => deleteMemory(m.summary)}
                  >
                    Delete
                  </button>
                </div>
              ))}
              <button
                className="action-btn"
                style={{ borderLeft: "4px solid red" }}
                disabled={deletingMemory !== ""}
                onClick={() => {
                  if (window.confirm("Delete all retained memories?")) {
                    deleteMemory("");
                  }
                }}
              >
                🗑 Clear all memories
              </button>
            </>
          )}
        </div>
      )}

      <button
        className="action-btn"
        style={{ borderLeft: "4px solid red", marginTop: 8 }}
        onClick={handleDeleteAccount}
      >
        ⚠️ Delete Account
      </button>
    </div>
  );
}
