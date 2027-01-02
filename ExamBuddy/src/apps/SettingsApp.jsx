// SettingsApp.jsx
// Theme (light/dark), background image, and sign-out.
//
// Settings persist through settingsStore (localStorage + change event), so
// the desktop applies them immediately and they survive a reload. Sign-out
// uses the same endpoint as the Start menu: POST /api/logout on the Flask
// backend, then back to the boot screen. (The old version called
// /api/settings and /api/auth/signout, which are not registered routes.)
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import "../styles/app.css";
import {
  loadSettings,
  saveSettings,
  subscribeSettings,
  validateBackgroundFile,
  validateBackgroundUrl,
} from "./settingsStore";

export default function SettingsApp() {
  const navigate = useNavigate();
  const [settings, setSettings] = useState(loadSettings);
  const [urlInput, setUrlInput] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  // Stay in sync when the theme is toggled from the taskbar (or another tab).
  useEffect(() => subscribeSettings(setSettings), []);

  function apply(patch, successMessage) {
    const { settings: next, persisted } = saveSettings(patch);
    setSettings(next);
    setError("");
    setStatus(
      persisted
        ? successMessage
        : `${successMessage} (Could not save it in this browser — it will reset on reload.)`,
    );
  }

  function handleThemeChange(theme) {
    apply({ theme }, theme === "dark" ? "Dark theme applied." : "Light theme applied.");
  }

  function handleBackgroundFile(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = ""; // allow re-picking the same file later
    if (!file) return;
    const check = validateBackgroundFile(file);
    if (!check.ok) {
      setStatus("");
      setError(check.error);
      return;
    }
    const reader = new FileReader();
    reader.onload = () =>
      apply({ background: String(reader.result) }, "Background updated.");
    reader.onerror = () => {
      setStatus("");
      setError("Could not read that image. Please try another file.");
    };
    reader.readAsDataURL(file);
  }

  function handleBackgroundUrl() {
    const check = validateBackgroundUrl(urlInput);
    if (!check.ok) {
      setStatus("");
      setError(check.error);
      return;
    }
    setUrlInput("");
    apply({ background: check.url }, "Background updated.");
  }

  function handleResetBackground() {
    apply({ background: "" }, "Default background restored.");
  }

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await fetch("http://localhost:5000/api/logout", {
        method: "POST",
        credentials: "include",
      });
    } catch {
      // Backend unreachable — still return to the boot/login state locally,
      // matching the Start menu's sign-out behaviour.
    } finally {
      navigate("/boot");
    }
  }

  const { theme, background } = settings;

  return (
    <div className={`settings-app ${theme}`}>
      <h2>Settings</h2>

      <section>
        <h3>Theme</h3>
        <div className="settings-row">
          <button
            type="button"
            aria-pressed={theme === "light"}
            className={theme === "light" ? "settings-choice active" : "settings-choice"}
            onClick={() => handleThemeChange("light")}
          >
            Light
          </button>
          <button
            type="button"
            aria-pressed={theme === "dark"}
            className={theme === "dark" ? "settings-choice active" : "settings-choice"}
            onClick={() => handleThemeChange("dark")}
          >
            Dark
          </button>
        </div>
      </section>

      <section>
        <h3>Background image</h3>
        {background ? (
          <img
            className="settings-preview"
            src={background}
            alt="Current desktop background"
          />
        ) : (
          <p className="settings-note">Using the default PrepIQ background.</p>
        )}
        <label className="settings-label">
          Upload an image (PNG, JPG, WebP or GIF, max 2 MB)
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            onChange={handleBackgroundFile}
          />
        </label>
        <div className="settings-row">
          <input
            type="url"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="…or paste an image URL"
            aria-label="Background image URL"
          />
          <button type="button" onClick={handleBackgroundUrl}>
            Apply URL
          </button>
        </div>
        {background && (
          <button type="button" onClick={handleResetBackground}>
            Reset to default background
          </button>
        )}
      </section>

      <section>
        <h3>Account</h3>
        {confirmSignOut ? (
          <div className="settings-row">
            <span>Sign out of PrepIQ?</span>
            <button type="button" onClick={handleSignOut} disabled={signingOut}>
              {signingOut ? "Signing out…" : "Yes, sign out"}
            </button>
            <button
              type="button"
              onClick={() => setConfirmSignOut(false)}
              disabled={signingOut}
            >
              Cancel
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirmSignOut(true)}>
            Sign out
          </button>
        )}
      </section>

      {status && (
        <p className="settings-status" role="status">
          {status}
        </p>
      )}
      {error && (
        <p className="settings-error" role="alert">
          {error}
        </p>
      )}
      <p className="settings-note">
        Theme and background are saved in this browser and applied across the
        desktop.
      </p>
    </div>
  );
}
