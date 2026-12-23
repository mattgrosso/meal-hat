// Notifications on this device (the house recipe: Punchlist's `lib/push.js`
// is the model). A Home Screen copy holds a web-push subscription; the iOS
// shell on Matt's Duo has no Push API, so it registers with Apple and its
// row is `{ apns, sandbox }`. Either way the row sits at
// <hat>/push/<uid>/subscriptions/<id>, beside what that person asked to be
// told (`wants`), and the meal-hat-push Lambda does the rest.
import { clearNativeNotifications, isNativeShell, nativeDevice, nativePushAvailable, requestNativePush, setNativeBadge } from './houseShell.js';
import { VAPID_PUBLIC_KEY } from './pushKey.js';

const shell = isNativeShell();
const NATIVE_ON = 'mealHat.nativePush';
const nativeOn = () => { try { return localStorage.getItem(NATIVE_ON) === '1'; } catch { return false; } };
const rememberNative = (on) => { try { if (on) localStorage.setItem(NATIVE_ON, '1'); else localStorage.removeItem(NATIVE_ON); } catch { /* fine */ } };

export const KINDS = [
  { id: 'cook', label: 'Time to cook', detail: 'Late afternoon: what the house can make tonight.' },
  { id: 'shop', label: 'Time to shop', detail: 'When the dinners in the house run down to two.' },
  { id: 'check', label: 'Read out the kitchen', detail: 'When nobody has done a fridge check for a week.' },
  { id: 'prep', label: 'Prep ahead', detail: 'Now and then, in the morning: a few minutes of prep before a set time makes a longer dinner quick tonight.' },
  // These two are on until turned off (aws-lambda/push/plan.mjs ON_UNLESS_OFF).
  { id: 'ate', label: 'How was dinner?', detail: 'An hour after a dinner from the kitchen screens: did you like it, and anything to remember.', onUnlessOff: true },
  { id: 'delivery', label: 'Creamery delivery', detail: 'When the South Mountain delivery has come, to put it in the house.', onUnlessOff: true }
];

/** Is this kind on, given what was saved? The new two count as on until turned off. */
export const kindIsOn = (wants, kind) => (KINDS.find((k) => k.id === kind)?.onUnlessOff ? wants?.[kind] !== false : Boolean(wants?.[kind]));

export function pushSupport () {
  if (shell) return { supported: nativePushAvailable(), needsInstall: false, permission: nativeDevice()?.permission || 'default' };
  const standalone = window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator.standalone === true;
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
  return { supported, needsInstall: isIOS && !standalone, permission: 'Notification' in window ? Notification.permission : 'unsupported' };
}

/** djb2 of the endpoint: the same device always saves over its own row. */
export function subscriptionId (endpoint) {
  let hash = 5381;
  for (let i = 0; i < endpoint.length; i += 1) hash = ((hash << 5) + hash + endpoint.charCodeAt(i)) >>> 0;
  return `sub-${hash.toString(36)}`;
}
export const nativeSubscriptionId = (token) => `sub-apns-${String(token).slice(0, 24).toLowerCase()}`;

const keyBytes = (base64) => {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from([...window.atob(padded)].map((char) => char.charCodeAt(0)));
};

export async function deviceSubscribed () {
  try {
    if (shell) return nativeOn() && nativeDevice()?.permission === 'granted';
    const registration = await navigator.serviceWorker?.getRegistration();
    const subscription = await registration?.pushManager?.getSubscription();
    return Boolean(subscription) && Notification.permission === 'granted';
  } catch {
    return false;
  }
}

/**
 * Turn notifications on for this device. MUST run inside a tap. Resolves to
 * { id, record } to save; throws a sentence the screen shows as it is.
 */
