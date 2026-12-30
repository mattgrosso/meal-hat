// What a notice said, kept where the app can show it (2026-12-30).
//
// Matt: "Sometimes I get a notification, like a red dot on this app, but then
// when I click it, there's nowhere in here that indicates what it was
// notifying me of ... we should have like a standard way to message in this
// app for whatever the thing is that it was prompting me for."
//
// Opening the app takes the dot and the delivered notices down
// (utils/push.js clearBadge), so before this the notice itself was the only
// record. Now the notifications Lambda (aws-lambda/push/index.mjs) also
// writes each notice it sends a person to
//
//   <hat>/push/<uid>/inbox/<key> = { what, title, body, path, at, until, about }
//
// and every screen's header shows the newest one (components/NoticeStrip.vue)
// with a button that goes where the notice led and "Done". One entry per
// thing (`key`): told again, it replaces itself. It goes when:
//   - he taps Done, or the strip's button, or the notification itself (its
//     address carries `n=<key>`, which App.vue reads);
//   - the thing has been done: the sweep runs `resolved` every 15 minutes
//     (dinner logged, kitchen read out, receipt scanned, delivery taken in,
//     shop planned, said how dinner was);
//   - it runs out (`until`): tonight's dinner and the day's prep and creamery
//     cutoff at midnight, "how was dinner?" after 20 hours, the rest after
//     three days.
//
// Pure and import-free: the push Lambda bundles it.

const DAY = 86400000;
export const KEEP_DAYS = 3;
export const ATE_KEEP_MS = 20 * 3600000;

const list = (node) => (Array.isArray(node) ? node : Object.values(node || {})).filter(Boolean);

/** Which kind of thing a notice (plan.mjs) is about. */
export function noticeWhat (notice = {}) {
  const path = String(notice.path || '');
  if (notice.kind === 'cook') return 'dinner';
  if (notice.kind === 'prep') return 'prep';
  if (notice.kind === 'ate') return 'ate';
  if (notice.kind === 'check') return 'check';
  if (notice.kind === 'delivery') return 'delivery';
  if (path.includes('trip=1')) return 'receipt';
  if (/^creamery/i.test(String(notice.title || ''))) return 'creamery';
  if (notice.kind === 'shop') return 'shop';
  return String(notice.kind || 'note');
}

const keyPart = (value) => String(value ?? '').replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 40);

/**
 * The entry for a notice. `day` is the household's day ("2026-12-30"),
 * `dayEndsAt` the ms of its midnight, `about` what the notice concerns when
 * that is needed to tell it is done (the cook's start for "how was it?", the
 * trip's first tick for a receipt, the delivery's date).
 */
export function inboxEntry (notice, { now = Date.now(), day = '', dayEndsAt = now + DAY, about = null } = {}) {
  const what = noticeWhat(notice);
  const today = ['dinner', 'prep', 'creamery'].includes(what);
  const until = today ? dayEndsAt : what === 'ate' ? now + ATE_KEEP_MS : now + KEEP_DAYS * DAY;
  const key = ['dinner', 'prep', 'creamery'].includes(what)
    ? `${what}-${keyPart(day)}`
    : ['ate', 'receipt', 'delivery'].includes(what)
        ? `${what}-${keyPart(about)}`
        : what;
  return {
    key,
    entry: {
      what,
      title: String(notice.title || ''),
      body: String(notice.body || ''),
      path: String(notice.path || '/'),
      at: now,
      until,
      ...(about != null ? { about } : {})
    }
  };
}

/** The notification's address with its inbox key on it, so tapping it clears the entry. */
export function noticePath (path = '/', key = '') {
  if (!key) return path;
  return `${path}${path.includes('?') ? '&' : '?'}n=${encodeURIComponent(key)}`;
}

/**
 * Has the thing an entry asked for been done? `facts` are what the sweep has
 * just read: { cookedToday, lastCheckAt, trip, creameryArrived, shopPlan,
 * log, cookingNow }. `uid` is whose inbox it is.
 */
export function resolved (entry, facts = {}, uid = '') {
  if (!entry) return true;
  const at = Number(entry.at) || 0;
  switch (entry.what) {
    case 'dinner':
    case 'prep':
      return Boolean(facts.cookedToday);
    case 'check':
      return Number(facts.lastCheckAt) > at;
    case 'receipt': {
      const trip = facts.trip;
      return !trip || Boolean(trip.done) || Number(trip.receiptAt) > at || (entry.about != null && trip.firstTickAt !== entry.about);
    }
    case 'delivery':
      return !facts.creameryArrived || (entry.about != null && facts.creameryArrived.date !== entry.about);
    case 'shop':
      return Number(facts.shopPlan?.wanted) > at || Number(facts.shopPlan?.appliedAt) > at;
    case 'ate': {
      const about = entry.about;
      if (about == null) return false;
      const logged = list(facts.log).find((e) => e.startedAt === about || e.finishedAt === about);
      if (logged) return Boolean(logged.reviews && logged.reviews[uid]);
      return facts.cookingNow?.startedAt !== about; // the cook was closed ("We didn't make it")
    }
    default:
      return false;
  }
}

/** The keys to delete from one person's inbox: done, or run out. */
export function inboxPrune (inbox = {}, facts = {}, uid = '', now = Date.now()) {
  return Object.entries(inbox || {})
    .filter(([, entry]) => !entry || Number(entry.until) <= now || resolved(entry, facts, uid))
    .map(([key]) => key);
}

/** What the strip shows: entries not yet run out, newest first, each with its key. */
export function liveEntries (inbox = {}, now = Date.now()) {
  return Object.entries(inbox || {})
    .filter(([, entry]) => entry && entry.title && Number(entry.until) > now)
    .map(([key, entry]) => ({ key, ...entry }))
    .sort((a, b) => Number(b.at) - Number(a.at));
}

/** The words on the strip's button. */
export function actionLabel (entry = {}) {
  switch (entry.what) {
    case 'dinner': return String(entry.path || '').startsWith('/dinner/') ? 'See the dinner' : "See tonight's dinners";
    case 'prep': return 'See the dinner';
    case 'ate': return 'Say how it was';
    case 'check': return 'Read out the kitchen';
    case 'receipt': return 'Sort out the shop';
    case 'delivery': return 'Put it in the house';
    case 'creamery': return 'Open the list';
    case 'shop': return 'Open the list';
    default: return 'Open it';
  }
}
