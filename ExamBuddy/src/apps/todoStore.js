// todoStore.js
// Persisted to-do list + study-diary sticky note (localStorage, same pattern
// as FeedbackApp/settingsStore — there is no backend endpoint for these).
// Pure helpers are kept separate from React so they can be unit-tested.

export const TODO_KEY = "prepiq-todos";
export const DIARY_KEY = "prepiq-diary-note";
export const TODO_EVENT = "prepiq-todos-changed";
export const MAX_TODO_LENGTH = 200;
export const MAX_TODOS = 100;
export const MAX_DIARY_LENGTH = 5000;

function defaultStorage() {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function normalizeTodo(raw) {
  if (!raw || typeof raw !== "object") return null;
  const text = typeof raw.text === "string" ? raw.text.trim() : "";
  if (!text) return null;
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : String(raw.createdAt || text),
    text: text.slice(0, MAX_TODO_LENGTH),
    done: raw.done === true,
    createdAt: typeof raw.createdAt === "number" ? raw.createdAt : 0,
  };
}

export function normalizeTodos(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const todos = [];
  for (const entry of raw) {
    const todo = normalizeTodo(entry);
    if (!todo || seen.has(todo.id)) continue;
    seen.add(todo.id);
    todos.push(todo);
    if (todos.length >= MAX_TODOS) break;
  }
  return todos;
}

export function loadTodos(storage = defaultStorage()) {
  if (!storage) return [];
  try {
    const raw = storage.getItem(TODO_KEY);
    return raw ? normalizeTodos(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

function broadcastTodos(todos) {
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(
      new CustomEvent(TODO_EVENT, { detail: { todos } }),
    );
  }
}

// Persist + broadcast. Returns { todos, persisted }.
export function saveTodos(todos, storage = defaultStorage()) {
  const normalized = normalizeTodos(todos);
  let persisted = false;
  if (storage) {
    try {
      storage.setItem(TODO_KEY, JSON.stringify(normalized));
      persisted = true;
    } catch {
      persisted = false;
    }
  }
  broadcastTodos(normalized);
  return { todos: normalized, persisted };
}

export function addTodo(todos, text, now = Date.now()) {
  const trimmed = typeof text === "string" ? text.trim() : "";
  if (!trimmed || todos.length >= MAX_TODOS) return normalizeTodos(todos);
  return [
    {
      id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
      text: trimmed.slice(0, MAX_TODO_LENGTH),
      done: false,
      createdAt: now,
    },
    ...normalizeTodos(todos),
  ];
}

export function toggleTodo(todos, id) {
  return normalizeTodos(todos).map((todo) =>
    todo.id === id ? { ...todo, done: !todo.done } : todo,
  );
}

export function deleteTodo(todos, id) {
  return normalizeTodos(todos).filter((todo) => todo.id !== id);
}

export function clearCompletedTodos(todos) {
  return normalizeTodos(todos).filter((todo) => !todo.done);
}

export function subscribeTodos(handler) {
  if (typeof window === "undefined") return () => {};
  const onEvent = (e) => handler(normalizeTodos(e.detail && e.detail.todos));
  const onStorage = (e) => {
    if (e.key === TODO_KEY) handler(loadTodos());
  };
  window.addEventListener(TODO_EVENT, onEvent);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(TODO_EVENT, onEvent);
    window.removeEventListener("storage", onStorage);
  };
}

// --- Study diary sticky note (single persisted note) ---

export function loadDiaryNote(storage = defaultStorage()) {
  if (!storage) return "";
  try {
    const raw = storage.getItem(DIARY_KEY);
    return typeof raw === "string" ? raw.slice(0, MAX_DIARY_LENGTH) : "";
  } catch {
    return "";
  }
}

export function saveDiaryNote(note, storage = defaultStorage()) {
  const value = (typeof note === "string" ? note : "").slice(0, MAX_DIARY_LENGTH);
  let persisted = false;
  if (storage) {
    try {
      storage.setItem(DIARY_KEY, value);
      persisted = true;
    } catch {
      persisted = false;
    }
  }
  return { note: value, persisted };
}
