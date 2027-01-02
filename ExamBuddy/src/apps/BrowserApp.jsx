// BrowserApp.jsx — browse online study resources and retrieve page text.
//
// Search + scraping go through the Flask backend
// (http://localhost:5000/api/browser/*, see backend/browser_sources.py)
// which validates URLs server-side (SSRF-safe) — the browser never
// fetches arbitrary user URLs itself. Retrieved text can be copied,
// downloaded as a .txt note, or handed to Generate Notes via the
// localStorage key below (read once by GenerateNotes on open).
import React, { useState } from "react";

const API_BASE = "http://localhost:5000";
export const BROWSER_HANDOFF_KEY = "prepiq:browser-resource";

async function apiJson(path, options = {}) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      credentials: "include",
      ...options,
    });
  } catch {
    throw new Error(
      "Could not reach the PrepIQ backend. Make sure it is running on http://localhost:5000."
    );
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status}).`);
  }
  return data;
}

const inputStyle = {
  flex: 1,
  minWidth: 0,
  padding: "7px 10px",
  borderRadius: 9999,
  border: "1px solid rgba(148,163,184,0.8)",
  background: "#ffffff",
  fontSize: "0.85rem",
  outline: "none",
};
const buttonStyle = {
  padding: "6px 12px",
  borderRadius: 9999,
  border: "1px solid rgba(148,163,184,0.7)",
  background: "#ffffff",
  fontSize: "0.8rem",
  cursor: "pointer",
  whiteSpace: "nowrap",
};

export default function BrowserApp() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState(null); // null = not searched yet
  const [directUrl, setDirectUrl] = useState("");
  const [page, setPage] = useState(null); // {title, text, links, url, truncated}
  const [busy, setBusy] = useState(""); // "" | "search" | "scrape"
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const searchResources = async (e) => {
    e.preventDefault();
    if (!query.trim()) return;
    setBusy("search");
    setError("");
    setNotice("");
    try {
      const data = await apiJson(
        `/api/browser/search?q=${encodeURIComponent(query.trim())}`
      );
      setResults(Array.isArray(data.results) ? data.results : []);
    } catch (err) {
      setResults(null);
      setError(err.message);
    } finally {
      setBusy("");
    }
  };

  const openResource = async (url) => {
    const target = (url || "").trim();
    if (!target) return;
    setBusy("scrape");
    setError("");
    setNotice("");
    try {
      const data = await apiJson("/api/browser/scrape", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: target }),
      });
      setPage(data);
    } catch (err) {
      setPage(null);
      setError(err.message);
    } finally {
      setBusy("");
    }
  };

  const noteText = () =>
    page ? `${page.title}\nSource: ${page.url}\n\n${page.text}` : "";

  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(noteText());
      setNotice("Copied. Paste it into your notes.");
    } catch {
      setError("Copy failed — select the text and copy it manually.");
    }
  };

  const downloadNote = () => {
    const blob = new Blob([noteText()], { type: "text/plain" });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${(page.title || "resource").replace(/[^\w-]+/g, "_").slice(0, 60)}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
    setNotice("Downloaded as a text note.");
  };

  const sendToGenerateNotes = () => {
    try {
      localStorage.setItem(
        BROWSER_HANDOFF_KEY,
        JSON.stringify({
          title: page.title,
          url: page.url,
          text: page.text.slice(0, 6000),
          savedAt: new Date().toISOString(),
        })
      );
      setNotice("Saved — open Generate Notes and it will be loaded there.");
    } catch {
      setError("Could not save for Generate Notes (storage unavailable).");
    }
  };

  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        gap: 10,
        padding: 12,
        boxSizing: "border-box",
        borderRadius: 18,
        background:
          "radial-gradient(circle at top, #e0f2ff 0, #f3f4f6 45%, #e5e7eb 100%)",
        fontFamily:
          "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
        color: "#0f172a",
        overflow: "hidden",
      }}
    >
      <div style={{ fontSize: "0.95rem", fontWeight: 700, color: "#111827" }}>
        Resource Browser
      </div>

      <form onSubmit={searchResources} style={{ display: "flex", gap: 6 }}>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search study resources (Wikipedia)..."
          style={inputStyle}
        />
        <button type="submit" style={buttonStyle} disabled={busy === "search"}>
          {busy === "search" ? "Searching..." : "Search"}
        </button>
      </form>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          openResource(directUrl);
        }}
        style={{ display: "flex", gap: 6 }}
      >
        <input
          value={directUrl}
          onChange={(e) => setDirectUrl(e.target.value)}
          placeholder="...or open a public page: https://example.com/article"
          style={inputStyle}
        />
        <button type="submit" style={buttonStyle} disabled={busy === "scrape"}>
          {busy === "scrape" ? "Opening..." : "Open page"}
        </button>
      </form>

      {error && <div style={{ fontSize: "0.85rem", color: "#b91c1c" }}>{error}</div>}
      {notice && <div style={{ fontSize: "0.85rem", color: "#15803d" }}>{notice}</div>}

      <div style={{ flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 10 }}>
        {results !== null && (
          <section>
            {results.length === 0 ? (
              <div style={{ fontSize: "0.9rem", color: "#6b7280" }}>
                No resources found for that search. Try different words.
              </div>
            ) : (
              <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
                {results.map((r) => (
                  <li
                    key={r.url}
                    style={{
                      padding: "10px 12px",
                      borderRadius: 14,
                      border: "1px solid rgba(148,163,184,0.7)",
                      background: "#ffffff",
                    }}
                  >
                    <div style={{ fontWeight: 600, color: "#111827", fontSize: "0.92rem" }}>
                      {r.title}
                      {r.source && (
                        <span style={{ color: "#6b7280", fontWeight: 400, fontSize: "0.75rem" }}>
                          {" "}· {r.source}
                        </span>
                      )}
                    </div>
                    {r.snippet && (
                      <p style={{ margin: "4px 0", fontSize: "0.85rem", color: "#4b5563" }}>
                        {r.snippet}
                      </p>
                    )}
                    <div style={{ display: "flex", gap: 12, fontSize: "0.78rem" }}>
                      <button
                        onClick={() => openResource(r.url)}
                        disabled={busy === "scrape"}
                        style={{ ...buttonStyle, padding: "3px 10px" }}
                      >
                        Read here
                      </button>
                      <a href={r.url} target="_blank" rel="noopener noreferrer" style={{ color: "#3b82f6", alignSelf: "center" }}>
                        Open original
                      </a>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {page && (
          <section
            style={{
              padding: "10px 12px",
              borderRadius: 14,
              border: "1px solid rgba(148,163,184,0.7)",
              background: "#ffffff",
            }}
          >
            <h3 style={{ margin: "2px 0 4px", fontSize: "1rem", color: "#111827" }}>
              {page.title}
            </h3>
            <div style={{ fontSize: "0.75rem", color: "#6b7280", marginBottom: 8 }}>
              Source:{" "}
              <a href={page.url} target="_blank" rel="noopener noreferrer" style={{ color: "#3b82f6" }}>
                {page.url}
              </a>
              {page.truncated && " · text truncated for display"}
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
              <button onClick={copyText} style={buttonStyle}>Copy text</button>
              <button onClick={downloadNote} style={buttonStyle}>Download note (.txt)</button>
              <button onClick={sendToGenerateNotes} style={buttonStyle}>
                Send to Generate Notes
              </button>
            </div>

            <pre
              style={{
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
                fontFamily: "inherit",
                fontSize: "0.87rem",
                lineHeight: 1.5,
                color: "#1f2937",
                margin: 0,
              }}
            >
              {page.text}
            </pre>

            {Array.isArray(page.links) && page.links.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <div style={{ fontSize: "0.8rem", fontWeight: 600, color: "#6b7280", marginBottom: 4 }}>
                  Links on this page
                </div>
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: "0.82rem" }}>
                  {page.links.slice(0, 20).map((link) => (
                    <li key={link.url}>
                      <button
                        onClick={() => openResource(link.url)}
                        disabled={busy === "scrape"}
                        style={{
                          background: "none",
                          border: "none",
                          padding: 0,
                          color: "#3b82f6",
                          cursor: "pointer",
                          fontSize: "0.82rem",
                          textAlign: "left",
                        }}
                      >
                        {link.title}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}

        {results === null && !page && !error && (
          <div style={{ fontSize: "0.85rem", color: "#6b7280" }}>
            Search for a topic or open a public web page to read it here and
            turn it into notes. Private/local addresses and non-HTML files
            (PDFs, images) are not supported.
          </div>
        )}
      </div>
    </div>
  );
}
