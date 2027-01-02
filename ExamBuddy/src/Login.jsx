import React, { useRef, useState } from 'react';
import userImg from './assets/user.png';
import LoginForm from './LoginForm';
import {
  getLastUsername,
  getProfilePhoto,
  removeProfilePhoto,
  saveProfilePhoto,
} from './loginStorage';
import './Login.css';

export default function Login() {
  const [showLogin, setShowLogin] = useState(false);
  const lastUsername = getLastUsername();
  const [photo, setPhoto] = useState(() => getProfilePhoto(lastUsername));
  const [photoErr, setPhotoErr] = useState('');
  const fileInputRef = useRef(null);

  // Show page 2 when image is clicked
  if (showLogin) return <LoginForm />;

  const handlePhotoChange = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = ''; // allow re-choosing the same file
    if (!file) return;
    setPhotoErr('');
    try {
      // Stored on this device for the last-used username (or as the device
      // default before any login). Server persistence needs an avatar
      // column on the users table -- see loginStorage.js.
      setPhoto(await saveProfilePhoto(lastUsername, file));
    } catch (err) {
      setPhotoErr(err.message || 'Could not save that photo.');
    }
  };

  const handleRemovePhoto = () => {
    removeProfilePhoto(lastUsername);
    setPhoto(null);
    setPhotoErr('');
  };

  return (
    <div className="win7-login-bg">
      <div className="win7-login-box">
        <div className="img-box">
            <img
            src={photo || userImg}
            alt="User"
            className="win7-user-img"
            onClick={() => setShowLogin(true)}
            style={{ cursor: 'pointer', width: '120px', height: '120px', objectFit: 'cover', borderRadius: '12px', boxShadow: '0 0 16px #1793ee44' }}
            />
        </div>
        <div className="win7-username-label">{lastUsername || 'USER'}</div>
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
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            onChange={handlePhotoChange}
            style={{ display: 'none' }}
            aria-label="Choose profile photo"
          />
        </div>
        {photoErr && <div className="win7-error-msg">{photoErr}</div>}
      </div>
    </div>
  );
}
