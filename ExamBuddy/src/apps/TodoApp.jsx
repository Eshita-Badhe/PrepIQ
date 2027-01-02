// TodoApp.jsx
// To-do list and study-diary sticky note, persisted in localStorage via
// todoStore. Rendered as "Todo" (checklist) or, with mode="diary", as the
// "Study Diary" sticky note — both desktop icons previously opened
// "App not found" because neither was in the app registry.
import { useEffect, useState } from "react";
import "../styles/app.css";
import {
  MAX_DIARY_LENGTH,
  MAX_TODO_LENGTH,
  addTodo,
  clearCompletedTodos,
  deleteTodo,
  loadDiaryNote,
  loadTodos,
  saveDiaryNote,
  saveTodos,
  subscribeTodos,
  toggleTodo,
} from "./todoStore";

function TodoList() {
  const [todos, setTodos] = useState(loadTodos);
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("");

  // Keep multiple open To Do windows (and the notification badge) in sync.
  useEffect(() => subscribeTodos(setTodos), []);

  function commit(next) {
    const { todos: saved, persisted } = saveTodos(next);
    setTodos(saved);
    setStatus(persisted ? "" : "Could not save in this browser.");
  }

  function handleAdd(e) {
    e.preventDefault();
    if (!draft.trim()) return;
    commit(addTodo(todos, draft));
    setDraft("");
  }

  const openCount = todos.filter((todo) => !todo.done).length;

  return (
    <div className="todo-app">
      <h2>To Do</h2>
      <form className="todo-form" onSubmit={handleAdd}>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value.slice(0, MAX_TODO_LENGTH))}
          placeholder="Add a study task…"
          aria-label="New task"
        />
        <button type="submit" disabled={!draft.trim()}>
          Add
        </button>
      </form>

      {todos.length === 0 ? (
        <p className="todo-empty">
          No tasks yet. Add your first study task above — it is saved in this
          browser.
        </p>
      ) : (
        <>
          <p className="todo-meta">
            {openCount} open · {todos.length - openCount} done
          </p>
          <ul className="todo-list">
            {todos.map((todo) => (
              <li key={todo.id} className={todo.done ? "todo-item done" : "todo-item"}>
                <label>
                  <input
                    type="checkbox"
                    checked={todo.done}
                    onChange={() => commit(toggleTodo(todos, todo.id))}
                  />
                  <span>{todo.text}</span>
                </label>
                <button
                  type="button"
                  aria-label={`Delete task: ${todo.text}`}
                  onClick={() => commit(deleteTodo(todos, todo.id))}
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
          {todos.some((todo) => todo.done) && (
            <button type="button" onClick={() => commit(clearCompletedTodos(todos))}>
              Clear completed
            </button>
          )}
        </>
      )}
      {status && (
        <p className="todo-status" role="status">
          {status}
        </p>
      )}
    </div>
  );
}

function DiaryNote() {
  const [note, setNote] = useState(loadDiaryNote);
  const [status, setStatus] = useState("");

  function handleChange(e) {
    const value = e.target.value.slice(0, MAX_DIARY_LENGTH);
    setNote(value);
    const { persisted } = saveDiaryNote(value);
    setStatus(persisted ? "Saved in this browser." : "Could not save in this browser.");
  }

  return (
    <div className="todo-app diary-note">
      <h2>Study Diary</h2>
      <textarea
        value={note}
        onChange={handleChange}
        placeholder="Sticky note for today — what did you study, what is next?"
        aria-label="Study diary note"
        rows={10}
      />
      <p className="todo-meta">
        {note.length}/{MAX_DIARY_LENGTH}
        {status ? ` · ${status}` : ""}
      </p>
    </div>
  );
}

export default function TodoApp({ mode = "todo" }) {
  return mode === "diary" ? <DiaryNote /> : <TodoList />;
}
