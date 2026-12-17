// The house iOS shell, page side (~/code/tools/ios-shell/web/houseShell.js;
// from Cinema Roll's nativeShell.js of 2026-12-10). A HOUSE MODULE: the same
// file in every app that has a shell. Edit it in tools and copy it out.
//
// The shell is a frame around THIS website, installed only on Matt's iPhone
// Duo, so the page can draw under the phone's own status column. Everyone
// else uses the website as before, and nothing in this file does anything for
// them: every export is a no-op unless the shell's mark is in the user agent.
// Every shell-only behaviour and style in the app must sit behind
// isNativeShell() or the html.native-shell class.
//
// What the shell does that the page can't:
//   - Google sign-in (Google refuses embedded web views): the shell opens the
//     system sign-in sheet on the app's sign-in hand-off page, which signs in
//     with Google and hands the tokens back through <scheme>://auth.
//   - Notifications through Apple's service; a web view has no Push API.
//   - Says how far down the phone's status items reach (nativeStatusBottom).
//   - Says when the app comes to the front (onNativeForeground), which the
//     page's new-version check needs: a web view has no service worker to
//     notice a deploy, and its visibility events are unreliable.

const MARK = /HouseShell\/(\d+)/;

/** The shell's version number, or 0 in every ordinary browser. */
export function nativeShellVersion (ua = (typeof navigator !== 'undefined' ? navigator.userAgent : '')) {
  const found = MARK.exec(ua || '');
  return found ? Number(found[1]) : 0;
}

export function isNativeShell (ua) {
  return nativeShellVersion(ua) > 0;
}

function post (name, body) {
  const handler = window.webkit?.messageHandlers?.[name];
  if (!handler) return false;
  handler.postMessage(body);
  return true;
}

// One sign-in at a time. The shell answers by calling
// window.__shellAuthResult({ idToken, accessToken } | { error }).
let waiting = null;

/**
 * Ask the shell to sign in with Google. `account` names which
 * of the app's accounts ('main' unless the app signs in to a second service). Resolves with Google's
 * tokens; rejects with an Error whose `code` is 'auth/popup-closed-by-user'
 * when the sheet was dismissed, so callers treat it like a closed popup.
 */
export function nativeGoogleSignIn (account = 'main') {
  if (waiting) waiting.reject(cancelled());
  return new Promise((resolve, reject) => {
    waiting = { resolve, reject };
    window.__shellAuthResult = (result) => {
      const mine = waiting;
      waiting = null;
      if (!mine) return;
      if (result?.accessToken || result?.idToken) mine.resolve(result);
      else if (!result?.error || result.error === 'cancelled') mine.reject(cancelled());
      else mine.reject(new Error(result.error));
    };
    if (!post('shellAuth', { account })) {
      waiting = null;
      reject(new Error('Sign-in is not available in this version of the app.'));
    }
  });
}

function cancelled () {
  const error = new Error('Sign-in was cancelled.');
  error.code = 'auth/popup-closed-by-user';
  return error;
}

/** Put the shell's classes on <html> so styles can tell. */
export function markNativeShell (root = document.documentElement) {
  if (!isNativeShell()) return false;
  root.classList.add('native-shell');
  return true;
}

// ---- Notifications --------------------------------------------------------
// A web view has no Push API, so the shell registers with Apple itself and
// tells the page its device token; the page files that beside the account's
// web subscriptions and the push Lambdas send to it through Apple
// (apnsSend.js, also in ~/code/tools/ios-shell/web). The shell keeps window.__shellDevice current:
// { token, sandbox, permission: 'granted' | 'denied' | 'default' }.

export function nativePushAvailable () {
  return nativeShellVersion() >= 1;
}

export function nativeDevice () {
  const device = typeof window !== 'undefined' ? window.__shellDevice : null;
  return device && typeof device === 'object' ? device : null;
}

/**
 * Ask iOS for permission (from a tap) and wait for the device token.
 * Resolves with the device; rejects with a sentence the settings screen
 * shows as it is.
 */
export function requestNativePush ({ timeoutMs = 90000 } = {}) {
  return new Promise((resolve, reject) => {
    let timer = null;
    const settle = () => {
      const device = nativeDevice();
      if (device?.permission === 'denied') {
        finish();
        reject(new Error('Notifications are turned off for this app in the iPhone\'s Settings.'));
      } else if (device?.permission === 'granted' && device.token) {
        finish();
        resolve(device);
      }
    };
    const finish = () => {
      clearTimeout(timer);
      window.removeEventListener('shell-device', settle);
    };
    window.addEventListener('shell-device', settle);
    timer = setTimeout(() => {
      finish();
      reject(new Error('The iPhone didn\'t answer. Try again in a moment.'));
    }, timeoutMs);
    if (!post('shellPush', { op: 'enable' })) {
      finish();
      reject(new Error('Notifications are not available in this version of the app.'));
    }
  });
}

/** The icon's number. Zero clears it. */
export function setNativeBadge (count) {
  return post('shellBadge', Math.max(0, Number(count) || 0));
}

