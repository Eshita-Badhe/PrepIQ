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
export function SystemInfoApp() {
  return (<div><h3>System Info</h3><ul><li>OS: Windows 7 (Sim)</li></ul></div>);
}