export async function subscribeThisDevice () {
  const support = pushSupport();
  if (!support.supported) {
    throw new Error(support.needsInstall
      ? 'Add Suppergood to your Home Screen first. An iPhone only allows notifications for apps on the Home Screen.'
      : 'This browser cannot receive notifications.');
  }
  if (shell) {
    const device = await requestNativePush();
    rememberNative(true);
    return { id: nativeSubscriptionId(device.token), record: { apns: device.token, sandbox: Boolean(device.sandbox), ua: navigator.userAgent, savedAt: Date.now() } };
  }
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notifications are turned off for Suppergood in this device\'s settings.');
  const registration = await navigator.serviceWorker.ready;
  const subscription = (await registration.pushManager.getSubscription()) ||
    (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) }));
  const json = subscription.toJSON();
  return { id: subscriptionId(json.endpoint), record: { endpoint: json.endpoint, keys: json.keys, ua: navigator.userAgent, savedAt: Date.now() } };
}

/** This device's row id if it is subscribed, else null (to remove it, or to keep it fresh on open). */
export async function thisDeviceId () {
  try {
    if (shell) { const device = nativeDevice(); return nativeOn() && device?.token ? nativeSubscriptionId(device.token) : null; }
    const registration = await navigator.serviceWorker?.getRegistration();
    const subscription = await registration?.pushManager?.getSubscription();
    return subscription ? subscriptionId(subscription.endpoint) : null;
  } catch {
    return null;
  }
}

export async function unsubscribeThisDevice () {
  const id = await thisDeviceId();
  if (shell) { rememberNative(false); return id; }
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    const subscription = await registration?.pushManager?.getSubscription();
    await subscription?.unsubscribe();
  } catch { /* the row still goes */ }
  return id;
}

/**
 * Keep this device's row fresh: run once per app open. A subscription can
 * change under us (iOS rotates the Apple token; a browser renews its
 * endpoint) and the server only knows the row it was last given. If notices
 * are on here, the current one is saved again; a row it replaces is left for
 * the server to prune when it bounces. Returns the id saved, or null.
 */
export async function refreshThisDevice (save) {
  try {
    if (!(await deviceSubscribed())) return null;
    if (shell) {
      const device = nativeDevice();
      if (!device?.token) return null;
      const id = nativeSubscriptionId(device.token);
      await save(id, { apns: device.token, sandbox: Boolean(device.sandbox), ua: navigator.userAgent, savedAt: Date.now() });
      return id;
    }
    const registration = await navigator.serviceWorker?.getRegistration();
    const subscription = await registration?.pushManager?.getSubscription();
    if (!subscription) return null;
    const json = subscription.toJSON();
    const id = subscriptionId(json.endpoint);
    await save(id, { endpoint: json.endpoint, keys: json.keys, ua: navigator.userAgent, savedAt: Date.now() });
    return id;
  } catch (error) {
    console.warn('Could not refresh this device\'s notifications:', error);
    return null;
  }
}

/**
 * Take the icon's badge off and the delivered notices down: run on every
 * open and every return to the front. Every notice the push Lambda sends
 * carries a badge of 1, and nothing ever took it off, so after the first one
 * a red "1" sat on the icon for good (Matt, 2026-12-19: "There's a red dot on
 * my app but I don't know what it's for"). Opening the app IS reading them.
 * Punchlist's `pushHousekeeping` is the model. Never throws.
 */
export async function clearBadge ({ inShell = shell, nav = (typeof navigator !== 'undefined' ? navigator : null), win = (typeof window !== 'undefined' ? window : null) } = {}) {
  try {
    if (inShell) {
      setNativeBadge(0);
      clearNativeNotifications();
      return;
    }
    nav?.clearAppBadge?.()?.catch?.(() => {});
    if (!win || !('Notification' in win) || win.Notification.permission !== 'granted') return;
    const registration = await nav?.serviceWorker?.getRegistration?.();
    const shown = await registration?.getNotifications?.();
    for (const notification of shown || []) notification.close();
  } catch {
    // No worker yet, or the platform refused: they stay until swiped.
  }
}
