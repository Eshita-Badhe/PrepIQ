// src/utils/timeAndStreak.js

const STREAK_STORAGE_KEY = "prepiq_activity_streak";
const API_BASE = "http://localhost:5000";

export function getLocalDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatShortTime(date = new Date()) {
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function formatLiveTime(date = new Date()) {
  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function formatSystemDate(date = new Date()) {
  return date.toLocaleDateString();
}

export function formatFullDate(date = new Date()) {
  return date.toLocaleDateString(undefined, {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

export function formatLastSeen(lastSeenValue, now = new Date()) {
  if (!lastSeenValue) return "Today";
  const todayKey = getLocalDateKey(now);
  if (lastSeenValue === todayKey) return "Today";

  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (lastSeenValue === getLocalDateKey(yesterday)) return "Yesterday";

  const parsed = new Date(lastSeenValue);
  if (Number.isNaN(parsed.getTime())) return String(lastSeenValue);
  return parsed.toLocaleDateString();
}

function getPreviousDateKey(dateKey) {
  const [y, m, d] = dateKey.split("-").map(Number);
  if (!y || !m || !d) return null;
  const prev = new Date(y, m - 1, d - 1);
  return getLocalDateKey(prev);
}

/**
 * Computes the next streak following the same rules as backend POST /api/activity/ping:
 * - Same day as lastSeen: keep current streak (minimum 1).
 * - Day immediately after lastSeen: increment streak by 1.
 * - Gap or no previous activity: reset streak to 1.
 */
export function computeNextStreak(previousStreak, lastSeenKey, todayKey) {
  const current = Number(previousStreak) || 0;
  if (!lastSeenKey) return 1;
  if (lastSeenKey === todayKey) return Math.max(1, current);
  if (lastSeenKey === getPreviousDateKey(todayKey)) return current + 1;
  return 1;
}

export function loadLocalStreak() {
  try {
    const raw = localStorage.getItem(STREAK_STORAGE_KEY);
    if (!raw) return { streak: 0, lastSeen: null };
    const parsed = JSON.parse(raw);
    return {
      streak: Number(parsed?.streak) || 0,
      lastSeen: typeof parsed?.lastSeen === "string" ? parsed.lastSeen : null,
    };
  } catch {
    return { streak: 0, lastSeen: null };
  }
}

export function saveLocalStreak({ streak, lastSeen }) {
  try {
    localStorage.setItem(
      STREAK_STORAGE_KEY,
      JSON.stringify({ streak: Number(streak) || 0, lastSeen })
    );
  } catch {
    // Ignore storage quota or privacy errors
  }
}

/**
 * Syncs today's activity with the backend when available, falling back to
 * localStorage so the displayed streak always stays consistent offline.
 */
export async function syncActivityStreak(todayKey = getLocalDateKey()) {
  try {
    const res = await fetch(`${API_BASE}/api/activity/ping`, {
      method: "POST",
      credentials: "include",
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.success && typeof data.streak === "number") {
        const result = { streak: data.streak, lastSeen: todayKey, source: "server" };
        saveLocalStreak(result);
        return result;
      }
    }
  } catch {
    // Backend unavailable; fall back to local streak tracking
  }

  const stored = loadLocalStreak();
  const nextStreak = computeNextStreak(stored.streak, stored.lastSeen, todayKey);
  const result = { streak: nextStreak, lastSeen: todayKey, source: "local" };
  saveLocalStreak(result);
  return result;
}
