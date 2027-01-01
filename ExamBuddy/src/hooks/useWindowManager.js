import { useState, useRef } from "react";

export function useWindowManager() {
  const [wins, setWins] = useState([]);
  const [z, setZ] = useState([]); // Z-index stack
  const next = useRef(1);

  function openWindow({ name, content, w = 520, h = 400, centered = true }) {
    const id = next.current++;
    const winW = typeof window !== "undefined" ? window.innerWidth : 1200;
    const winH = typeof window !== "undefined" ? window.innerHeight : 800;
    // Fit the window inside the desktop (48px taskbar, 8px edge gap) so
    // small viewports never open a clipped window
    w = Math.min(w, Math.max(240, winW - 16));
    h = Math.min(h, Math.max(200, winH - 48 - 16));
    // Random offset so windows don't stack perfectly on top of each other
    const rawX = centered ? (winW - w) / 2 + (Math.random() - 0.5) * 40 : 120 + Math.random() * 200;
    const rawY = centered ? (winH - 48 - h) / 2 + (Math.random() - 0.5) * 40 : 80 + Math.random() * 120;
    const x = Math.min(Math.max(8, rawX), Math.max(8, winW - w - 8));
    const y = Math.min(Math.max(8, rawY), Math.max(8, winH - 48 - h - 8));
    
    const win = { id, name, content, x, y, w, h, state: "normal" };
    setWins((s) => [...s, win]);
    setZ((s) => [...s, id]);
    return id;
  }

  function closeWindow(id) { 
    setWins((s) => s.filter((w) => w.id !== id)); 
    setZ((s) => s.filter((x) => x !== id)); 
  }

  function minimizeWindow(id) { 
    setWins((s) => s.map((w) => (w.id === id ? { ...w, state: "minimized" } : w))); 
  }

  function maximizeWindow(id) { 
    setWins((s) => s.map((w) => (w.id === id ? { ...w, state: w.state === "maximized" ? "normal" : "maximized" } : w))); 
    focusWindow(id);
  }

  function focusWindow(id) { 
    setZ((s) => [...s.filter((x) => x !== id), id]); 
  }

  function updateWindow(id, patch) { 
    setWins((s) => s.map((w) => (w.id === id ? { ...w, ...patch } : w))); 
  }

  return { wins, openWindow, closeWindow, minimizeWindow, maximizeWindow, focusWindow, updateWindow, z };
}
