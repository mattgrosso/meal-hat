// The one Firebase app, and the handles onto it.
//
// This used to live at the top of src/store/index.js. It moved out when the
// fridge got its own store module (2026-08-29): two stores both needing `db`
// meant either a circular import (fridge -> store/index -> fridge) or two
// initializeApp calls, which would give the app two independent auth sessions
// and two token refreshes racing each other.
//
// Nothing here is new. The comments below are the reasons the original
// ordering was chosen, and they still hold.

import { initializeApp } from "firebase/app";
import { getDatabase, connectDatabaseEmulator } from "firebase/database";
import { getAuth, onAuthStateChanged, connectAuthEmulator } from "firebase/auth";

export const firebaseConfig = {
  apiKey: process.env.VUE_APP_GOOGLE_API_KEY,
  // mealhat.com, not meal-hat.firebaseapp.com (2026-10-08): the sign-in popup lands on
  // /__/auth/handler, and served from another site iOS Safari's storage
  // partitioning could strip it of its session state ("missing initial
  // state"). CloudFront proxies /__/auth/* to the Firebase handler, so the
  // flow is first-party; the OAuth client lists this domain's handler.
  // Since the rename (2026-12-16) the app answers at suppergood.com too, and
  // a sign-in must stay on the page's own site, so it follows the address.
  authDomain: (typeof window !== 'undefined' && /(^|\.)suppergood\.com$/.test(window.location.hostname)) ? window.location.hostname.replace(/^www\./, '') : "mealhat.com",
  projectId: "meal-hat",
  storageBucket: "meal-hat.appspot.com",
  messagingSenderId: "871807065045",
  appId: "1:871807065045:web:eaaf302a198f18c41a3b5c",
  databaseURL: "https://meal-hat-default-rtdb.firebaseio.com",
}

const app = initializeApp(firebaseConfig);
const db = getDatabase(app);

// The Playwright suite runs against the Firebase EMULATORS, not production.
//
// Two reasons, both discovered the hard way (2026-08-27). The E2E tests used
// to fake a session with two localStorage keys; when initializeDB started
// requiring a real Firebase user (the membership lockdown), every test landed
// on the Login screen — and a Google popup is not something an automated
// browser can complete. And worse: for as long as the tests DID work, they
// were writing meals into the production database.
//
// The flag is compile-time (vite.config.mjs `define`s process.env.VUE_APP_*
// the way vue-cli used to inline it), so a
// production build contains `if (false)` and no emulator code path exists to
// trigger by accident. playwright.config.js sets it on the dev server it
// starts; nothing else does.
export const useEmulators = process.env.VUE_APP_FIREBASE_EMULATORS === '1';
if (useEmulators) {
  connectDatabaseEmulator(db, 'localhost', 9000);
}

// Auth has to be initialized HERE, at boot, not only inside the login action.
//
// Sign-in state is restored from localStorage by the router's loggedIn(), which
// is enough to decide what to render but tells Firebase nothing. Until getAuth()
// runs, the Auth SDK never rehydrates its persisted session, so the database
// client sends its requests with no token at all. That was invisible while the
// rules were open. Under rules that require `auth != null` it would mean every
// returning user silently reads nothing: past the route guard, into an app with
// no meals and no explanation.
const auth = getAuth(app);
if (useEmulators) {
  connectAuthEmulator(auth, 'http://localhost:9099', { disableWarnings: true });
  // The Duo Lab simulator can't sign in with Google, nor be seeded the way
  // Playwright seeds a browser. Against the EMULATORS only (never a real
  // build: the flag is unset there), `?emulatorSignIn` signs in the e2e
  // tester and reloads without it, so `sh scripts/ios.sh sim local` can show
  // the real screens on the Duo's own WebKit with test data.
  try {
    const url = new URL(window.location.href);
    // In the query, or in the hash route (the shell's `--open` takes a route).
    if (url.hash.includes('emulatorSignIn')) {
      url.hash = url.hash.replace(/[?&]emulatorSignIn(=[^&]*)?/, '');
      url.searchParams.set('emulatorSignIn', '1');
    }
    if (url.searchParams.has('emulatorSignIn')) {
      window.localStorage.setItem('mealHatUserEmail', 'test@example.com');
      window.localStorage.setItem('mealHatDatabaseTopKey', 'test-example-com');
      window.localStorage.setItem('mealHat-tutorial-completed', 'true');
      url.searchParams.delete('emulatorSignIn');
      import('firebase/auth').then(({ signInWithEmailAndPassword }) => signInWithEmailAndPassword(auth, 'test@example.com', 'test-password'))
        .then(() => window.location.replace(url.toString()))
        .catch((error) => console.error('emulator sign-in failed', error));
    }
  } catch { /* not a browser */ }
}

// Resolves with the restored user (or null) the first time Firebase reports auth
// state. Restoration is asynchronous, so anything that touches the database has
// to wait for this or it races the token.
let markAuthReady;
const authReady = new Promise((resolve) => { markAuthReady = resolve; });

onAuthStateChanged(auth, (user) => markAuthReady(user));

// SOME session, for the kitchen wall tablet.
//
// The rules require `auth != null` everywhere, which the phone satisfies with
// its Google sign-in. The wall display has no Google sign-in and cannot get
// one: the popup refuses to run inside a kiosk WebView, and a session that
// lapses on a wall fails silently — a blank kitchen screen nobody notices for
// a week. Anonymous auth is the one kind a kiosk can do. No popup, no account,
// and the SDK refreshes the token forever, so there is nothing to lapse. If
// the browser loses its storage, the next load mints a fresh anonymous
// account; the identity carries nothing, so a new one costs nothing.
//
// It grants nothing on its own — the fridge rules want the 32-char capability
// key in the path as well.
//
// ONLY the fridge may call this. A signed-out phone on a normal meal-hat route
// must reach the Login screen, not quietly acquire an anonymous session.
//
// And never on a person's phone (2026-12-16): a device where someone signed
// in (Meal Hat keeps their email) and that is not a wall (no fridge key or
// wall pin in its address) gets no stand-in. On Matt's Duo one took the place
// of his Google session and his own hat refused him as a stranger.
const isPersonsDevice = () => {
  try {
    const query = new URLSearchParams(window.location.search);
    return Boolean(window.localStorage.getItem('mealHatUserEmail')) && !query.has('k') && !query.has('kd') && query.get('view') !== 'wall';
  } catch {
    return false;
  }
};

export const ensureSession = async () => {
  const user = await authReady;
  if (user) return user;
  if (isPersonsDevice()) return null;

  const { signInAnonymously } = await import('firebase/auth');
  const credential = await signInAnonymously(auth);
  return credential.user;
};

export { app, db, auth, authReady };
