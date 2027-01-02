// Device-local login preferences: profile photo + email-OTP MFA opt-in.
//
// LIMIT (needs admin/schema decision): there is no avatar or MFA-enrollment
// column on the Supabase `users` table, so the photo and the MFA opt-in are
// stored in this browser's localStorage, keyed by username. They do not sync
// across devices and the MFA flag is a client-side opt-in (the server still
// gates the session on the OTP once the flag is sent -- see /api/check-login
// and /api/mfa/verify). Server-side persistence/enforcement needs an
// `avatar_url` / `mfa_enabled` column (or equivalent) added by an admin.

export const MAX_PHOTO_BYTES = 512 * 1024; // 512 KB, keeps localStorage safe
export const ACCEPTED_PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

const photoKey = (username) =>
  `prepiq:profile-photo:${(username || '').trim().toLowerCase() || 'default'}`;
const mfaKey = (username) =>
  `prepiq:mfa-enabled:${(username || '').trim().toLowerCase() || 'default'}`;
const LAST_USERNAME_KEY = 'prepiq:last-username';

function safeGet(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key, value) {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false; // quota / private mode -- caller shows a clear message
  }
}

export function getLastUsername() {
  return safeGet(LAST_USERNAME_KEY) || '';
}

export function setLastUsername(username) {
  if (username && username.trim()) safeSet(LAST_USERNAME_KEY, username.trim());
}

/** Stored photo data URL for a username, or null. Falls back to the
 *  device-default photo (chosen before a username was known). */
export function getProfilePhoto(username) {
  return safeGet(photoKey(username)) || safeGet(photoKey(''));
}

export function removeProfilePhoto(username) {
  try {
    // Clear both the per-username photo and the device-default fallback,
    // otherwise a default photo would reappear after removal.
    window.localStorage.removeItem(photoKey(username));
    window.localStorage.removeItem(photoKey(''));
  } catch {
    /* ignore */
  }
}

/**
 * Validate and store a chosen image file as the profile photo.
 * Resolves to the data URL; rejects with a user-safe Error message.
 */
export function saveProfilePhoto(username, file) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error('Choose an image first.'));
    if (!ACCEPTED_PHOTO_TYPES.includes(file.type)) {
      return reject(new Error('Profile photo must be a PNG, JPG, WebP or GIF image.'));
    }
    if (file.size > MAX_PHOTO_BYTES) {
      return reject(new Error('Profile photo must be 512 KB or smaller.'));
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read that image. Try another.'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (!dataUrl.startsWith('data:image/')) {
        return reject(new Error('That file is not a valid image.'));
      }
      if (!safeSet(photoKey(username), dataUrl)) {
        return reject(new Error('Could not save the photo on this device (storage full).'));
      }
      resolve(dataUrl);
    };
    reader.readAsDataURL(file);
  });
}

export function isMfaEnabled(username) {
  return safeGet(mfaKey(username)) === '1';
}

export function setMfaEnabled(username, enabled) {
  if (!username || !username.trim()) return;
  if (enabled) safeSet(mfaKey(username), '1');
  else {
    try {
      window.localStorage.removeItem(mfaKey(username));
    } catch {
      /* ignore */
    }
  }
}
