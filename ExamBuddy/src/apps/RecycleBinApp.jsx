// src/apps/RecycleBinApp.jsx
import React, { useEffect, useState } from "react";

const ROOT_LABELS = {
  uploaded: "Uploaded",
  generated_notes: "Generated Notes",
  generated_sample_papers: "Sample Papers",
};

function formatDate(iso) {
  if (!iso) return "Unknown date";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

export default function RecycleBinApp() {
  const [items, setItems] = useState([]);
  const [retentionDays, setRetentionDays] = useState(30);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busyPath, setBusyPath] = useState(null);
  const [confirming, setConfirming] = useState(null); // deleted_path | "empty"

  useEffect(() => {
    loadItems();
  }, []);

  async function loadItems() {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("http://localhost:5000/api/recycle-bin", {
        credentials: "include",
      });
      const data = await res.json();
      if (!data.success) {
        setError(data.msg || "Failed to load Recycle Bin");
        setItems([]);
      } else {
        setItems(data.items || []);
        if (data.retention_days) setRetentionDays(data.retention_days);
        if (data.cleaned_expired > 0) {
          setStatus(
            `${data.cleaned_expired} expired item(s) were permanently deleted.`
          );
        }
      }
    } catch (e) {
      setError("Network error: " + e.message);
    } finally {
      setLoading(false);
    }
  }

  async function postAction(url, body) {
    const res = await fetch(url, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {}),
    });
    return res.json();
  }

  async function restoreItem(item) {
    setBusyPath(item.deleted_path);
    setError("");
    setStatus("");
    try {
      const data = await postAction(
        "http://localhost:5000/api/recycle-bin/restore",
        { deleted_path: item.deleted_path }
      );
      if (!data.success) {
        setError(data.msg || "Failed to restore file");
      } else {
        setItems((prev) =>
          prev.filter((i) => i.deleted_path !== item.deleted_path)
        );
        setStatus(
          data.renamed
            ? `Restored "${item.name}" as a renamed copy because a file with that name already exists in ${item.folder}.`
            : `Restored "${item.name}" to ${ROOT_LABELS[item.root_type] || item.root_type} / ${item.folder}.`
        );
      }
    } catch (e) {
      setError("Network error: " + e.message);
    } finally {
      setBusyPath(null);
    }
  }

  async function deletePermanently(item) {
    setBusyPath(item.deleted_path);
    setError("");
    setStatus("");
    try {
      const data = await postAction(
        "http://localhost:5000/api/recycle-bin/delete-permanent",
        { deleted_path: item.deleted_path }
      );
      if (!data.success) {
        setError(data.msg || "Failed to permanently delete file");
      } else {
        setItems((prev) =>
          prev.filter((i) => i.deleted_path !== item.deleted_path)
        );
        setStatus(`Permanently deleted "${item.name}".`);
      }
    } catch (e) {
      setError("Network error: " + e.message);
    } finally {
      setBusyPath(null);
      setConfirming(null);
    }
  }

  async function emptyBin() {
    setBusyPath("empty");
    setError("");
    setStatus("");
    try {
      const data = await postAction(
        "http://localhost:5000/api/recycle-bin/empty",
        {}
      );
      if (!data.success) {
        setError(data.msg || "Failed to empty Recycle Bin");
      } else {
        setItems([]);
        setStatus(
          `Recycle Bin emptied. ${data.removed || 0} item(s) permanently deleted.`
        );
      }
    } catch (e) {
      setError("Network error: " + e.message);
    } finally {
      setBusyPath(null);
      setConfirming(null);
    }
  }

  return (
    <div style={{ display: "flex", height: "100%", fontSize: 13 }}>
      {/* Sidebar, matching Explorer's root column */}
      <div
        style={{
          width: 180,
          borderRight: "1px solid #ddd",
          padding: 8,
          overflowY: "auto",
        }}
      >
        <div
          style={{
            padding: "6px 8px",
            borderRadius: 4,
            background: "rgba(50,120,220,0.15)",
          }}
        >
          🗑️ Recycle Bin
        </div>
        <div style={{ color: "#666", marginTop: 8, padding: "0 8px" }}>
          Deleted files are kept for {retentionDays} days, then permanently
          deleted.
        </div>
      </div>

      {/* Deleted items */}
      <div style={{ flex: 1, padding: 8, overflowY: "auto" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            marginBottom: 6,
          }}
        >
          <span style={{ fontWeight: "bold", flex: 1 }}>
            Deleted files{items.length > 0 ? ` (${items.length})` : ""}
          </span>
          <button
            type="button"
            onClick={loadItems}
            disabled={loading}
            style={{ cursor: "pointer", fontSize: 12 }}
          >
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setConfirming("empty")}
            disabled={loading || items.length === 0 || busyPath === "empty"}
            style={{ cursor: "pointer", fontSize: 12 }}
          >
            Empty Recycle Bin
          </button>
        </div>

        {confirming === "empty" && (
          <div
            style={{
              marginBottom: 6,
              padding: "6px 8px",
              background: "rgba(220,80,50,0.10)",
              borderRadius: 4,
            }}
          >
            Permanently delete all {items.length} item(s) in the Recycle Bin?
            This cannot be undone.
            <div style={{ marginTop: 4, display: "flex", gap: 6 }}>
              <button
                type="button"
                disabled={busyPath === "empty"}
                onClick={emptyBin}
                style={{ cursor: "pointer", fontSize: 12 }}
              >
                {busyPath === "empty" ? "Emptying..." : "Yes, empty bin"}
              </button>
              <button
                type="button"
                disabled={busyPath === "empty"}
                onClick={() => setConfirming(null)}
                style={{ cursor: "pointer", fontSize: 12 }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {loading && <div>Loading deleted files...</div>}

        {error && <div style={{ color: "red", marginBottom: 4 }}>{error}</div>}

        {status && (
          <div style={{ color: "#2e7d32", marginBottom: 4 }}>{status}</div>
        )}

        {!loading && !error && items.length === 0 && (
          <div style={{ color: "#666" }}>
            Recycle Bin is empty. Files deleted from Explorer will appear
            here.
          </div>
        )}

        {!loading && items.length > 0 && (
          <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {items.map((item) => (
              <li
                key={item.deleted_path}
                style={{
                  marginBottom: 6,
                  padding: "6px 8px",
                  border: "1px solid #e3e3e3",
                  borderRadius: 4,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span
                    style={{
                      flex: 1,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                    title={item.name}
                  >
                    📄 {item.name}
                  </span>
                  <button
                    type="button"
                    disabled={busyPath === item.deleted_path}
                    onClick={() => restoreItem(item)}
                    style={{ cursor: "pointer", fontSize: 12 }}
                  >
                    {busyPath === item.deleted_path ? "Working..." : "Restore"}
                  </button>
                  <button
                    type="button"
                    disabled={busyPath === item.deleted_path}
                    onClick={() => setConfirming(item.deleted_path)}
                    style={{ cursor: "pointer", fontSize: 12 }}
                  >
                    Delete permanently
                  </button>
                </div>
                <div style={{ color: "#666", marginTop: 2 }}>
                  From {ROOT_LABELS[item.root_type] || item.root_type} /{" "}
                  {item.folder} · Deleted {formatDate(item.deleted_at)} ·{" "}
                  {item.days_left > 0
                    ? `${item.days_left} day(s) left before permanent deletion`
                    : "Due for permanent deletion"}
                </div>
                {confirming === item.deleted_path && (
                  <div
                    style={{
                      marginTop: 4,
                      padding: "6px 8px",
                      background: "rgba(220,80,50,0.10)",
                      borderRadius: 4,
                    }}
                  >
                    Permanently delete "{item.name}"? This cannot be undone.
                    <div style={{ marginTop: 4, display: "flex", gap: 6 }}>
                      <button
                        type="button"
                        disabled={busyPath === item.deleted_path}
                        onClick={() => deletePermanently(item)}
                        style={{ cursor: "pointer", fontSize: 12 }}
                      >
                        Yes, delete permanently
                      </button>
                      <button
                        type="button"
                        disabled={busyPath === item.deleted_path}
                        onClick={() => setConfirming(null)}
                        style={{ cursor: "pointer", fontSize: 12 }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
