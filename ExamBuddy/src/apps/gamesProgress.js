// gamesProgress.js
// Pure gamification logic for the Games app (issue #39): points, levels,
// streaks, badges, daily challenges and feedback-driven difficulty.
// Kept free of React/DOM so the rules can be checked in isolation.

export const DIFFICULTIES = ["easy", "medium", "hard"];

export const PLAYABLE_MODES = [
  "quiz",
  "riddles",
  "mystery",
  "flashcards",
  "recall",
  "teacher",
  "cards",
];

// Points earned per correctly handled item, by difficulty.
const POINTS_PER_ITEM = { easy: 10, medium: 15, hard: 20 };

// Sessions of the preferred mode needed to finish the daily challenge.
const CHALLENGE_TARGET = { easy: 1, medium: 2, hard: 3 };

export const CHALLENGE_BONUS_POINTS = 25;
export const POINTS_PER_LEVEL = 200;

export function isDifficulty(value) {
  return DIFFICULTIES.includes(value);
}

export function pointsPerItem(difficulty) {
  return POINTS_PER_ITEM[difficulty] ?? POINTS_PER_ITEM.easy;
}

export function challengeTarget(difficulty) {
  return CHALLENGE_TARGET[difficulty] ?? CHALLENGE_TARGET.easy;
}

