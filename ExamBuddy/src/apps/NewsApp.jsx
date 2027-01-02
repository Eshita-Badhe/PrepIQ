// NewsApp.jsx — latest domain-specific news for the user's interests.
//
// Real articles from the Hacker News Algolia API (keyless, CORS-enabled;
// see newsApi.js). Selected domains are the user's preference and are
// persisted in localStorage. No mock/invented articles: when the source
// is unreachable the app says so instead of showing fake headlines.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  NEWS_DOMAINS,
  NEWS_STORAGE_KEY,
  domainById,
  sanitizeDomainIds,
  fetchNews,
  filterArticles,
  formatRelativeTime,
} from "./newsApi.js";

function loadSavedDomains() {
  try {
    return sanitizeDomainIds(JSON.parse(localStorage.getItem(NEWS_STORAGE_KEY)));
  } catch {
    return sanitizeDomainIds(null);
  }
}

export default function NewsApp() {
  const [domainIds, setDomainIds] = useState(loadSavedDomains);
  const [articles, setArticles] = useState([]);
  const [failedDomainIds, setFailedDomainIds] = useState([]);
  const [status, setStatus] = useState("loading"); // loading | ready | error
  const [errorMessage, setErrorMessage] = useState("");
  const [search, setSearch] = useState("");
  const [lastUpdated, setLastUpdated] = useState(null);
  const requestRef = useRef(0);

  const load = useCallback(async (ids) => {
    const requestId = ++requestRef.current;
    setStatus("loading");
    setErrorMessage("");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const { articles: fresh, failedDomainIds: failed } = await fetchNews(ids, {
        signal: controller.signal,
      });
      if (requestRef.current !== requestId) return; // superseded
      setArticles(fresh);
      setFailedDomainIds(failed);
      setLastUpdated(new Date());
      setStatus("ready");
    } catch (err) {
      if (requestRef.current !== requestId) return;
      setArticles([]);
      setFailedDomainIds([]);
      setErrorMessage(
        err?.name === "AbortError"
          ? "News took too long to load. Check your connection and refresh."
          : "News is unavailable right now. Check your connection and refresh."
      );
      setStatus("error");
    } finally {
      clearTimeout(timeout);
    }
  }, []);

  useEffect(() => {
    load(domainIds);
  }, [domainIds, load]);

  const toggleDomain = (id) => {
    setDomainIds((prev) => {
      const next = prev.includes(id)
        ? prev.filter((d) => d !== id)
        : [...prev, id];
      if (next.length === 0) return prev; // keep at least one domain
      const sanitized = sanitizeDomainIds(next);
      try {
        localStorage.setItem(NEWS_STORAGE_KEY, JSON.stringify(sanitized));
      } catch {
        /* preference just won't persist */
      }
      return sanitized;
    });
  };

  const visible = useMemo(
    () => filterArticles(articles, search),
    [articles, search]
  );

  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        borderRadius: 18,
        background:
          "radial-gradient(circle at top, #e0f2ff 0, #f3f4f6 45%, #e5e7eb 100%)",
        fontFamily:
          "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
        color: "#0f172a",
        boxShadow: "0 20px 40px rgba(15,23,42,0.14)",
        border: "1px solid rgba(148,163,184,0.45)",
        overflow: "hidden",
      }}
    >
      {/* Left: interests + search */}
      <div
        style={{
          width: 260,
          background: "#f9fafb",
          borderRight: "1px solid rgba(148,163,184,0.5)",
          display: "flex",
          flexDirection: "column",
          padding: 10,
          boxSizing: "border-box",
          gap: 10,
        }}
      >
        <div style={{ fontSize: "0.95rem", fontWeight: 700, color: "#111827" }}>
          News for your interests
        </div>

        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search loaded headlines..."
          style={{
            padding: "7px 10px",
            borderRadius: 9999,
            border: "1px solid rgba(148,163,184,0.8)",
            background: "#ffffff",
            fontSize: "0.85rem",
            outline: "none",
          }}
        />

        <div
          style={{
            fontSize: "0.8rem",
            fontWeight: 600,
            color: "#6b7280",
            textTransform: "uppercase",
            letterSpacing: "0.08em",
          }}
        >
          Domains (pick any)
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {NEWS_DOMAINS.map((domain) => {
            const active = domainIds.includes(domain.id);
            return (
              <button
                key={domain.id}
                onClick={() => toggleDomain(domain.id)}
                aria-pressed={active}
                style={{
                  padding: "4px 8px",
                  borderRadius: 9999,
                  border: active
                    ? "1px solid #3b82f6"
                    : "1px solid rgba(148,163,184,0.7)",
                  background: active ? "#eff6ff" : "#ffffff",
                  color: active ? "#1d4ed8" : "#111827",
                  fontWeight: active ? 600 : 400,
                  fontSize: "0.75rem",
                  cursor: "pointer",
                }}
              >
                {domain.label}
              </button>
            );
          })}
        </div>

        <button
          onClick={() => load(domainIds)}
          disabled={status === "loading"}
          style={{
            padding: "6px 10px",
            borderRadius: 9999,
            border: "1px solid rgba(148,163,184,0.7)",
            background: "#ffffff",
            fontSize: "0.8rem",
            cursor: status === "loading" ? "wait" : "pointer",
          }}
        >
          {status === "loading" ? "Loading..." : "Refresh"}
        </button>

        <div style={{ marginTop: 4, fontSize: "0.75rem", color: "#9ca3af" }}>
          Latest real stories via Hacker News, newest first. Your domain
          picks are saved on this device.
          {lastUpdated &&
            ` Updated ${lastUpdated.toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}.`}
        </div>
      </div>

      {/* Right: news feed */}
      <div
        style={{
          flex: 1,
          background: "#ffffff",
          display: "flex",
          flexDirection: "column",
          minWidth: 0,
        }}
      >
        <div
          style={{
            padding: "10px 14px",
            borderBottom: "1px solid rgba(148,163,184,0.5)",
            display: "flex",
            alignItems: "center",
            gap: 8,
          }}
        >
          <div style={{ fontWeight: 600, color: "#111827" }}>
            Latest in{" "}
            {domainIds.map((id) => domainById(id)?.label).filter(Boolean).join(", ")}
          </div>
          <div style={{ marginLeft: "auto", fontSize: "0.8rem", color: "#6b7280" }}>
            {status === "ready" && `${visible.length} stories`}
          </div>
        </div>

        <div
          style={{
            flex: 1,
            overflowY: "auto",
            padding: 12,
            display: "flex",
            flexDirection: "column",
            gap: 10,
            background: "radial-gradient(circle at top,#f9fafb 0,#ffffff 45%)",
          }}
        >
          {status === "loading" && (
            <div style={{ fontSize: "0.9rem", color: "#6b7280" }}>
              Loading the latest stories...
            </div>
          )}

          {status === "error" && (
            <div style={{ fontSize: "0.9rem", color: "#b91c1c" }}>
              {errorMessage}
            </div>
          )}

          {status === "ready" && failedDomainIds.length > 0 && (
            <div style={{ fontSize: "0.8rem", color: "#b45309" }}>
              Couldn't load{" "}
              {failedDomainIds
                .map((id) => domainById(id)?.label)
                .filter(Boolean)
                .join(", ")}{" "}
              right now — showing the rest.
            </div>
          )}

          {status === "ready" &&
            visible.map((item) => (
              <article
                key={item.id}
                style={{
                  padding: "10px 12px",
                  borderRadius: 14,
                  border: "1px solid rgba(148,163,184,0.7)",
                  background: "#ffffff",
                  boxShadow: "0 8px 18px rgba(15,23,42,0.06)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: 6,
                    marginBottom: 4,
                    fontSize: "0.75rem",
                  }}
                >
                  {item.domains.map((id) => (
                    <span
                      key={id}
                      style={{
                        padding: "3px 8px",
                        borderRadius: 9999,
                        background: "#eff6ff",
                        color: "#1d4ed8",
                        fontWeight: 600,
                      }}
                    >
                      {domainById(id)?.label || id}
                    </span>
                  ))}
                  <span style={{ color: "#6b7280" }}>
                    {item.source}
                    {item.author && ` · by ${item.author}`}
                    {item.createdAt && ` · ${formatRelativeTime(item.createdAt)}`}
                    {` · ${item.points} points · ${item.numComments} comments`}
                  </span>
                </div>

                <h3
                  style={{
                    margin: "2px 0 4px",
                    fontSize: "0.98rem",
                    fontWeight: 700,
                    color: "#111827",
                  }}
                >
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: "inherit", textDecoration: "none" }}
                  >
                    {item.title}
                  </a>
                </h3>

                {item.snippet && (
                  <p style={{ margin: 0, fontSize: "0.85rem", color: "#4b5563" }}>
                    {item.snippet}
                  </p>
                )}

                <div style={{ marginTop: 6, fontSize: "0.75rem", display: "flex", gap: 12 }}>
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: "#3b82f6" }}
                  >
                    Read article
                  </a>
                  {item.discussionUrl && item.discussionUrl !== item.url && (
                    <a
                      href={item.discussionUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "#6b7280" }}
                    >
                      Discussion
                    </a>
                  )}
                </div>
              </article>
            ))}

          {status === "ready" && visible.length === 0 && (
            <div style={{ fontSize: "0.9rem", color: "#6b7280" }}>
              {search.trim()
                ? "No loaded stories match your search. Try another word or refresh."
                : "No stories found for the selected domains right now. Try Refresh."}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
