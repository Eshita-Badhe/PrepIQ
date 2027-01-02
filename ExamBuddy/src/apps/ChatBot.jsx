// src/ChatbotAssistant.jsx - COMPLETE UPDATED CODE WITH PER-MESSAGE SPEAK BUTTONS
import React, { useEffect, useRef, useState, useCallback } from "react";

const threadActionStyle = {
  padding: "4px 6px",
  border: "none",
  borderRadius: "6px",
  background: "transparent",
  color: "#9ca3af",
  cursor: "pointer",
  fontSize: "0.85rem",
  flexShrink: 0,
};

export default function ChatBot({ username }) {
  const recognitionRef = useRef(null);
  const synthesisRef = useRef(null);
  const inputRef = useRef(null);

  const [threads, setThreads] = useState([]); // [{id, title}]
  const [activeThreadId, setActiveThreadId] = useState(null);
  const [messages, setMessages] = useState([
    { from: "bot", text: "Hi, I am your assistant. How can I help you?" },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [editingIndex, setEditingIndex] = useState(null);
  const [editText, setEditText] = useState("");
  const [renamingId, setRenamingId] = useState(null);
  const [renameText, setRenameText] = useState("");
  const [isListening, setIsListening] = useState(false);
  const [speakingMessageIndex, setSpeakingMessageIndex] = useState(null);

  // Auto-expand the multiline input (up to ~4 lines), keeping entered text.
  useEffect(() => {
    const textarea = inputRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`;
  }, [input]);

  // Initialize speech recognition and synthesis
  useEffect(() => {
    if ('webkitSpeechRecognition' in window || 'SpeechRecognition' in window) {
      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      recognitionRef.current = new SpeechRecognition();
      recognitionRef.current.continuous = false;
      recognitionRef.current.interimResults = false;
      recognitionRef.current.lang = 'en-US';

      recognitionRef.current.onstart = () => setIsListening(true);
      recognitionRef.current.onresult = (event) => {
        const transcript = event.results[0][0].transcript;
        // Append to anything already typed instead of replacing it.
        setInput(prev => (prev.trim() ? `${prev.trimEnd()} ${transcript}` : transcript));
        setIsListening(false);
        recognitionRef.current.stop();
      };
      recognitionRef.current.onerror = (event) => {
        console.error('Speech recognition error:', event.error);
        setIsListening(false);
        recognitionRef.current.stop();
      };
      recognitionRef.current.onend = () => setIsListening(false);
    }

    if ('speechSynthesis' in window) {
      synthesisRef.current = window.speechSynthesis;
    }

    return () => {
      recognitionRef.current?.stop();
      synthesisRef.current?.cancel();
    };
  }, []);

  // Speak specific message by index
  const speakMessage = useCallback((messageIndex) => {
    if (!synthesisRef.current) {
      alert('Speech synthesis not supported in this browser');
      return;
    }

    // Clicking the speaking message stops it; clicking another switches to it.
    if (speakingMessageIndex === messageIndex) {
      synthesisRef.current.cancel();
      setSpeakingMessageIndex(null);
      return;
    }
    if (speakingMessageIndex !== null) {
      synthesisRef.current.cancel();
    }

    const msg = messages[messageIndex];
    if (!msg || msg.from !== "bot") return;

    const utterance = new SpeechSynthesisUtterance(msg.text);
    
    utterance.onstart = () => setSpeakingMessageIndex(messageIndex);
    // Guard against a cancelled utterance clearing the new message's state.
    utterance.onend = () =>
      setSpeakingMessageIndex(prev => (prev === messageIndex ? null : prev));
    utterance.onerror = () =>
      setSpeakingMessageIndex(prev => (prev === messageIndex ? null : prev));

    // Prefer natural voices
    const voices = synthesisRef.current.getVoices();
    const preferredVoice = voices.find(voice => 
      voice.name.toLowerCase().includes('google') || 
      voice.name.toLowerCase().includes('microsoft') || 
      voice.lang.startsWith('en-')
    );
    if (preferredVoice) {
      utterance.voice = preferredVoice;
    }

    utterance.rate = 0.9;
    utterance.pitch = 1;
    utterance.volume = 1;

    synthesisRef.current.speak(utterance);
  }, [messages, speakingMessageIndex]);

  // Voice input toggle
  const toggleVoiceInput = useCallback(() => {
    if (!recognitionRef.current) {
      alert('Speech recognition not supported in this browser');
      return;
    }

    if (isListening) {
      recognitionRef.current.stop();
    } else {
      try {
        recognitionRef.current.start();
      } catch (e) {
        // Already started; the onstart/onend handlers keep state in sync.
        console.error('Speech recognition start error:', e);
      }
    }
  }, [isListening]);

  // Load thread list on mount
  useEffect(() => {
    async function loadThreads() {
      try {
        const res = await fetch(
          `http://localhost:5000/api/chat-threads?username=${encodeURIComponent(username)}`
        );
        const data = await res.json();
        setThreads(data.threads || []);
      } catch (e) {
        console.error("Error loading threads", e);
      }
    }
    if (username) {
      loadThreads();
    }
  }, [username]);

  // Load messages when activeThreadId changes
  useEffect(() => {
    async function loadThreadMessages() {
      if (!activeThreadId) return;
      try {
        const res = await fetch(`http://localhost:5000/api/chat-threads/${activeThreadId}`);
        const data = await res.json();
        setMessages(
          data.messages?.length
            ? data.messages
            : [{ from: "bot", text: "Hi, I am your assistant. How can I help you?" }]
        );
      } catch (e) {
        console.error("Error loading thread messages", e);
      }
    }
    loadThreadMessages();
  }, [activeThreadId]);

  // Auto-save current thread when tab/window closes
  useEffect(() => {
    function handleBeforeUnload(event) {
      if (!username) return;

      const userMessages = messages.filter(m => m.from === "user");
      if (userMessages.length === 0) return;

      const firstUser = userMessages[0];
      const title =
        threads.find(t => t.id === activeThreadId)?.title ||
        firstUser.text.slice(0, 40);

      const payload = {
        username,
        thread_id: activeThreadId,
        title,
        messages,
      };

      const blob = new Blob([JSON.stringify(payload)], {
        type: "application/json",
      });

      navigator.sendBeacon("http://localhost:5000/api/chat-threads", blob);
    }

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [messages, activeThreadId, username, threads]);

  async function saveThread(updatedMessages) {
    if (!username) return;
    const userMessages = updatedMessages.filter(m => m.from === "user");
    if (userMessages.length === 0) return;

    const firstUser = userMessages[0];
    // Keep a renamed title instead of overwriting it on every save.
    const title =
      threads.find(t => t.id === activeThreadId)?.title ||
      firstUser.text.slice(0, 40);
    try {
      const res = await fetch("http://localhost:5000/api/chat-threads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username,
          thread_id: activeThreadId,
          title,
          messages: updatedMessages,
        }),
      });
      const data = await res.json();
      if (data.thread) {
        setActiveThreadId(data.thread.id);
        setThreads(prev => {
          const others = prev.filter(t => t.id !== data.thread.id);
          return [data.thread, ...others];
        });
      }
    } catch (e) {
      console.error("Error saving thread", e);
    }
  }

  async function startNewThread() {
    if (messages.length > 1) {
      await saveThread(messages);
    }
    setActiveThreadId(null);
    setMessages([
      { from: "bot", text: "Hi, I am your assistant. How can I help you?" },
    ]);
  }

  // Send `history` (ending with the user message to answer) to the existing
  // /chat endpoint and append + persist the bot reply.
  async function requestReply(history) {
    const lastUser = [...history].reverse().find(m => m.from === "user");
    if (!lastUser) return;

    setMessages(history);
    setLoading(true);
    try {
      const res = await fetch("http://localhost:5000/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: lastUser.text,
          username,
          history: history.map(m => ({
            role: m.from === "user" ? "user" : "assistant",
            content: m.text,
          })),
          agentic: true,
        }),
      });

      const data = await res.json();
      const botText = data.reply ?? "Error: no reply from server";
      const updatedMessages = [...history, { from: "bot", text: botText }];
      setMessages(updatedMessages);

      await saveThread(updatedMessages);
    } catch (err) {
      setMessages(prev => [
        ...prev,
        { from: "bot", text: "Error contacting server." },
      ]);
    } finally {
      setLoading(false);
    }
  }

  async function handleSend(e) {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || loading) return;

    setInput("");
    await requestReply([...messages, { from: "user", text: trimmed }]);
  }

  // Enter sends; Shift+Enter inserts a new line (default textarea behaviour).
  function handleInputKeyDown(e) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSend(e);
    }
  }

  function startEditing(index) {
    setEditingIndex(index);
    setEditText(messages[index].text);
  }

  // Editing a user message drops the replies after it and asks again.
  async function saveEdit() {
    const trimmed = editText.trim();
    if (!trimmed || loading || editingIndex === null) return;
    const history = [
      ...messages.slice(0, editingIndex),
      { from: "user", text: trimmed },
    ];
    setEditingIndex(null);
    setEditText("");
    await requestReply(history);
  }

  // Regenerate the reply to the most recent user message.
  async function regenerateReply() {
    if (loading) return;
    const lastUserIndex = messages.map(m => m.from).lastIndexOf("user");
    if (lastUserIndex === -1) return;
    await requestReply(messages.slice(0, lastUserIndex + 1));
  }

  async function renameThread(threadId) {
    const title = renameText.trim();
    if (!title) return;
    try {
      const res = await fetch(
        `http://localhost:5000/api/chat-threads/${threadId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username, title }),
        }
      );
      if (!res.ok) throw new Error(`Rename failed: ${res.status}`);
      const data = await res.json();
      setThreads(prev =>
        prev.map(t => (t.id === threadId ? { ...t, title: data.thread.title } : t))
      );
      setRenamingId(null);
      setRenameText("");
    } catch (e) {
      console.error("Error renaming thread", e);
      alert("Could not rename this chat. Please try again.");
    }
  }

  async function deleteThread(threadId) {
    if (!window.confirm("Delete this chat thread? This cannot be undone.")) return;
    try {
      const res = await fetch(
        `http://localhost:5000/api/chat-threads/${threadId}?username=${encodeURIComponent(username)}`,
        { method: "DELETE" }
      );
      if (!res.ok) throw new Error(`Delete failed: ${res.status}`);
      setThreads(prev => prev.filter(t => t.id !== threadId));
      if (threadId === activeThreadId) {
        setActiveThreadId(null);
        setMessages([
          { from: "bot", text: "Hi, I am your assistant. How can I help you?" },
        ]);
      }
    } catch (e) {
      console.error("Error deleting thread", e);
      alert("Could not delete this chat. Please try again.");
    }
  }

  // Follow the existing app navigation pattern (see App.jsx "openChatbot").
  function openVoiceBot() {
    window.dispatchEvent(
      new CustomEvent("openVoiceBot", { detail: { username } })
    );
  }

  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        background: "#050509",
        color: "#f5f5f5",
        borderRadius: "20px",
        fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
      }}
    >
      {/* Left: threads list */}
      <div
        style={{
          width: "30%",
          maxWidth: "200px",
          borderRight: "1px solid rgba(255,255,255,0.08)",
          background: "rgba(5,5,10,0.98)",
          padding: "10px",
          boxSizing: "border-box",
          display: "flex",
          flexDirection: "column",
          gap: "10px",
          borderTopLeftRadius: "20px",
          borderBottomLeftRadius: "20px",
        }}
      >
        <div
          style={{
            fontSize: "0.9rem",
            fontWeight: 600,
            color: "#9ca3af",
            textTransform: "uppercase",
            letterSpacing: "0.06em",
          }}
        >
          Chats
        </div>

        <button
          onClick={startNewThread}
          style={{
            padding: "6px 10px",
            borderRadius: "9999px",
            border: "1px solid #3b82f6",
            background: "#020617",
            color: "#f9fafb",
            fontSize: "0.9rem",
            fontWeight: 600,
            cursor: "pointer",
            marginBottom: "6px",
          }}
        >
          + New chat
        </button>

        <div style={{ flex: 1, overflowY: "auto" }}>
          {threads.map(t => (
            <div
              key={t.id}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "2px",
                borderRadius: "8px",
                marginBottom: "4px",
                background: t.id === activeThreadId ? "#111827" : "transparent",
              }}
            >
              {renamingId === t.id ? (
                <>
                  <input
                    value={renameText}
                    onChange={e => setRenameText(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === "Enter") renameThread(t.id);
                      if (e.key === "Escape") setRenamingId(null);
                    }}
                    maxLength={80}
                    autoFocus
                    aria-label="New chat title"
                    style={{
                      flex: 1,
                      minWidth: 0,
                      padding: "6px 8px",
                      borderRadius: "6px",
                      border: "1px solid #3b82f6",
                      background: "#020617",
                      color: "#f9fafb",
                      fontSize: "0.9rem",
                      outline: "none",
                    }}
                  />
                  <button
                    onClick={() => renameThread(t.id)}
                    title="Save title"
                    aria-label="Save title"
                    style={threadActionStyle}
                  >
                    ✓
                  </button>
                  <button
                    onClick={() => setRenamingId(null)}
                    title="Cancel rename"
                    aria-label="Cancel rename"
                    style={threadActionStyle}
                  >
                    ✕
                  </button>
                </>
              ) : (
                <>
                  <button
                    onClick={() => setActiveThreadId(t.id)}
                    title={t.title}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      textAlign: "left",
                      padding: "8px 10px",
                      borderRadius: "8px",
                      border: "none",
                      cursor: "pointer",
                      background: "transparent",
                      color: t.id === activeThreadId ? "#f9fafb" : "#9ca3af",
                      fontSize: "0.9rem",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {t.title}
                  </button>
                  <button
                    onClick={() => {
                      setRenamingId(t.id);
                      setRenameText(t.title);
                    }}
                    title="Rename chat"
                    aria-label={`Rename chat: ${t.title}`}
                    style={threadActionStyle}
                  >
                    ✏️
                  </button>
                  <button
                    onClick={() => deleteThread(t.id)}
                    title="Delete chat"
                    aria-label={`Delete chat: ${t.title}`}
                    style={threadActionStyle}
                  >
                    🗑️
                  </button>
                </>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Right: chat UI */}
      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          background: "rgba(57, 57, 57, 0.71)",
          borderTopRightRadius: "20px",
          borderBottomRightRadius: "20px",
        }}
      >
        <div
          style={{
            padding: "10px 14px",
            borderBottom: "1px solid rgba(255,255,255,0.05)",
            background: "linear-gradient(90deg, rgba(34,76,160,0.9), rgba(10,30,70,0.9))",
            fontWeight: 1000,
            fontSize: "1.1rem",
            borderTopRightRadius: "20px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "8px",
          }}
        >
          <span>Chatbot Assistant</span>
          <button
            type="button"
            onClick={openVoiceBot}
            title="Open VoiceBot"
            style={{
              padding: "6px 12px",
              borderRadius: "9999px",
              border: "1px solid rgba(255,255,255,0.35)",
              background: "rgba(2,6,23,0.55)",
              color: "#f9fafb",
              fontSize: "0.85rem",
              fontWeight: 600,
              cursor: "pointer",
              whiteSpace: "nowrap",
            }}
          >
            🎙️ VoiceBot
          </button>
        </div>

        <div
          style={{
            flex: 1,
            padding: "10px",
            overflowY: "auto",
            fontSize: "1.2rem",
          }}
        >
          {messages.map((m, i) => (
            <div
              key={i}
              style={{
                display: "flex",
                justifyContent: m.from === "user" ? "flex-end" : "flex-start",
                marginBottom: "12px",
                alignItems: "flex-start",
              }}
            >
              <div
                style={{
                  display: "flex",
                  flexDirection: m.from === "user" ? "row-reverse" : "row",
                  gap: "8px",
                  maxWidth: "85%",
                }}
              >
                {/* 🔊 SPEAK BUTTON - ONLY FOR BOT MESSAGES */}
                {m.from === "bot" && (
                  <button
                    onClick={() => speakMessage(i)}
                    title={speakingMessageIndex === i ? "Stop speaking" : "Read this message aloud"}
                    style={{
                      padding: "6px",
                      borderRadius: "50%",
                      border: "none",
                      background: speakingMessageIndex === i 
                        ? "rgba(59,130,246,0.7)" 
                        : "#666",
                      color: "#fff",
                      cursor: "pointer",
                      fontSize: "1rem",
                      minWidth: "32px",
                      height: "32px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      transition: "all 0.2s ease",
                      opacity: speakingMessageIndex !== null && speakingMessageIndex !== i ? 0.4 : 1,
                    }}
                  >
                   🔊
                  </button>
                )}

                {/* MESSAGE BUBBLE / INLINE EDITOR */}
                {editingIndex === i ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: "6px", minWidth: "220px" }}>
                    <textarea
                      value={editText}
                      onChange={e => setEditText(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          saveEdit();
                        }
                        if (e.key === "Escape") setEditingIndex(null);
                      }}
                      autoFocus
                      rows={3}
                      aria-label="Edit message"
                      style={{
                        padding: "8px 12px",
                        borderRadius: "12px",
                        border: "1px solid #3b82f6",
                        background: "rgba(5,10,25,0.9)",
                        color: "#f5f5f5",
                        outline: "none",
                        fontSize: "1rem",
                        fontFamily: "inherit",
                        resize: "vertical",
                      }}
                    />
                    <div style={{ display: "flex", gap: "6px", justifyContent: "flex-end" }}>
                      <button
                        type="button"
                        onClick={() => setEditingIndex(null)}
                        style={{
                          padding: "4px 12px",
                          borderRadius: "9999px",
                          border: "1px solid rgba(255,255,255,0.3)",
                          background: "transparent",
                          color: "#f5f5f5",
                          cursor: "pointer",
                          fontSize: "0.85rem",
                        }}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={saveEdit}
                        disabled={loading || !editText.trim()}
                        style={{
                          padding: "4px 12px",
                          borderRadius: "9999px",
                          border: "none",
                          background: loading || !editText.trim() ? "#666" : "#2f6ab8",
                          color: "#fff",
                          cursor: loading || !editText.trim() ? "default" : "pointer",
                          fontSize: "0.85rem",
                          fontWeight: 600,
                        }}
                      >
                        Save &amp; resend
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    style={{
                      padding: "8px 12px",
                      borderRadius: "12px",
                      background: m.from === "user"
                        ? "rgba(70,130,240,0.9)"
                        : "rgba(40,50,80,0.9)",
                      whiteSpace: "pre-wrap",
                      minHeight: "32px",
                      display: "flex",
                      alignItems: "center",
                      wordBreak: "break-word",
                    }}
                  >
                    {m.text}
                  </div>
                )}

                {/* ✏️ EDIT BUTTON - ONLY FOR USER MESSAGES */}
                {m.from === "user" && editingIndex !== i && (
                  <button
                    type="button"
                    onClick={() => startEditing(i)}
                    disabled={loading}
                    title="Edit message"
                    aria-label="Edit message"
                    style={{
                      padding: "6px",
                      borderRadius: "50%",
                      border: "none",
                      background: "#666",
                      color: "#fff",
                      cursor: loading ? "default" : "pointer",
                      fontSize: "0.85rem",
                      minWidth: "32px",
                      height: "32px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      opacity: loading ? 0.5 : 1,
                    }}
                  >
                    ✏️
                  </button>
                )}

                {/* ↻ REGENERATE - ONLY FOR THE LATEST BOT REPLY */}
                {m.from === "bot" &&
                  i === messages.length - 1 &&
                  messages.some(msg => msg.from === "user") && (
                    <button
                      type="button"
                      onClick={regenerateReply}
                      disabled={loading}
                      title="Regenerate response"
                      aria-label="Regenerate response"
                      style={{
                        padding: "6px",
                        borderRadius: "50%",
                        border: "none",
                        background: "#666",
                        color: "#fff",
                        cursor: loading ? "default" : "pointer",
                        fontSize: "1rem",
                        minWidth: "32px",
                        height: "32px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        opacity: loading ? 0.5 : 1,
                      }}
                    >
                      ↻
                    </button>
                  )}
              </div>
            </div>
          ))}
          {loading && (
            <div style={{ fontSize: 12, opacity: 0.7 }}>
              Assistant is typing…
            </div>
          )}
        </div>

        {/* INPUT FORM */}
        <form
          onSubmit={handleSend}
          style={{
            display: "flex",
            borderTop: "1px solid rgba(255,255,255,0.08)",
            padding: "8px",
            gap: "8px",
            alignItems: "flex-end",
          }}
        >
        <div style={{ 
          flex: 1, 
          position: "relative",
          width: "100%",
          padding: "2px 10px",
          borderRadius: "20px",
          border: "1px solid rgba(255,255,255,0.18)",
          background: "rgba(5,10,25,0.9)",
        }}>
          <textarea
            ref={inputRef}
            className="chat-input"
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="Type your message... (Enter to send, Shift+Enter for a new line)"
            style={{
              width: "100%",
              border: "none",
              background: "rgba(5,10,25,0.9)",
              color: "#f5f5f5",
              outline: "none",
              fontSize: "1rem",
              lineHeight: "1.4",
              resize: "none", 
              fontFamily: "inherit",
              minHeight: "48px",
              maxHeight: "160px",  // ~4 lines max, then scrolls
              overflowY: "auto",
              scrollbarWidth: "thin",
              scrollbarColor: "#1f2937 #111827",
            }}
            rows={1}
          />
        </div>

          {/* 🎤 VOICE INPUT BUTTON */}
          <button
            type="button"
            onClick={toggleVoiceInput}
            disabled={loading}
            title={isListening ? "Stop listening" : "Voice input"}
            style={{
              padding: "8px",
              borderRadius: "50%",
              border: "none",
              background: isListening ? "rgba(70,130,240,0.9)": "#666",
              color: "#fff",
              cursor: loading ? "default" : "pointer",
              fontSize: "1.1rem",
              width: "36px",
              height: "36px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              opacity: loading ? 0.5 : 1,
              transition: "all 0.2s ease",
            }}
          >
            🎤
          </button>
          <button
            type="submit"
            disabled={loading || !input.trim()}
            style={{
              padding: "8px 16px",
              borderRadius: "20px",
              border: "none",
              background: (loading || !input.trim()) ? "#666" : "#2f6ab8",
              color: "#fff",
              cursor: (loading || !input.trim()) ? "default" : "pointer",
              fontWeight: 600,
              fontSize: "1rem",
              whiteSpace: "nowrap",
              transition: "all 0.2s ease",
            }}
          >
            Send
          </button>
        </form>
      </div>
    </div>
  );
}
