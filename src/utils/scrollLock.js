// While a sheet or dialog is open, the page behind it must not scroll
// (Matt, 2026-12-20: "I open an item in the shopping list and then scroll, it
// scrolls the page behind it").
//
// iOS Safari ignores `overflow: hidden` on the body for touch scrolling, so
// the lock pins the body in place (`position: fixed`, shifted up by how far
// the page was scrolled) and puts the scroll back on release. Counted by
// reason, so two sheets open at once (the bug button over a sheet) release
// only when the last one closes. Sheets also carry `overscroll-behavior:
// contain`, so reaching the end of a sheet's own scroll stops there.
//
// lockScroll in mounted, unlockScroll in beforeUnmount, like markBusy: a
// reason left behind by a destroyed component freezes the page.

const held = new Set();
let saved = null;

export function lockScroll (reason, doc = globalThis.document, win = globalThis.window) {
  if (!doc?.body || held.has(reason)) return;
  held.add(reason);
  if (held.size > 1) return;
  const body = doc.body;
  const y = win?.scrollY || 0;
  saved = { y, style: body.getAttribute('style') };
  Object.assign(body.style, { position: 'fixed', top: `-${y}px`, left: '0', right: '0', width: '100%', overflow: 'hidden' });
}

export function unlockScroll (reason, doc = globalThis.document, win = globalThis.window) {
  if (!held.delete(reason) || held.size || !doc?.body) return;
  const body = doc.body;
  const { y, style } = saved || { y: 0, style: null };
  saved = null;
  if (style === null) body.removeAttribute('style'); else body.setAttribute('style', style);
  win?.scrollTo?.(0, y);
}

export const scrollLocked = () => held.size > 0;

let sheetCount = 0;

/** A mixin for a sheet that exists only while open (rendered with v-if). */
export const lockWhileMounted = {
  mounted () {
    this.scrollLockReason = `sheet-${++sheetCount}`;
    lockScroll(this.scrollLockReason);
  },
  beforeUnmount () {
    unlockScroll(this.scrollLockReason);
  }
};
