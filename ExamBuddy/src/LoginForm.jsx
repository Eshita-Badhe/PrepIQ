import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import './Login.css';
import userImg from './assets/user.png';
import {
  getLastUsername,
  getProfilePhoto,
  isMfaEnabled,
  removeProfilePhoto,
  saveProfilePhoto,
  setLastUsername,
  setMfaEnabled,
} from './loginStorage';

const API = 'http://localhost:5000';

// Same strength rules as registration (Reg.jsx); server re-checks on reset.
function passwordProblems(pwd) {
  const problems = [];
  if (pwd.length < 8) problems.push('at least 8 characters');
  if (!/[A-Z]/.test(pwd)) problems.push('an uppercase letter');
  if (!/[a-z]/.test(pwd)) problems.push('a lowercase letter');
  if (!/\d/.test(pwd)) problems.push('a number');
  if (!/[!@#$%^&*(),.?":{}|<>_\-~`[\]\\;/+=]/.test(pwd)) problems.push('a symbol');
  if (/\s/.test(pwd)) problems.push('no spaces');
  if (/(password|qwerty|1234|prep|prepiq|admin|user)/i.test(pwd)) {
    problems.push('no common words (e.g. password, prepiq, admin)');
  }
  return problems;
}

async function postJson(path, body) {
  const resp = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  });
  let result = {};
  try {
    result = await resp.json();
  } catch {
    result = {};
  }
  return { resp, result };
}

