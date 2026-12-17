// How the kitchen wall gets into Meal Hat.
//
// Google's sign-in will not run inside a kiosk's embedded browser, and a wall
// display that quietly loses its session is a blank kitchen nobody notices
// (Meal Hat's fridge wall learned both; see its CLAUDE.md). So the tablet's
// address carries one long key (`?kd=`), and whenever the page finds nobody
// signed in it trades that key for a one-hour Firebase pass and signs in as
// the tablet's own account, `kitchen-wall`, a member of the hat. Firebase
// then keeps the session going itself.
//
// THE KEY STAYS IN THE ADDRESS, as the fridge key does: storage gets wiped,
// and the address the kiosk reloads is the one thing that survives. A copy
// goes in localStorage only so a load that arrives without it can put it back.
//
// A person signed in the ordinary way (Matt on his laptop) gets the kitchen
// screens for their own hat, which is how they are looked at off the wall.
import { signInWithCustomToken } from 'firebase/auth';
import { auth, authReady } from '@/firebase';
import { dbGet } from './db.js';

// Meal Hat's own transform of an email into a hat key, then the hat they last used.
const ownHatKey = (email) => String(email || '').replaceAll(/[-!$%@^&*()_+|~=`{}[\]:";'<>?,./]/g, '-') || null;
async function resolveHat (email) {
  const own = ownHatKey(email);
  const recent = await dbGet(`${own}/most-recent-database`).catch(() => null);
  return typeof recent === 'string' && recent.trim() ? recent.trim() : own;
}

const PARAM = 'kd';
const STORE = 'enjoyCookingKitchenKey';
const API = (process.env.VUE_APP_KITCHEN_API || '').replace(/\/$/, '');

/** The tablet's key: from the address, else the stored copy (which is put back in the address). */
export function kitchenKey (location = window.location, storage = window.localStorage) {
  const params = new URLSearchParams(location.search);
  const inUrl = params.get(PARAM);
  let stored = null;
  try { stored = storage.getItem(STORE); } catch { /* blocked storage */ }
  if (inUrl) {
    try { if (inUrl !== stored) storage.setItem(STORE, inUrl); } catch { /* fine */ }
    return inUrl;
  }
  if (stored) {
    params.set(PARAM, stored);
    try { window.history.replaceState(null, '', `${location.pathname}?${params}${location.hash}`); } catch { /* fine */ }
  }
  return stored;
}

const settled = () => authReady;

/**
 * Resolves to { hat, wall } once somebody is signed in: `wall` is true for
 * the tablet's own account. Throws an Error whose `code` is 'no-key' (this
 * device was never set up), 'refused' (the key is wrong) or 'offline'.
 */
export async function ensureKitchenSession () {
  await settled();
  let current = auth.currentUser;
  // The test door (`?testToken=`, firebase.js) signs in a moment AFTER the
  // first "nobody is signed in" answer. With no key to trade, give it that moment.
  if (!current && !kitchenKey()) {
    for (let waited = 0; waited < 5000 && !current; waited += 100) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      current = auth.currentUser;
    }
  }
  if (current) {
    const claims = (await current.getIdTokenResult()).claims || {};
    if (claims.kitchen && claims.hat) return { hat: claims.hat, wall: true };
    if (current.email) return { hat: await resolveHat(current.email), wall: false };
  }
  const key = kitchenKey();
  const fail = (code, message) => Object.assign(new Error(message), { code });
  if (!key || !API) throw fail('no-key', 'This screen has not been set up as the kitchen wall.');
  let response;
  try {
    response = await fetch(`${API}/kitchen/token`, { method: 'POST', headers: { Authorization: `Bearer ${key}` } });
  } catch {
    throw fail('offline', 'Cannot reach the internet.');
  }
  if (response.status === 401) throw fail('refused', 'The kitchen key in this screen\'s address is not right.');
  if (!response.ok) throw fail('offline', `The sign-in service answered ${response.status}.`);
  const { token, hat } = await response.json();
  await signInWithCustomToken(auth, token);
  return { hat, wall: true };
}