// Local calendar day as YYYY-MM-DD (streaks/challenges are local-day based).
export function dayKey(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function shiftDayKey(key, deltaDays) {
  const [y, m, d] = key.split("-").map(Number);
  return dayKey(new Date(y, m - 1, d + deltaDays));
}

// Consecutive days with at least one completed session, counting back from
// today; a streak stays alive if the latest session was yesterday.
export function computeStreak(records, today = new Date()) {
  const days = new Set(
    (records || []).map((r) => dayKey(r.completedAt)).filter(Boolean),
  );
  if (days.size === 0) return 0;
  let cursor = dayKey(today);
  if (!days.has(cursor)) {
    cursor = shiftDayKey(cursor, -1);
    if (!days.has(cursor)) return 0;
  }
  let streak = 0;
  while (days.has(cursor)) {
    streak += 1;
    cursor = shiftDayKey(cursor, -1);
  }
  return streak;
}

export function totalPoints(records, bonusDates = []) {
  const sessionPoints = (records || []).reduce(
    (sum, r) => sum + (Number.isFinite(r.points) ? r.points : 0),
    0,
  );
  const uniqueBonusDays = new Set((bonusDates || []).filter(Boolean));
  return sessionPoints + uniqueBonusDays.size * CHALLENGE_BONUS_POINTS;
}

export function levelForPoints(points) {
  const safe = Math.max(0, Number.isFinite(points) ? points : 0);
  const level = Math.floor(safe / POINTS_PER_LEVEL) + 1;
  const intoLevel = safe % POINTS_PER_LEVEL;
  return {
    level,
    intoLevel,
    nextLevelAt: POINTS_PER_LEVEL,
    progress: intoLevel / POINTS_PER_LEVEL,
  };
}

export function badgesFor(records, streak, points) {
  const list = records || [];
  const modesPlayed = new Set(list.map((r) => r.mode));
  const quizCorrect = list
    .filter((r) => r.mode === "quiz")
    .reduce((sum, r) => sum + (Number.isFinite(r.score) ? r.score : 0), 0);
  return [
    { id: "first-steps", label: "First Steps", hint: "Complete 1 session", earned: list.length >= 1 },
    { id: "century", label: "Century", hint: "Earn 100 points", earned: points >= 100 },
    { id: "on-fire", label: "On Fire", hint: "3-day streak", earned: streak >= 3 },
    { id: "week-warrior", label: "Week Warrior", hint: "7-day streak", earned: streak >= 7 },
    { id: "quiz-master", label: "Quiz Master", hint: "10 correct quiz answers", earned: quizCorrect >= 10 },
    { id: "explorer", label: "Explorer", hint: "Try 4 different modes", earned: modesPlayed.size >= 4 },
    { id: "regular", label: "Regular", hint: "Complete 10 sessions", earned: list.length >= 10 },
  ];
}

// Daily challenge: finish `target` sessions of the preferred mode today.
export function dailyChallenge(prefs, records, today = new Date()) {
  const mode = PLAYABLE_MODES.includes(prefs?.preferredMode)
    ? prefs.preferredMode
    : "quiz";
  const target = challengeTarget(prefs?.difficulty);
  const todayKey = dayKey(today);
  const done = (records || []).filter(
    (r) => r.mode === mode && dayKey(r.completedAt) === todayKey,
  ).length;
  return {
    mode,
    target,
    done: Math.min(done, target),
    complete: done >= target,
    progress: target === 0 ? 1 : Math.min(done / target, 1),
  };
}

// Feedback ("too-easy" / "just-right" / "too-hard") moves difficulty one step.
export function nextDifficulty(current, feedback) {
  const index = DIFFICULTIES.indexOf(current);
  const safeIndex = index === -1 ? 0 : index;
  if (feedback === "too-easy") {
    return DIFFICULTIES[Math.min(safeIndex + 1, DIFFICULTIES.length - 1)];
  }
  if (feedback === "too-hard") {
    return DIFFICULTIES[Math.max(safeIndex - 1, 0)];
  }
  return DIFFICULTIES[safeIndex];
}

// Personalized pick: the preferred mode when set, otherwise the mode played
// least recently (interleaving), so practice stays varied.
export function recommendedMode(prefs, records) {
  if (PLAYABLE_MODES.includes(prefs?.preferredMode)) {
    return prefs.preferredMode;
  }
  const lastPlayed = new Map(PLAYABLE_MODES.map((mode) => [mode, 0]));
  for (const record of records || []) {
    if (!lastPlayed.has(record.mode)) continue;
    const at = new Date(record.completedAt).getTime();
    if (Number.isFinite(at) && at > lastPlayed.get(record.mode)) {
      lastPlayed.set(record.mode, at);
    }
  }
  return PLAYABLE_MODES.reduce((best, mode) =>
    lastPlayed.get(mode) < lastPlayed.get(best) ? mode : best,
  );
}

export function sanitizePrefs(raw) {
  const prefs = raw && typeof raw === "object" ? raw : {};
  return {
    preferredMode: PLAYABLE_MODES.includes(prefs.preferredMode)
      ? prefs.preferredMode
      : "quiz",
    difficulty: isDifficulty(prefs.difficulty) ? prefs.difficulty : "easy",
  };
}

export function sanitizeRecords(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (r) =>
        r &&
        typeof r === "object" &&
        PLAYABLE_MODES.includes(r.mode) &&
        Number.isFinite(new Date(r.completedAt).getTime()),
    )
    .map((r, i) => ({
      id: typeof r.id === "string" && r.id ? r.id : `record-${i}`,
      mode: r.mode,
      topic: typeof r.topic === "string" ? r.topic : "",
      score: Number.isFinite(r.score) ? r.score : 0,
      total: Number.isFinite(r.total) ? r.total : 0,
      points: Number.isFinite(r.points) ? Math.max(0, r.points) : 0,
      completedAt: new Date(r.completedAt).toISOString(),
    }));
}

export function sanitizeBonusDates(raw) {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)))];
}

// First load on a device: rebuild progress from saved backend history so
// points/streaks are not lost. Only used when there are no local records,
// which prevents double-counting sessions recorded locally afterwards.
export function seedRecordsFromHistory(history) {
  if (!Array.isArray(history)) return [];
  return sanitizeRecords(
    history.map((h, i) => ({
      id: `history-${h?.id ?? i}`,
      mode: h?.game_type,
      topic: typeof h?.topic === "string" ? h.topic : "",
      score: Number.isFinite(h?.score) ? h.score : 0,
      total: 0,
      // Saved score is a correct-answer count; value it at easy rate,
      // with a small completion value when no score was stored.
      points:
        Number.isFinite(h?.score) && h.score > 0
          ? h.score * POINTS_PER_ITEM.easy
          : POINTS_PER_ITEM.easy,
      completedAt: h?.created_at,
    })),
  );
}

export function shuffle(items, rng = Math.random) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
