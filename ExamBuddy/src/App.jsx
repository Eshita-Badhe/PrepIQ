// src/App.jsx
import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useWindowManager } from "./hooks/useWindowManager";
import { Win } from "./components/Window";
import ProfileApp from "./apps/ProfileApp";
import UploadDocs from "./apps/Upload";
import ChatBot from "./apps/ChatBot";
import { Explorer } from "./apps/ExplorerApp";
import FileViewerApp from "./apps/FileViewerApp";
import "./styles/win7.css";
import wallpaperImg from "./assets/wallpaper.jpg";
import { DraggableCalendar, renderYearCalendar } from "./components/Calendar";
import GenerateNotes from "./apps/GenerateNotes";
import GenerateMindMap from "./apps/GenerateMindMaps";
import SettingsApp from "./apps/SettingsApp";
import {
  loadSettings,
  saveSettings,
  subscribeSettings,
} from "./apps/settingsStore";
import FeedbackApp from "./apps/FeedbackApp";
import GamesApp from "./apps/GamesApp";
import VoiceBotApp from "./apps/VoiceBot";
import PlannerApp from "./apps/PlannerApp";
import NewsApp from "./apps/NewsApp";
import BrowserApp from "./apps/BrowserApp";
import NotepadApp from "./apps/Notepad";
import NetworkApp from "./apps/NetworkApp";
import TodoApp from "./apps/TodoApp";
import RecycleBinApp from "./apps/RecycleBinApp";
import { CalculatorApp, SystemInfoApp } from "./apps/SystemApps";
import { loadTodos, subscribeTodos } from "./apps/todoStore";
import {
  deriveNotifications,
  loadReadNotificationIds,
  saveReadNotificationIds,
  unreadCount,
} from "./apps/notifications";

import START_ORB from "./assets/icons/start.png";

// Icons from Flaticon
import myComputerIcon from "./assets/icons/folder.png";
import recycleBinIcon from "./assets/icons/recycle-bin.png";
import userProfileIcon from "./assets/icons/profile.png";
import settingsIcon from "./assets/icons/settings.png";
import uploadDocsIcon from "./assets/icons/upload.png";
import notesIcon from "./assets/icons/notepad.png";
import generateNotesIcon from "./assets/icons/generate-notes.png";
import chatBotIcon from "./assets/icons/chatbot.png";
import voiceBotIcon from "./assets/icons/voicebot.png";
import plannerIcon from "./assets/icons/planner.png";
import scheduleIcon from "./assets/icons/calendar.png";
import gamesIcon from "./assets/icons/puzzle.png";
import todoIcon from "./assets/icons/checklist.png";
import studyDiaryIcon from "./assets/icons/diary.png";
import newsIcon from "./assets/icons/news.png";
import feedbackIcon from "./assets/icons/feedback.png";
import msgIcon from "./assets/icons/msg.png";
import windowsIcon from "./assets/icons/windows.png";
// Desktop Icons
const desktopIcons = [
  { id: "mycomp",      title: "My Computer",      icon: myComputerIcon,   app: "Explorer" },
  { id: "recycle",     title: "Recycle Bin",      icon: recycleBinIcon,   app: "RecycleBin" },
  { id: "profile",     title: "My Profile",       icon: userProfileIcon,  app: "Profile" },
  { id: "settings",    title: "Settings",         icon: settingsIcon,     app: "Settings" },
  { id: "upload",      title: "Upload Documents", icon: uploadDocsIcon,   app: "UploadDocs" },
  { id: "notes",       title: "Take Notes",       icon: notesIcon,        app: "Notepad" },
  { id: "genNotes",    title: "Generate Notes",   icon: generateNotesIcon,app: "GenerateNotes" },
  { id: "chatbot",     title: "ChatBot",          icon: chatBotIcon,      app: "ChatBot" },
  { id: "voicebot",    title: "VoiceBot",         icon: voiceBotIcon,     app: "VoiceBot" },
  { id: "planner",     title: "Planner",          icon: plannerIcon,      app: "Planner" },
  { id: "schedule",    title: "Schedule",         icon: scheduleIcon,     app: "Schedule" },
  { id: "games",       title: "Games",            icon: gamesIcon,        app: "Games" },
  { id: "todo",        title: "To Do",            icon: todoIcon,         app: "Todo" },
  { id: "studyDiary",  title: "Study Diary",      icon: studyDiaryIcon,   app: "StudyDiary" },
  { id: "news",        title: "News",             icon: newsIcon,         app: "News" },
  { id: "msg",         title: "Message",          icon: msgIcon,          app: "Message"},
  { id: "feedback",    title: "Feedback",         icon: feedbackIcon,     app: "Feedback" },
];

