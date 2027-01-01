import React, { useState } from "react";
export function NotepadApp() {
  const [text, setText] = useState("");
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <textarea value={text} onChange={e => setText(e.target.value)} style={{ flex: 1, padding: 8 }} />
    </div>
  );
}
export function BrowserApp() { return <div><h3>Browser</h3></div>; }

// Safe evaluator for + - * / ( ) and decimals, without eval().
function evaluateExpression(input) {
  const tokens = input.match(/(\d+\.?\d*|\.\d+|[+\-*/()])/g);
  if (!tokens || tokens.join("") !== input.replace(/\s/g, "")) {
    throw new Error("Invalid expression");
  }
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];

  function parseExpression() {
    let value = parseTerm();
    while (peek() === "+" || peek() === "-") {
      const op = next();
      const rhs = parseTerm();
      value = op === "+" ? value + rhs : value - rhs;
    }
    return value;
  }
  function parseTerm() {
    let value = parseFactor();
    while (peek() === "*" || peek() === "/") {
      const op = next();
      const rhs = parseFactor();
      if (op === "/" && rhs === 0) throw new Error("Cannot divide by zero");
      value = op === "*" ? value * rhs : value / rhs;
    }
    return value;
  }
  function parseFactor() {
    const token = next();
    if (token === undefined) throw new Error("Invalid expression");
    if (token === "-") return -parseFactor();
    if (token === "+") return parseFactor();
    if (token === "(") {
      const value = parseExpression();
      if (next() !== ")") throw new Error("Invalid expression");
      return value;
    }
    const value = Number(token);
    if (Number.isNaN(value)) throw new Error("Invalid expression");
    return value;
  }

  const result = parseExpression();
  if (pos !== tokens.length) throw new Error("Invalid expression");
  return Math.round(result * 1e10) / 1e10;
}

export function CalculatorApp() {
  const [expr, setExpr] = useState("");
  const [res, setRes] = useState("");

  function calc() {
    if (!expr.trim()) return;
    try {
      setRes(String(evaluateExpression(expr)));
    } catch {
      setRes("Error");
    }
  }
  function press(key) {
    if (key === "C") {
      setExpr("");
      setRes("");
    } else if (key === "⌫") {
      setExpr(expr.slice(0, -1));
    } else if (key === "=") {
      calc();
    } else {
      setExpr(expr + key);
    }
  }

  const keys = ["C", "(", ")", "⌫", "7", "8", "9", "/", "4", "5", "6", "*", "1", "2", "3", "-", "0", ".", "=", "+"];
  const keyStyle = (key) => ({
    padding: "10px 0",
    fontSize: 15,
    borderRadius: 8,
    border: "1px solid rgba(148, 163, 184, 0.4)",
    cursor: "pointer",
    color: key === "=" ? "#0b1120" : "#e5e7eb",
    background:
      key === "="
        ? "linear-gradient(135deg, #38bdf8, #22c55e)"
        : "+-*/()C⌫".includes(key)
          ? "rgba(56, 189, 248, 0.18)"
          : "rgba(15, 23, 42, 0.9)",
  });

  return (
    <div
      style={{
        maxWidth: 280,
        margin: "0 auto",
        padding: 16,
        borderRadius: 16,
        background: "rgba(15, 23, 42, 0.9)",
        border: "1px solid rgba(148, 163, 184, 0.25)",
        color: "#e5e7eb",
      }}
    >
      <h3 style={{ margin: "0 0 12px" }}>Calculator</h3>
      <input
        value={expr}
        onChange={e => setExpr(e.target.value)}
        onKeyDown={e => e.key === "Enter" && calc()}
        placeholder="0"
        aria-label="Calculator expression"
        style={{
          width: "100%",
          boxSizing: "border-box",
          padding: "10px 12px",
          fontSize: 18,
          textAlign: "right",
          borderRadius: 10,
          border: "1px solid rgba(148, 163, 184, 0.4)",
          background: "rgba(2, 6, 23, 0.9)",
          color: "#e5e7eb",
          outline: "none",
        }}
      />
      <div
        aria-live="polite"
        style={{ minHeight: 24, padding: "6px 2px", textAlign: "right", fontSize: 16, color: res === "Error" ? "#f87171" : "#22c55e" }}
      >
        {res !== "" && `= ${res}`}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8 }}>
        {keys.map(key => (
          <button key={key} type="button" onClick={() => press(key)} style={keyStyle(key)}>
            {key}
          </button>
        ))}
      </div>
    </div>
  );
}