export default function LoginForm() {
  const navigate = useNavigate();
  // mode: 'login' | 'mfa' (email-OTP second factor) | 'forgot' | 'reset'
  const [mode, setMode] = useState('login');
  const [username, setUsername] = useState(getLastUsername());
  const [password, setPassword] = useState('');
  const [mfa, setMfa] = useState(() => isMfaEnabled(getLastUsername()));
  const [otp, setOtp] = useState('');
  const [email, setEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [photo, setPhoto] = useState(() => getProfilePhoto(getLastUsername()));
  const [err, setErr] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const fileInputRef = useRef(null);

  // Photo + MFA opt-in follow the username being typed (device-local, see
  // loginStorage.js for the server-persistence limit).
  useEffect(() => {
    setPhoto(getProfilePhoto(username));
    setMfa(isMfaEnabled(username));
  }, [username]);

  const fail = (message) => {
    setErr(message);
    setLoading(false);
  };

  const checkCredentials = async () => {
    if (!username.trim() || !password) return fail('Enter your username and password.');
    setLoading(true);
    setErr('');
    setNotice('');
    try {
      const { result } = await postJson('/api/check-login', {
        username: username.trim(),
        password,
        mfa_enabled: mfa,
      });
      if (result.success) {
        setLastUsername(username.trim());
        setMfaEnabled(username.trim(), mfa);
        navigate('/desktop');
      } else if (result.mfa_required) {
        // Password accepted, but login is NOT complete: the server holds a
        // pending session until the emailed code is verified.
        setLastUsername(username.trim());
        setMfaEnabled(username.trim(), true);
        setOtp('');
        setMode('mfa');
        setNotice(result.msg || 'Enter the verification code sent to your email.');
        setLoading(false);
      } else {
        // Generic on purpose: never reveal whether the username exists or
        // which field was wrong, and never show a password hint.
        fail(result.msg || 'Invalid username or password.');
      }
    } catch {
      fail('Could not reach the server. Check your connection and try again.');
    }
  };

  const verifyMfa = async () => {
    if (!otp.trim()) return fail('Enter the verification code from your email.');
    setLoading(true);
    setErr('');
    try {
      const { result } = await postJson('/api/mfa/verify', { otp: otp.trim() });
      if (result.success) {
        navigate('/desktop');
      } else {
        fail(result.msg || 'That code is invalid or has expired. Request a new code.');
      }
    } catch {
      fail('Could not reach the server. Check your connection and try again.');
    }
  };

  const resendMfa = async () => {
    setLoading(true);
    setErr('');
    try {
      const { result } = await postJson('/api/mfa/send', {});
      setNotice(result.msg || 'If a login is pending, a new code has been sent.');
      setLoading(false);
    } catch {
      fail('Could not reach the server. Check your connection and try again.');
    }
  };

  const requestReset = async () => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return fail('Enter a valid email address.');
    }
    setLoading(true);
    setErr('');
    try {
      const { result } = await postJson('/api/forgot-password', { email: email.trim() });
      // Generic response by design -- it does not confirm the account exists.
      setNotice(
        result.msg ||
          'If an account exists for that email, a verification code has been sent.'
      );
      setOtp('');
      setMode('reset');
      setLoading(false);
    } catch {
      fail('Could not reach the server. Check your connection and try again.');
    }
  };

  const resetPassword = async () => {
    if (!otp.trim()) return fail('Enter the verification code from your email.');
    const problems = passwordProblems(newPassword);
    if (problems.length) {
      return fail(`New password needs: ${problems.join(', ')}.`);
    }
    if (newPassword !== confirmPassword) return fail('Passwords do not match.');
    setLoading(true);
    setErr('');
    try {
      const { result } = await postJson('/api/reset-password', {
        otp: otp.trim(),
        new_password: newPassword,
      });
      if (result.success) {
        setPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setOtp('');
        setMode('login');
        setNotice('Password updated. Log in with your new password.');
        setLoading(false);
      } else {
        fail(result.msg || 'That code is invalid or has expired. Request a new code.');
      }
    } catch {
      fail('Could not reach the server. Check your connection and try again.');
    }
  };

  const handlePhotoChange = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setErr('');
    try {
      setPhoto(await saveProfilePhoto(username, file));
      setNotice(
        username.trim()
          ? 'Profile photo saved on this device for this username.'
          : 'Profile photo saved on this device. Enter your username to keep it per-user.'
      );
    } catch (photoErr) {
      setErr(photoErr.message || 'Could not save that photo.');
    }
  };

  const handleRemovePhoto = () => {
    removeProfilePhoto(username);
    setPhoto(getProfilePhoto(''));
    setErr('');
  };

  const backToLogin = () => {
    setMode('login');
    setErr('');
    setNotice('');
    setOtp('');
  };

  const onEnter = (action) => (e) => {
    if (e.key === 'Enter' && !loading) action();
  };

  return (
    <div className="win7-login-bg">
      <div className="win7-login-box">
        <img
          src={photo || userImg}
          alt="User"
          className="win7-login-icon"
          style={{ objectFit: 'cover' }}
        />

        {mode === 'login' && (
          <>
            <input
              type="text"
              className="win7-username-input"
              placeholder="Enter Username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              style={{ textAlign: 'center' }}
              autoComplete="username"
            />
            <div className="pass">
              <input
                type="password"
                className="win7-password-input"
                placeholder="Enter Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                style={{ marginTop: '16px' }}
                onKeyDown={onEnter(checkCredentials)}
                autoComplete="current-password"
              />
              <button
                className="win7-login-btn"
                disabled={loading}
                onClick={checkCredentials}
                aria-label="Log in"
              >
                {'>'}
              </button>
            </div>
            <label className="win7-login-check">
              <input
                type="checkbox"
                checked={mfa}
                onChange={(e) => setMfa(e.target.checked)}
              />
              Email verification code after password (MFA, this device)
            </label>
            <div className="win7-photo-controls">
              <button
                type="button"
                className="win7-login-link"
                onClick={() => fileInputRef.current && fileInputRef.current.click()}
              >
                {photo ? 'Change photo' : 'Choose profile photo'}
              </button>
              {photo && (
                <button type="button" className="win7-login-link" onClick={handleRemovePhoto}>
                  Remove photo
                </button>
              )}
              <button
                type="button"
                className="win7-login-link"
                onClick={() => {
                  setMode('forgot');
                  setErr('');
                  setNotice('');
                }}
              >
                Forgot password?
              </button>
            </div>
          </>
        )}

        {mode === 'mfa' && (
          <div className="win7-login-panel">
            <div className="win7-username-label">Enter verification code</div>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              className="win7-password-input win7-panel-input"
              placeholder="6-digit code"
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
              onKeyDown={onEnter(verifyMfa)}
            />
            <button className="win7-panel-btn" disabled={loading} onClick={verifyMfa}>
              Verify and log in
            </button>
            <div className="win7-photo-controls">
              <button type="button" className="win7-login-link" disabled={loading} onClick={resendMfa}>
                Resend code
              </button>
              <button type="button" className="win7-login-link" onClick={backToLogin}>
                Back to login
              </button>
            </div>
          </div>
        )}

        {mode === 'forgot' && (
          <div className="win7-login-panel">
            <div className="win7-username-label">Reset password</div>
            <input
              type="email"
              autoComplete="email"
              className="win7-password-input win7-panel-input"
              placeholder="Your account email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={onEnter(requestReset)}
            />
            <button className="win7-panel-btn" disabled={loading} onClick={requestReset}>
              Send verification code
            </button>
            <div className="win7-photo-controls">
              <button type="button" className="win7-login-link" onClick={backToLogin}>
                Back to login
              </button>
            </div>
          </div>
        )}

        {mode === 'reset' && (
          <div className="win7-login-panel">
            <div className="win7-username-label">Set a new password</div>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              className="win7-password-input win7-panel-input"
              placeholder="6-digit code"
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
            />
            <input
              type="password"
              autoComplete="new-password"
              className="win7-password-input win7-panel-input"
              placeholder="New password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
            <input
              type="password"
              autoComplete="new-password"
              className="win7-password-input win7-panel-input"
              placeholder="Confirm new password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              onKeyDown={onEnter(resetPassword)}
            />
            <button className="win7-panel-btn" disabled={loading} onClick={resetPassword}>
              Update password
            </button>
            <div className="win7-photo-controls">
              <button
                type="button"
                className="win7-login-link"
                disabled={loading}
                onClick={requestReset}
              >
                Resend code
              </button>
              <button type="button" className="win7-login-link" onClick={backToLogin}>
                Back to login
              </button>
            </div>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={handlePhotoChange}
          style={{ display: 'none' }}
          aria-label="Choose profile photo"
        />
        {notice && <div className="win7-notice-msg">{notice}</div>}
        {err && <div className="win7-error-msg">{err}</div>}
      </div>
    </div>
  );
}