// App registry. Every desktop icon and Start-menu entry must resolve here —
// RecycleBin, Todo, StudyDiary, Schedule, Calculator and System Info used
// to fall through to "App not found".
const appRegistry = {
  Profile: ProfileApp,
  Explorer: Explorer,
  RecycleBin: RecycleBinApp,
  ChatBot: ChatBot,
  UploadDocs: UploadDocs,
  GenerateNotes: GenerateNotes,
  GenerateMindMap: GenerateMindMap,
  FileViewerApp: FileViewerApp,
  Notepad: NotepadApp,
  Browser: BrowserApp,
  Settings: SettingsApp,
  Feedback: FeedbackApp,
  Games: GamesApp,
  VoiceBot: VoiceBotApp,
  Planner: PlannerApp,
  Schedule: PlannerApp,
  Todo: TodoApp,
  StudyDiary: () => <TodoApp mode="diary" />,
  News: NewsApp,
  Message: NetworkApp,
  Calculator: CalculatorApp,
  "System Info": SystemInfoApp,
};

// Complete list of user-launchable apps for the Start menu, with the same
// meaningful icons as the desktop. FileViewerApp is intentionally absent:
// it needs a file path and is opened from Explorer.
const APP_CATALOG = [
  { name: "Explorer", label: "My Computer", icon: myComputerIcon },
  { name: "RecycleBin", label: "Recycle Bin", icon: recycleBinIcon },
  { name: "Profile", label: "My Profile", icon: userProfileIcon },
  { name: "Settings", label: "Settings", icon: settingsIcon },
  { name: "UploadDocs", label: "Upload Documents", icon: uploadDocsIcon },
  { name: "Notepad", label: "Take Notes", icon: notesIcon },
  { name: "GenerateNotes", label: "Generate Notes", icon: generateNotesIcon },
  { name: "GenerateMindMap", label: "Generate Mind Map", emoji: "🧠" },
  { name: "ChatBot", label: "ChatBot", icon: chatBotIcon },
  { name: "VoiceBot", label: "VoiceBot", icon: voiceBotIcon },
  { name: "Planner", label: "Planner", icon: plannerIcon },
  { name: "Schedule", label: "Schedule", icon: scheduleIcon },
  { name: "Games", label: "Games", icon: gamesIcon },
  { name: "Todo", label: "To Do", icon: todoIcon },
  { name: "StudyDiary", label: "Study Diary", icon: studyDiaryIcon },
  { name: "News", label: "News", icon: newsIcon },
  { name: "Message", label: "Message", icon: msgIcon },
  { name: "Feedback", label: "Feedback", icon: feedbackIcon },
  { name: "Browser", label: "Resource Browser", emoji: "🌐" },
  { name: "Calculator", label: "Calculator", emoji: "🧮" },
  { name: "System Info", label: "System Info", icon: windowsIcon },
];

function appMeta(name) {
  return (
    APP_CATALOG.find((entry) => entry.name === name) || {
      name,
      label: name,
      emoji: "🗔",
    }
  );
}

/* ====== Taskbar (Win7-style) ======= */