const SYSTEM_INFO_FEATURES = [
  ["Syllabus-aligned learning", "Content is generated from your own uploaded syllabus, textbooks and notes, so answers stay grounded in your material."],
  ["Notes and practice", "Detailed notes, concise summaries, flashcards, mind maps, quizzes, MCQs and sample question papers."],
  ["Chatbot and voice assistant", "Clear doubts by text or voice, explained in simple language from your uploaded material."],
  ["Personalised study planner", "Splits the syllabus into realistic tasks based on your exam dates and preferences."],
  ["Gamified study", "Streaks, badges and small learning games to keep preparation engaging."],
  ["Documents and progress", "Organise uploaded documents and track progress, streaks and study analytics."],
  ["Offline-friendly", "Designed to keep core features working with limited or unstable internet."],
];

const SYSTEM_INFO_UPCOMING = [
  "Core flows (upload, processing, content generation, planner and games) are being implemented and tested with real notes and sample syllabi.",
  "Interfaces, performance and feature coverage may change as feedback from students is collected.",
  "Setup documentation will be finalised after the first stable prototype.",
];

export function SystemInfoApp() {
  // position/width/textAlign/opacity override the global h4 rule in Windows7.css.
  const sectionTitle = {
    margin: "18px 0 8px",
    fontSize: 15,
    color: "#38bdf8",
    position: "static",
    width: "auto",
    textAlign: "left",
    opacity: 1,
  };
  const bodyText = { margin: 0, fontSize: 14, lineHeight: 1.6, color: "#cbd5e1" };
  const listStyle = { margin: 0, paddingLeft: 18, fontSize: 14, lineHeight: 1.6, color: "#cbd5e1" };

  return (
    <div
      style={{
        boxSizing: "border-box",
        width: "100%",
        maxWidth: 560,
        height: "100%",
        maxHeight: "100%",
        margin: "0 auto",
        padding: 16,
        overflowY: "auto",
        overflowWrap: "anywhere",
        borderRadius: 16,
        background: "rgba(15, 23, 42, 0.9)",
        border: "1px solid rgba(148, 163, 184, 0.25)",
        color: "#e5e7eb",
      }}
    >
      <h3 style={{ margin: "0 0 4px" }}>System Info</h3>
      <p style={{ ...bodyText, color: "#e5e7eb" }}>
        <strong>PrepIQ – The AI Powered StudyMate</strong>
      </p>
      <ul style={{ ...listStyle, marginTop: 8 }}>
        <li>OS: Windows 7 (Sim)</li>
        <li>Status: Initial prototype, under active development</li>
        <li>Built with: React, Python (Flask) and a retrieval-augmented generation (RAG) pipeline</li>
      </ul>

      <h4 style={sectionTitle}>Why PrepIQ?</h4>
      <p style={bodyText}>
        PrepIQ is made for students who often have no access to coaching classes, mentors or proper
        academic guidance, especially in rural and semi-urban areas. It uses the resources a student
        already has — class notes, textbook pages and syllabus — and turns them into structured,
        motivating and exam-focused preparation support.
      </p>

      <h4 style={sectionTitle}>Features</h4>
      <ul style={listStyle}>
        {SYSTEM_INFO_FEATURES.map(([title, description]) => (
          <li key={title}>
            <strong style={{ color: "#e5e7eb" }}>{title}:</strong> {description}
          </li>
        ))}
      </ul>

      <h4 style={sectionTitle}>How it works</h4>
      <p style={bodyText}>
        Upload your syllabus, textbook pages and notes; PrepIQ processes them, generates study
        material and answers from that material, and helps you learn, track progress and adapt
        your plan.
      </p>

      <h4 style={sectionTitle}>Upcoming</h4>
      <ul style={listStyle}>
        {SYSTEM_INFO_UPCOMING.map(item => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}
