// Run with: node --test src/apps/newsApi.test.mjs   (from ExamBuddy/)
// Fixture-based: no live network needed.
import test from "node:test";
import assert from "node:assert/strict";
import {
  NEWS_DOMAINS,
  buildNewsUrl,
  sanitizeDomainIds,
  normalizeArticle,
  mergeArticles,
  filterArticles,
  formatRelativeTime,
  fetchNews,
} from "./newsApi.js";

// Shape mirrors a real hn.algolia.com search_by_date response.
const FIXTURE_HITS = [
  {
    objectID: "51153440",
    title: "AI is destroying the UK job market",
    url: "https://www.tomshardware.com/tech-industry/artificial-intelligence/example",
    author: "hackthemack",
    created_at: "2027-01-01T22:59:05Z",
    points: 6,
    num_comments: 0,
    story_text: null,
  },
  {
    objectID: "51150001",
    title: "Ask HN: How do you revise for exams?",
    url: null, // text post: no external url
    author: "student42",
    created_at: "2027-01-01T20:00:00Z",
    points: 12,
    num_comments: 30,
    story_text: "<p>Exams &amp; revision <b>tips</b> please</p>",
  },
  { objectID: "bad1", title: "", url: "https://example.com" }, // dropped
  { objectID: "bad2", title: "Evil link", url: "javascript:alert(1)" },
  null,
  "garbage",
];

test("every domain builds a search_by_date title-restricted URL", () => {
  for (const d of NEWS_DOMAINS) {
    const url = new URL(buildNewsUrl(d.id));
    assert.equal(url.origin + url.pathname, "https://hn.algolia.com/api/v1/search_by_date");
    assert.equal(url.searchParams.get("query"), d.query);
    assert.equal(url.searchParams.get("tags"), "story");
    assert.equal(url.searchParams.get("restrictSearchableAttributes"), "title");
  }
  assert.throws(() => buildNewsUrl("nope"), /Unknown news domain/);
});

test("sanitizeDomainIds keeps known ids, dedupes, falls back", () => {
  assert.deepEqual(sanitizeDomainIds(["web-dev", "web-dev", "bogus"]), ["web-dev"]);
  assert.deepEqual(sanitizeDomainIds([]), ["ai-ml"]);
  assert.deepEqual(sanitizeDomainIds("ai-ml"), ["ai-ml"]);
  assert.deepEqual(sanitizeDomainIds(null), ["ai-ml"]);
});

test("normalizeArticle handles url, text posts and unsafe urls", () => {
  const a = normalizeArticle(FIXTURE_HITS[0], "ai-ml");
  assert.equal(a.source, "tomshardware.com");
  assert.equal(a.points, 6);
  assert.deepEqual(a.domains, ["ai-ml"]);

  const ask = normalizeArticle(FIXTURE_HITS[1], "exams-education");
  assert.equal(ask.url, "https://news.ycombinator.com/item?id=51150001");
  assert.equal(ask.snippet, "Exams & revision tips please");

  const evil = normalizeArticle(FIXTURE_HITS[3], "ai-ml");
  assert.equal(evil.url, "https://news.ycombinator.com/item?id=bad2");

  assert.equal(normalizeArticle(FIXTURE_HITS[2], "ai-ml"), null);
  assert.equal(normalizeArticle(null, "ai-ml"), null);
  assert.equal(normalizeArticle({ title: "No id, no url" }, "ai-ml"), null);
});

test("mergeArticles dedupes across domains and sorts newest first", () => {
  const merged = mergeArticles([
    { domainId: "ai-ml", hits: FIXTURE_HITS },
    { domainId: "startups", hits: [FIXTURE_HITS[0]] }, // same story again
  ]);
  assert.equal(merged.length, 3);
  assert.equal(merged[0].id, "51153440"); // newest
  assert.deepEqual(merged[0].domains, ["ai-ml", "startups"]);
  assert.equal(merged[2].createdAt, null); // undated sinks last
});

test("filterArticles searches title/author/source/snippet", () => {
  const articles = mergeArticles([{ domainId: "ai-ml", hits: FIXTURE_HITS }]);
  assert.equal(filterArticles(articles, "revision").length, 1);
  assert.equal(filterArticles(articles, "TOMSHARDWARE").length, 1);
  assert.equal(filterArticles(articles, "").length, articles.length);
  assert.equal(filterArticles(articles, "zzz-no-match").length, 0);
});

test("formatRelativeTime", () => {
  const now = Date.parse("2027-01-02T12:00:00Z");
  assert.equal(formatRelativeTime("2027-01-02T11:59:40Z", now), "just now");
  assert.equal(formatRelativeTime("2027-01-02T11:30:00Z", now), "30m ago");
  assert.equal(formatRelativeTime("2027-01-02T09:00:00Z", now), "3h ago");
  assert.equal(formatRelativeTime("2027-01-01T12:00:00Z", now), "1 day ago");
  assert.equal(formatRelativeTime("not-a-date", now), "");
  assert.equal(formatRelativeTime(null, now), "");
});

test("fetchNews merges domains and tolerates one failing domain", async () => {
  const fetchImpl = async (url) => {
    if (url.includes("query=startup")) return { ok: false, status: 503 };
    return { ok: true, json: async () => ({ hits: FIXTURE_HITS }) };
  };
  const { articles, failedDomainIds } = await fetchNews(
    ["ai-ml", "startups"],
    { fetchImpl }
  );
  assert.ok(articles.length > 0);
  assert.deepEqual(failedDomainIds, ["startups"]);
});

test("fetchNews throws only when every domain fails", async () => {
  const fetchImpl = async () => {
    throw new Error("offline");
  };
  await assert.rejects(fetchNews(["ai-ml"], { fetchImpl }), /offline/);
});
