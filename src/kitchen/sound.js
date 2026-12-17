// What the wall is allowed to do with sound. Carrie may be on a call or have
// music on (Matt, 2026-12-16: "the app needs to be able to function and give
// her all the info she needs without relying on the voice"), so sound is a
// setting: chime and say it, chime only, or silent.
import { chime } from './timers.js';

const STORE = 'enjoyCookingKitchenSound';
export const MODES = ['voice', 'chime', 'off'];
export const MODE_LABEL = { voice: 'Sound: chime and voice', chime: 'Sound: chime only', off: 'Sound: off' };

export function soundMode (storage = window.localStorage) {
  try { const mode = storage.getItem(STORE); return MODES.includes(mode) ? mode : 'voice'; } catch { return 'voice'; }
}
export function nextSoundMode (mode, storage = window.localStorage) {
  const next = MODES[(MODES.indexOf(mode) + 1) % MODES.length];
  try { storage.setItem(STORE, next); } catch { /* fine */ }
  return next;
}

/** Says one short line. The kiosk app speaks for the page (an embedded browser has no voice of its own). */
export function say (text) {
  try {
    if (window.KitchenShell?.speak) { window.KitchenShell.speak(String(text)); return; }
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(String(text)));
  } catch { /* silence is fine */ }
}

/** A timer has ended (or is still ringing). */
export function ring (mode, line, { first = true } = {}) {
  // Silent or not, a finished timer brings the dinner screen forward on the wall.
  try { if (first) window.KitchenShell?.attention?.(); } catch { /* not on the wall */ }
  if (mode === 'off') return;
  chime();
  if (mode === 'voice' && first && line) setTimeout(() => say(line), 900);
}
