// FeedbackApp.jsx
import { useEffect, useState } from "react";
import "../styles/app.css";

const STORAGE_KEY = "prepiq-feedback";
const MAX_LENGTH = 1000;
const MAX_ENTRIES = 20;

function loadFeedback() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (entry) =>
          entry &&
          typeof entry.text === "string" &&
          entry.text.trim() &&
          typeof entry.createdAt === "number",
      )
      .slice(0, MAX_ENTRIES);
  } catch {
    return [];
  }
}

function saveFeedback(entries) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
    return true;
  } catch {
    return false;
  }
}

export default function FeedbackApp() {
  const [text, setText] = useState("");
  const [status, setStatus] = useState("");
  const [entries, setEntries] = useState(loadFeedback);

  useEffect(() => {
    if (!status) return undefined;
    const timer = setTimeout(() => setStatus(""), 3000);
    return () => clearTimeout(timer);
  }, [status]);

  const handleSubmit = (e) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    const next = [
      { text: trimmed, createdAt: Date.now() },
      ...entries,
    ].slice(0, MAX_ENTRIES);
    setEntries(next);
    setText("");
    setStatus(
      saveFeedback(next)
        ? "Thanks for your feedback!"
        : "Thanks! (Could not save it in this browser.)",
    );
  };

  const handleDelete = (createdAt) => {
    const next = entries.filter((entry) => entry.createdAt !== createdAt);
    setEntries(next);
    saveFeedback(next);
  };

  const handleClearAll = () => {
    setEntries([]);
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Storage unavailable — the list is already cleared on screen.
    }
  };

  return (
    <div className="feedback-app">
      <h2>Feedback</h2>
      <form onSubmit={handleSubmit}>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, MAX_LENGTH))}
          placeholder="Share anything freely..."
          rows={5}
          aria-label="Your feedback"
        />
        <div className="feedback-meta">
          <span>
            {text.length}/{MAX_LENGTH}
          </span>
          <button type="submit" disabled={!text.trim()}>
            Submit
          </button>
        </div>
      </form>
      {status && <p role="status">{status}</p>}
      {entries.length > 0 && (
        <div className="feedback-history">
          <div className="feedback-history-head">
            <span>Your previous feedback</span>
            <button type="button" onClick={handleClearAll}>
              Clear all
            </button>
          </div>
          <ul>
            {entries.map((entry) => (
              <li key={entry.createdAt}>
                <div>
                  <p>{entry.text}</p>
                  <span>
                    {new Date(entry.createdAt).toLocaleString()}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleDelete(entry.createdAt)}
                  aria-label="Delete this feedback"
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
