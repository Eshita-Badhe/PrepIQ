// newsApi.js — pure helpers for the News app (no React, unit-testable).
//
// Source: Hacker News Algolia API (https://hn.algolia.com/api/v1).
// It is keyless and sends CORS headers, so the browser can call it
// directly — no API key to ship in the frontend and no backend proxy
// needed. `search_by_date` returns the most recent stories first;
// `restrictSearchableAttributes=title` keeps results on-domain instead
// of matching words buried in a URL or comment thread.

export const NEWS_DOMAINS = [
  { id: "ai-ml", label: "AI / ML", query: "artificial intelligence" },
  { id: "web-dev", label: "Web Dev", query: "web development" },
  { id: "cyber-security", label: "Cyber Security", query: "cyber security" },
  { id: "data-science", label: "Data Science", query: "data science" },
  { id: "exams-education", label: "Exams / Education", query: "education" },
  { id: "startups", label: "Startups", query: "startup" },
];

export const DEFAULT_DOMAIN_IDS = ["ai-ml"];
export const NEWS_STORAGE_KEY = "prepiq:news-domains";
const HN_API = "https://hn.algolia.com/api/v1/search_by_date";

export function domainById(id) {
  return NEWS_DOMAINS.find((d) => d.id === id) || null;
}

/** Keep only known domain ids, de-duplicated; fall back to the default. */
export function sanitizeDomainIds(ids) {
  if (!Array.isArray(ids)) return [...DEFAULT_DOMAIN_IDS];
  const known = [...new Set(ids)].filter((id) => domainById(id));
  return known.length ? known : [...DEFAULT_DOMAIN_IDS];
}

export function buildNewsUrl(domainId, hitsPerPage = 20) {
  const domain = domainById(domainId);
  if (!domain) throw new Error(`Unknown news domain: ${domainId}`);
  const params = new URLSearchParams({
    query: domain.query,
    tags: "story",
    hitsPerPage: String(hitsPerPage),
    restrictSearchableAttributes: "title",
  });
  return `${HN_API}?${params.toString()}`;
}

function stripHtml(html) {
  if (typeof html !== "string") return "";
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function safeHttpUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

/**
 * Normalize one Algolia hit into a display article, or null when the
 * hit has no readable title. Defensive about every field: the API
 * omits `url` for text posts (Ask HN etc.) and numbers can be null.
 */
export function normalizeArticle(hit, domainId) {
  if (!hit || typeof hit !== "object") return null;
  const title = typeof hit.title === "string" ? hit.title.trim() : "";
  if (!title) return null;

  const objectID = hit.objectID != null ? String(hit.objectID) : "";
  const discussionUrl = objectID
    ? `https://news.ycombinator.com/item?id=${encodeURIComponent(objectID)}`
    : null;
  const url = safeHttpUrl(hit.url) || discussionUrl;
  if (!url) return null;

  let source = "Hacker News";
  try {
    source = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    /* keep default */
  }

  const createdAt =
    typeof hit.created_at === "string" &&
    !Number.isNaN(Date.parse(hit.created_at))
      ? hit.created_at
      : null;

  const snippet = stripHtml(hit.story_text).slice(0, 280);

  return {
    id: objectID || url,
    title,
    url,
    discussionUrl,
    source,
    author: typeof hit.author === "string" ? hit.author : "",
    createdAt,
    points: Number.isFinite(hit.points) ? hit.points : 0,
    numComments: Number.isFinite(hit.num_comments) ? hit.num_comments : 0,
    snippet,
    domains: domainId ? [domainId] : [],
  };
}

/**
 * Merge per-domain hit lists into one feed: normalize, de-duplicate
 * (an article matching two selected domains appears once, tagged with
 * both), newest first. Undated items sink to the end.
 */
export function mergeArticles(perDomainHits) {
  const byId = new Map();
  for (const { domainId, hits } of perDomainHits || []) {
    for (const hit of Array.isArray(hits) ? hits : []) {
      const article = normalizeArticle(hit, domainId);
      if (!article) continue;
      const existing = byId.get(article.id);
      if (existing) {
        for (const d of article.domains) {
          if (!existing.domains.includes(d)) existing.domains.push(d);
        }
      } else {
        byId.set(article.id, article);
      }
    }
  }
  return [...byId.values()].sort((a, b) => {
    const ta = a.createdAt ? Date.parse(a.createdAt) : -Infinity;
    const tb = b.createdAt ? Date.parse(b.createdAt) : -Infinity;
    return tb - ta;
  });
}

/** Client-side search within the loaded feed. */
export function filterArticles(articles, term) {
  const needle = (term || "").trim().toLowerCase();
  if (!needle) return articles || [];
  return (articles || []).filter((a) =>
    [a.title, a.author, a.source, a.snippet]
      .join(" ")
      .toLowerCase()
      .includes(needle)
  );
}

export function formatRelativeTime(iso, now = Date.now()) {
  if (!iso) return "";
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  const minutes = Math.max(0, Math.round((now - then) / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

/**
 * Fetch latest articles for the selected domains. One domain failing
 * does not sink the others: resolves to { articles, failedDomainIds }
 * and only throws when every domain failed (or the fetch was aborted).
 */
export async function fetchNews(domainIds, { fetchImpl = fetch, signal } = {}) {
  const ids = sanitizeDomainIds(domainIds);
  const settled = await Promise.allSettled(
    ids.map(async (domainId) => {
      const res = await fetchImpl(buildNewsUrl(domainId), { signal });
      if (!res || !res.ok) {
        throw new Error(`News request failed (${res ? res.status : "no response"})`);
      }
      const data = await res.json();
      return { domainId, hits: Array.isArray(data?.hits) ? data.hits : [] };
    })
  );

  const ok = [];
  const failedDomainIds = [];
  settled.forEach((result, i) => {
    if (result.status === "fulfilled") ok.push(result.value);
    else failedDomainIds.push(ids[i]);
  });

  if (ok.length === 0) {
    const firstError = settled.find((r) => r.status === "rejected")?.reason;
    throw firstError instanceof Error
      ? firstError
      : new Error("News is unavailable right now.");
  }
  return { articles: mergeArticles(ok), failedDomainIds };
}