/**
 * Take down delivered notifications: all of them, or those whose tag `match`
 * accepts. The shell lists what is showing and the page picks.
 */
export function clearNativeNotifications (match = null) {
  if (!match) return post('shellClear', { all: true });
  window.__shellDelivered = (shown) => {
    const ids = (Array.isArray(shown) ? shown : []).filter((n) => match(n?.tag || '')).map((n) => n.id);
    if (ids.length) post('shellClear', { ids });
  };
  return post('shellDelivered', {});
}

// ---- The phone's status column ---------------------------------------------
// The shell keeps window.__shellStatus = { bottom, regions } current and fires
// shell-status when it moves (a live activity pushes the items down).

/**
 * How far down the status items reach, in points. THE RULE FOR EVERY SHELL:
 * whatever an app stands in the column starts below this, never at a fixed
 * height. The items are not a fixed height: a live activity (a recording, a
 * timer) joins the clock and pushes the rest down, over the first button
 * (Matt on Cinema Roll, 2026-12-10). The shell measures it once a second;
 * `fallback` is only for before it has said, or an answer that makes no sense.
 */
export function nativeStatusBottom (fallback = statusFallback()) {
  const bottom = typeof window !== 'undefined' ? Number(window.__shellStatus?.bottom) : NaN
  return Number.isFinite(bottom) && bottom >= 60 && bottom <= 420 ? Math.round(bottom) : fallback
}

// Cinema Roll's fallbacks: a little past what the Duo simulator measures (174 folded) with nothing extra showing.
const statusFallback = () => (typeof window !== 'undefined' && Math.min(window.innerWidth, window.innerHeight) >= 520 ? 124 : 178)

/** Call `fn` whenever the status items move. Returns the un-listener. */
export function onNativeStatus (fn) {
  if (!isNativeShell()) return () => {}
  window.addEventListener('shell-status', fn)
  return () => window.removeEventListener('shell-status', fn)
}

// ---- The column itself -----------------------------------------------------
// On the Duo the right safe-area inset IS the status column (84 points folded
// and open). An ordinary iPhone in the shell has none, so the page keeps its
// normal layout there.

/**
 * Keep --shell-column (px) and --shell-status (px) on <html> current, and the
 * class shell-column while there is a column wide enough to stand a bar in.
 * Styles for the column layout hang off html.native-shell.shell-column.
 */
export function watchShellColumn ({ root = document.documentElement, min = 40 } = {}) {
  if (!isNativeShell()) return () => {}
  const probe = document.createElement('div')
  probe.style.cssText = 'position:fixed;top:0;right:0;width:env(safe-area-inset-right,0px);height:0;visibility:hidden;pointer-events:none'
  const measure = () => {
    if (!probe.isConnected) (document.body || root).appendChild(probe)
    const width = Math.round(probe.getBoundingClientRect().width)
    root.classList.toggle('shell-column', width >= min)
    root.style.setProperty('--shell-column', `${width >= min ? width : 0}px`)
    root.style.setProperty('--shell-status', `${nativeStatusBottom()}px`)
  }
  // Opening or closing the phone is only a resize to the page, and iOS does
  // not always say so cleanly: re-read on every signal there is, and again a
  // beat later in case the numbers were stale.
  let timers = []
  const recheck = () => {
    measure()
    timers.forEach(clearTimeout)
    timers = [150, 500, 1500].map((ms) => setTimeout(measure, ms))
  }
  recheck()
  for (const signal of ['resize', 'orientationchange', 'pageshow', 'focus', 'shell-status', 'shell-foreground']) window.addEventListener(signal, recheck)
  document.addEventListener('visibilitychange', recheck)
  window.visualViewport?.addEventListener?.('resize', recheck)
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', recheck)
  return measure
}

// ---- Coming to the front ---------------------------------------------------

/** Call `fn` each time the app comes forward (check for a new build there). */
export function onNativeForeground (fn) {
  if (!isNativeShell()) return () => {}
  window.addEventListener('shell-foreground', fn)
  return () => window.removeEventListener('shell-foreground', fn)
}

/**
 * Apple's add-event sheet, filled in (HouseShell/2): { title, notes, start
 * (ISO 8601 with offset), minutes, url }. Resolves 'added', 'cancelled', or
 * 'unavailable' outside a shell that can.
 */
export function nativeCalendarAvailable () {
  return nativeShellVersion() >= 2;
}

export function addToNativeCalendar (event, { timeoutMs = 10 * 60000 } = {}) {
  const handler = typeof window !== 'undefined' && window.webkit?.messageHandlers?.shellCalendar;
  if (!nativeCalendarAvailable() || !handler) return Promise.resolve('unavailable');
  return new Promise((resolve) => {
    const timer = setTimeout(() => { window.__shellCalendarResult = null; resolve('cancelled'); }, timeoutMs);
    window.__shellCalendarResult = (said) => { clearTimeout(timer); window.__shellCalendarResult = null; resolve(said === 'added' ? 'added' : 'cancelled'); };
    handler.postMessage(event);
  });
}
