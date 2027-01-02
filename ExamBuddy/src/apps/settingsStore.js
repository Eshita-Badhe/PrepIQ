// settingsStore.js
// Shared, persisted desktop settings (theme + background image).
//
// The backend settings blueprint in backend/app.py is never registered with
// the Flask app and reads attributes (current_user.theme / background_url)
// that do not exist on the user model, so /api/settings cannot work today.
// Like FeedbackApp, settings therefore persist in localStorage and are
// broadcast with a window event so the desktop (App.jsx) and the Settings
// app stay in sync without a reload. If the backend gains real per-user
// settings later, only loadSettings/saveSettings need to change.

export const SETTINGS_KEY = "prepiq-settings";
export const SETTINGS_EVENT = "prepiq-settings-changed";

// A data-URL background lives in localStorage (typically ~5 MB quota), so
// cap uploads well below that: 2 MB file -> ~2.7 MB of base64 text.
export const MAX_BACKGROUND_BYTES = 2 * 1024 * 1024;
export const BACKGROUND_IMAGE_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
];

export const DEFAULT_SETTINGS = { theme: "light", background: "" };

function defaultStorage() {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

// Only data-URL images and http(s) URLs may become the wallpaper. This keeps
// javascript:/blob: leftovers and quote/paren characters (which could break
// out of a CSS url("...") value) out of storage.
export function isValidBackground(value) {
  if (typeof value !== "string") return false;
  if (value === "") return true; // empty = built-in default wallpaper
  if (/[\s"'()\\]/.test(value)) return false;
  if (value.startsWith("data:image/")) return value.includes(";base64,");
  return /^https?:\/\/[^\s]+$/.test(value);
}

export function normalizeSettings(raw) {
  const input = raw && typeof raw === "object" ? raw : {};
  return {
    theme: input.theme === "dark" ? "dark" : "light",
    background: isValidBackground(input.background) ? input.background : "",
  };
}

export function loadSettings(storage = defaultStorage()) {
  if (!storage) return { ...DEFAULT_SETTINGS };
  try {
    const raw = storage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return normalizeSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function broadcast(settings) {
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(
      new CustomEvent(SETTINGS_EVENT, { detail: { ...settings } }),
    );
  }
}

// Merge a patch into the stored settings, persist, and notify listeners.
// Returns { settings, persisted } — persisted is false when storage is
// unavailable or full (e.g. an oversized background); the new settings are
// still broadcast so the current session reflects the change.
export function saveSettings(patch, storage = defaultStorage()) {
  const settings = normalizeSettings({ ...loadSettings(storage), ...patch });
  let persisted = false;
  if (storage) {
    try {
      storage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      persisted = true;
    } catch {
      persisted = false;
    }
  }
  broadcast(settings);
  return { settings, persisted };
}

export function resetSettings(storage = defaultStorage()) {
  if (storage) {
    try {
      storage.removeItem(SETTINGS_KEY);
    } catch {
      // Storage unavailable — defaults are still broadcast below.
    }
  }
  const settings = { ...DEFAULT_SETTINGS };
  broadcast(settings);
  return settings;
}

// Subscribe to settings changes from this tab (custom event) and other tabs
// (storage event). Returns an unsubscribe function.
export function subscribeSettings(handler) {
  if (typeof window === "undefined") return () => {};
  const onEvent = (e) => handler(normalizeSettings(e.detail));
  const onStorage = (e) => {
    if (e.key === SETTINGS_KEY) handler(loadSettings());
  };
  window.addEventListener(SETTINGS_EVENT, onEvent);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(SETTINGS_EVENT, onEvent);
    window.removeEventListener("storage", onStorage);
  };
}

// Validate a picked file before reading it as a data URL.
export function validateBackgroundFile(file) {
  if (!file) return { ok: false, error: "No file selected." };
  if (!BACKGROUND_IMAGE_TYPES.includes(file.type)) {
    return {
      ok: false,
      error: "Please choose a PNG, JPG, WebP or GIF image.",
    };
  }
  if (!file.size) return { ok: false, error: "That file is empty." };
  if (file.size > MAX_BACKGROUND_BYTES) {
    return {
      ok: false,
      error: `Image is too large (max ${MAX_BACKGROUND_BYTES / (1024 * 1024)} MB).`,
    };
  }
  return { ok: true, error: "" };
}

export function validateBackgroundUrl(url) {
  const trimmed = typeof url === "string" ? url.trim() : "";
  if (!trimmed) return { ok: false, error: "Paste an image URL first." };
  if (!/^https?:\/\//.test(trimmed) || !isValidBackground(trimmed)) {
    return {
      ok: false,
      error: "Enter a valid http(s) image URL (no spaces or quotes).",
    };
  }
  return { ok: true, error: "", url: trimmed };
}