function Taskbar({
  wins,
  z,
  minimizeWindow,
  updateWindow,
  focusWindow,
  onStartMenu,
  isStartMenuOpen,
  darkMode,
  onToggleTheme,
  time,
  date,
  onToggleCalendar,
  notificationCount,
  notificationsOpen,
  onToggleNotifications,
}) {
  return (
    <div className={`taskbar${darkMode ? " dark" : ""}`}>
      {/* Start button + open-app buttons (shrinks/scrolls, never overflows) */}
      <div className="taskbar-left">
        <button
          type="button"
          className="start-button"
          onClick={(e) => {
            e.stopPropagation();
            onStartMenu();
          }}
          aria-pressed={isStartMenuOpen}
          aria-label="Start menu"
          title="Start"
        >
          <span className="start-orb">
            <img src={START_ORB} alt="" />
          </span>
          <span className="start-label">Start</span>
        </button>

        <div
          className="taskbar-buttons"
          role="toolbar"
          aria-label="Open applications"
        >
          {wins.map((w) => (
            <button
              type="button"
              key={w.id}
              title={w.name}
              className={`taskbar-button${
                z[z.length - 1] === w.id ? " active" : ""
              }${w.state === "minimized" ? " minimized" : ""}`}
              onClick={() => {
                if (w.state === "minimized") {
                  updateWindow(w.id, { state: "normal" });
                  focusWindow(w.id);
                } else if (z[z.length - 1] === w.id) {
                  minimizeWindow(w.id);
                } else {
                  focusWindow(w.id);
                }
              }}
            >
              <span className="taskbar-icon" aria-hidden="true">
                {w.icon ? (
                  <img src={w.icon} alt="" />
                ) : (
                  <span>{w.emoji || "🗔"}</span>
                )}
              </span>
              <span className="taskbar-label">{w.name}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Right side: notifications, theme, clock */}
      <div className="taskbar-right">
        <button
          type="button"
          className="tray-btn notification-btn"
          title="Notifications"
          aria-label={
            notificationCount > 0
              ? `Notifications, ${notificationCount} unread`
              : "Notifications"
          }
          aria-pressed={notificationsOpen}
          onClick={(e) => {
            e.stopPropagation();
            onToggleNotifications();
          }}
        >
          🔔
          {notificationCount > 0 && (
            <span className="notification-badge">{notificationCount}</span>
          )}
        </button>
        <button
          type="button"
          className="tray-btn"
          title={darkMode ? "Light mode" : "Dark mode"}
          aria-label={darkMode ? "Switch to light mode" : "Switch to dark mode"}
          onClick={onToggleTheme}
        >
          {darkMode ? "🌞" : "🌙"}
        </button>

        <div
          className="taskbar-clock"
          title="Calendar"
          onClick={onToggleCalendar}
        >
          <div style={{ textAlign: "right" }}>{time}</div>
          <div style={{ fontSize: 11 }}>{date}</div>
        </div>
      </div>
    </div>
  );
}

/* ====== MAIN DESKTOP ======= */

export default function Win7Desktop() {
  const navigate = useNavigate();
  const {
    wins,
    openWindow,
    closeWindow,
    minimizeWindow,
    maximizeWindow,
    focusWindow,
    updateWindow,
    z,
  } = useWindowManager();

  const [startOpen, setStartOpen] = useState(false);
  // Theme + wallpaper come from the shared settings store (Settings app /
  // taskbar toggle), persisted in localStorage — see apps/settingsStore.js.
  const [darkMode, setDarkMode] = useState(
    () => loadSettings().theme === "dark"
  );
  const [background, setBackground] = useState(() => loadSettings().background);
  const [currentUser, setCurrentUser] = useState(null);

  const [time, setTime] = useState("");
  const [date, setDate] = useState("");
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [screensaverOpen, setScreensaverOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [todos, setTodos] = useState(loadTodos);
  const [readNotificationIds, setReadNotificationIds] = useState(
    loadReadNotificationIds
  );

  // power handlers
  function handleSignOut() {
    fetch("http://localhost:5000/api/logout", {
      method: "POST",
      credentials: "include",
    }).finally(() => {
      navigate("/boot");         
    });
  }

  function handleShutdown() {
    window.location.href = "about:blank";
  }

  function handleSleep() {
    setScreensaverOpen(true);
    setStartOpen(false);
  }
  
  useEffect(() => {
  const handleOpenChatbot = (e) => {
    const username = e?.detail?.username || "User";

    openWindow({
      name: "ChatBot",
      icon: chatBotIcon,
      title: "💬 Chatbot",
      content: () => <ChatBot username={username} />,
    });
  };

  window.addEventListener("openChatbot", handleOpenChatbot);
  return () => window.removeEventListener("openChatbot", handleOpenChatbot);
}, [openWindow]);


  // Apply settings changes live (Settings app, taskbar toggle, other tabs)
  useEffect(
    () =>
      subscribeSettings((settings) => {
        setDarkMode(settings.theme === "dark");
        setBackground(settings.background);
      }),
    []
  );

  // Notification badge/panel derive from real to-do + settings state
  useEffect(() => subscribeTodos(setTodos), []);

  function handleToggleTheme() {
    saveSettings({ theme: darkMode ? "light" : "dark" });
  }

  // clock
  useEffect(() => {
    const update = () => {
      const now = new Date();
      setTime(
        now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      );
      setDate(now.toLocaleDateString());
    };
    update();
    const int = setInterval(update, 1000);
    return () => clearInterval(int);
  }, []);

  // current user
  useEffect(() => {
    async function fetchMe() {
      try {
        const res = await fetch("http://localhost:5000/api/me", {
          credentials: "include",
        });
        const data = await res.json();
        console.log("Fetched /api/me:", data);
        if (data.authenticated) {
          setCurrentUser(data);
        }
      } catch (e) {
        console.error("Failed to fetch /api/me:", e);
      }
    }
    fetchMe();
  }, []);

  // Inject chatbot widget script once
  useEffect(() => {
    // config for the widget
    window.csbConfig = {
      botId: "bot_1766492473025_p6f9691itf", // or from props / API
    };

    const script = document.createElement("script");
    script.src = "http://localhost:5000/chat-widget.js";
    script.async = true;
    document.head.appendChild(script);

    return () => {
      // optional cleanup if this component ever unmounts
      script.remove();
    };
  }, []);

  function openAppByName(name, extraProps = {}) {
    const AppComponent =
      appRegistry[name] ||
      (() => (
        <div style={{ padding: 20 }}>
          <h3>App not found</h3>
        </div>
      ));

    const meta = appMeta(name);
    openWindow({
      name: meta.label,
      icon: meta.icon,
      emoji: meta.emoji,
      content: ({ openWindow: wmOpenWindow }) => {
        if (name === "UploadDocs") {
          return <UploadDocs username={currentUser?.username} />;
        }
        if (name === "ChatBot") {
          return <ChatBot username={currentUser?.username} />;
        }
        if (name === "Games") {
          return <GamesApp username={currentUser?.username} />;
        }
        if (name === "Profile") {
          return <ProfileApp user={currentUser} />;
        }
        if (name === "GenerateNotes") {
          return <GenerateNotes username={currentUser?.username} />;
        }
        if (name === "GenerateMindMap") {
          return <GenerateMindMap username={currentUser?.username} />;
        }
        if(name === "VoiceBot") {
          return <VoiceBotApp username={currentUser?.username} />;
        }
        return <AppComponent openWindow={wmOpenWindow} {...extraProps} />;
      },
    });

    setStartOpen(false);
    setNotificationsOpen(false);
  }

  const displayName = currentUser?.username || "User";

const allPrograms = APP_CATALOG;

  // Recently opened = apps with a window open right now (no invented list)
  const recent = [...new Set(wins.map((w) => w.name))].slice(0, 5);
  const rightLinks = [
    "Profile",
    "Explorer",
    "Todo",
    "StudyDiary",
    "Settings",
    "System Info",
    "Feedback",
  ];

  const filteredPrograms = allPrograms.filter(
    (p) =>
      p.label.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const notifications = deriveNotifications({
    todos,
    settings: { theme: darkMode ? "dark" : "light", background },
  });
  const unreadNotifications = unreadCount(notifications, readNotificationIds);

  function markNotificationRead(id) {
    setReadNotificationIds(
      saveReadNotificationIds([...readNotificationIds, id])
    );
  }

  function markAllNotificationsRead() {
    setReadNotificationIds(
      saveReadNotificationIds(notifications.map((n) => n.id))
    );
  }

  return (
    <div
      className={`win7-viewport${darkMode ? " dark" : ""}`}
      onClick={() => {
        setStartOpen(false);
        setNotificationsOpen(false);
      }}
    >
      <div
        className="wallpaper"
        style={{
          backgroundImage: `url("${background || wallpaperImg}")`,
        }}
      />

      {!background && (
        <div className="wallpaper-quote" aria-hidden="true">
          “Stay consistent. Small steps lead to big results.”
        </div>
      )}

      {/* Desktop Icons */}
      <div className="desktop-icons">
        {desktopIcons.map((item) => (
          <div key={item.id} className="icon" onDoubleClick={() => openAppByName(item.app)}>
            <img src={item.icon} alt={item.title} className="thumb" />
            <div className="title">{item.title}</div>
          </div>
        ))}
      </div>

      {/* Windows */}
      {wins.map((w) => (
        <Win
          key={w.id}
          win={{ ...w, zIndex: 200 + Math.max(0, z.indexOf(w.id)) }}
          focused={z[z.length - 1] === w.id}
          onFocus={focusWindow}
          onClose={closeWindow}
          onMinimize={minimizeWindow}
          onMaximize={maximizeWindow}
          onUpdate={updateWindow}
          openWindow={openWindow}
        />
      ))}

      {/* Taskbar */}
      <Taskbar
        wins={wins}
        z={z}
        minimizeWindow={minimizeWindow}
        updateWindow={updateWindow}
        focusWindow={focusWindow}
        onStartMenu={() => setStartOpen((s) => !s)}
        isStartMenuOpen={startOpen}
        darkMode={darkMode}
        onToggleTheme={handleToggleTheme}
        time={time}
        date={date}
        onToggleCalendar={() => setCalendarOpen((c) => !c)}
        notificationCount={unreadNotifications}
        notificationsOpen={notificationsOpen}
        onToggleNotifications={() => {
          setNotificationsOpen((open) => !open);
          setStartOpen(false);
        }}
      />

      {/* Start Menu */}
      {startOpen && (
        <div
          className="start-overlay"
          onClick={() => setStartOpen(false)}
        >
          <div
            className="start-menu"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Start menu"
          >
            {/* LEFT PANEL */}
            <div className="start-left">
              <div className="start-left-header">
                <div className="start-left-header-title">
                  <img src={START_ORB} alt="" className="start-header-icon" />
                  Programs
                </div>
                <div className="start-left-header-date">
                  {new Date().toLocaleDateString()}
                </div>
              </div>

              <div className="programs" aria-label="Pinned programs">
                {filteredPrograms.map((p) => (
                  <div
                    key={p.name}
                    className="program-tile"
                    onClick={() => openAppByName(p.name)}
                  >
                    <div className="program-icon">
                      {p.icon ? <img src={p.icon} alt="" /> : p.emoji}
                    </div>
                    <div style={{ fontSize: 13 }}>{p.label}</div>
                  </div>
                ))}
                {filteredPrograms.length === 0 && (
                  <div className="programs-empty">
                    No programs match "{searchQuery}"
                  </div>
                )}
              </div>

              {recent.length > 0 && (
                <div className="recent-section">
                  <div className="recent-title">Open now</div>
                  <div className="recent-list">
                    {recent.map((label) => {
                      const entry = APP_CATALOG.find(
                        (p) => p.label === label
                      );
                      return (
                        <div
                          key={label}
                          className="recent-item"
                          onClick={() =>
                            entry && openAppByName(entry.name)
                          }
                        >
                          {label}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="start-search">
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search programs and files"
                  aria-label="Start search"
                />
              </div>
            </div>


            {/* RIGHT PANEL */}
            <div className="start-right">
              <div className="user">
                <div
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 6,
                    background: "rgba(255,255,255,0.14)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  👤
                </div>
                <div>
                  <div className="user-name">Welcome, {displayName}</div>
                  <div
                    style={{
                      fontSize: 12,
                      opacity: 0.9,
                      color: "rgba(0, 0, 0, 1)",
                    }}
                  >
                     PrepIQ Win 7
                  </div>
                </div>
              </div>

              <ul>
                {rightLinks.map((l) => (
                  <li key={l}>
                    <button
                      className="link"
                      onClick={() => openAppByName(l)}
                    >
                      {appMeta(l).label}
                    </button>
                  </li>
                ))}
              </ul>

              <div className="start-footer">
                <div>
                  Signed in as <strong>{displayName}</strong>
                </div>
                <div className="power-buttons">
                  <button
                    className="power-btn"
                    onClick={handleSignOut}
                    title="Sign out"
                  >
                    ⎋ <span>Sign out</span>
                  </button>
                  <button
                    className="power-btn"
                    onClick={handleSleep}
                    title="Sleep"
                  >
                    🌙 <span>Sleep</span>
                  </button>
                  <button
                    className="power-btn"
                    onClick={handleShutdown}
                    title="Shut down"
                  >
                    ⏻ <span>Shut down</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Notification menu */}
      {notificationsOpen && (
        <div
          className="notification-panel"
          role="dialog"
          aria-label="Notifications"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="notification-head">
            <strong>Notifications</strong>
            {notifications.length > 0 && unreadNotifications > 0 && (
              <button type="button" onClick={markAllNotificationsRead}>
                Mark all read
              </button>
            )}
          </div>
          {notifications.length === 0 ? (
            <p className="notification-empty">
              No notifications. Open to-do tasks and your current theme /
              background will show up here.
            </p>
          ) : (
            <ul className="notification-list">
              {notifications.map((notice) => {
                const unread = !readNotificationIds.includes(notice.id);
                return (
                  <li key={notice.id}>
                    <button
                      type="button"
                      className={
                        unread
                          ? "notification-item unread"
                          : "notification-item"
                      }
                      onClick={() => {
                        markNotificationRead(notice.id);
                        openAppByName(notice.app);
                      }}
                    >
                      <span className="notification-title">
                        {unread && <span className="notification-dot" />}
                        {notice.title}
                      </span>
                      <span className="notification-body">{notice.body}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {/* Calendar popup */}
      {calendarOpen && (
        <DraggableCalendar onClose={() => setCalendarOpen(false)}>
          <div style={{ padding: 8 }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <div style={{ fontWeight: 700 }}>
                {new Date().getFullYear()}
              </div>
              <button
                onClick={() => setCalendarOpen(false)}
                style={{
                  border: "none",
                  background: "transparent",
                  fontSize: 18,
                  cursor: "pointer",
                }}
                aria-label="Close calendar"
              >
                ✕
              </button>
            </div>
            <div style={{ marginTop: 8 }}>
              {renderYearCalendar(new Date().getFullYear())}
            </div>
          </div>
        </DraggableCalendar>
      )}

      

      {/* Screensaver (Sleep) */}
      {screensaverOpen && (
        <div
          className="screensaver"
          onClick={() => setScreensaverOpen(false)}
          onKeyDown={() => setScreensaverOpen(false)}
          tabIndex={0}
        >
          <div className="screensaver-inner">
            <p className="quote">
              “Stay consistent. Small steps lead to big results.”
            </p>
            <p className="quote">
              “Debug your doubts like you debug your code.”
            </p>
          </div>
        </div>
      )}
    </div>
);
}