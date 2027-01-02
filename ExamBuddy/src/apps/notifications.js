// notifications.js
// Notification-menu entries derived only from real local state (open to-dos,
// current settings). Nothing is invented: with no open to-dos and default
// settings the list is empty and the panel shows its empty state.
// Read state persists in localStorage by notification id; an id embeds the
// underlying count, so a changed count surfaces as a fresh unread notice.

export const NOTIFICATIONS_READ_KEY = "prepiq-notifications-read";

function defaultStorage() {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

// todos: normalized to-do array; settings: { theme, background }
export function deriveNotifications({ todos = [], settings = {} } = {}) {
  const notices = [];
  const open = todos.filter((todo) => todo && !todo.done);
  if (open.length > 0) {
    notices.push({
      id: `todos-open-${open.length}`,
      title: "To Do",
      body:
        open.length === 1
          ? `1 open task: “${open[0].text}”`
          : `${open.length} open tasks waiting in To Do.`,
      app: "Todo",
    });
  }
  const done = todos.length - open.length;
  if (todos.length > 0 && done === todos.length) {
    notices.push({
      id: `todos-all-done-${todos.length}`,
      title: "To Do",
      body: "All tasks are complete. Nice work!",
      app: "Todo",
    });
  }
  if (settings.theme === "dark" || settings.background) {
    notices.push({
      id: `settings-${settings.theme || "light"}-${settings.background ? "custom-bg" : "default-bg"}`,
      title: "Settings",
      body: `Theme: ${settings.theme === "dark" ? "Dark" : "Light"} · Background: ${
        settings.background ? "custom image" : "default"
      }.`,
      app: "Settings",
    });
  }
  return notices;
}

export function loadReadNotificationIds(storage = defaultStorage()) {
  if (!storage) return [];
  try {
    const raw = storage.getItem(NOTIFICATIONS_READ_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((id) => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

export function saveReadNotificationIds(ids, storage = defaultStorage()) {
  const clean = [...new Set((ids || []).filter((id) => typeof id === "string"))];
  if (storage) {
    try {
      storage.setItem(NOTIFICATIONS_READ_KEY, JSON.stringify(clean));
    } catch {
      // Storage unavailable — read state simply won't persist.
    }
  }
  return clean;
}

export function unreadCount(notifications, readIds) {
  const read = new Set(readIds || []);
  return (notifications || []).filter((notice) => !read.has(notice.id)).length;
}
