// The kitchen's reads and writes, over REST with the signed-in user's token
// (the wall's own account, or the person on a phone). REST rather than the
// realtime SDK's listeners: the kitchen reads a few nodes on a timer and
// writes a handful of times a dinner.
import { auth, authReady, useEmulators } from '@/firebase';

// Against the emulators (the e2e suite) every call goes to the local database.
const DATABASE_URL = useEmulators ? 'http://localhost:9000' : 'https://meal-hat-default-rtdb.firebaseio.com';
const NAMESPACE = useEmulators ? 'ns=meal-hat-default-rtdb' : '';

export async function authToken () {
  await authReady;
  try { return auth.currentUser ? await auth.currentUser.getIdToken() : null; } catch { return null; }
}

async function request (path, options = {}, query = '') {
  const token = await authToken();
  const parts = [NAMESPACE, token ? `auth=${encodeURIComponent(token)}` : '', query].filter(Boolean).join('&');
  const response = await fetch(`${DATABASE_URL}/${String(path).replace(/^\/+/, '')}.json${parts ? `?${parts}` : ''}`, options);
  if (!response.ok) {
    const error = new Error(`The database responded ${response.status}`);
    error.status = response.status;
    throw error;
  }
  const text = await response.text();
  return text && text !== 'null' ? JSON.parse(text) : null;
}

export const dbGet = (path, query) => request(path, {}, query);
export const dbPost = (path, body) => request(path, { method: 'POST', body: JSON.stringify(body) });
export const dbPut = (path, body) => request(path, { method: 'PUT', body: JSON.stringify(body) });
export const dbPatch = (path, body) => request(path, { method: 'PATCH', body: JSON.stringify(body) });
