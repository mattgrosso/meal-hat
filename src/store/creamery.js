// South Mountain Creamery on the list (2026-12-17). Pure.
//
// Matt: the planner should suggest things from the creamery, "but we need to
// update our order by a certain date", and "Carrie will eat meat from the
// creamery". Then: "I think the app should keep track of where it told me to
// buy things."
//
// So a row the menu sends to the creamery says so (`shop: 'creamery'`, the
// creamery's item id, the order it belongs to); the list boxes those apart
// from the Harris Teeter walk under the order's deadline; and ticking any row
// records on the food where it was bought (`boughtAt: { shop, on }`). The
// menu reads that back: a card whose food was last bought at the creamery is
// "from the creamery", which is the meat Carrie eats (src/store/menu.js).
//
// The cycle (Matt, 2026-09-23): order by Monday, delivered Wednesday night or
// Thursday morning. A holiday can move it; nothing here knows that.

export const CREAMERY_NAME = 'South Mountain Creamery';
export const CREAMERY_STORE = 'https://store.southmountaincreamery.com/p/shop/addons/meat-seafood';

const DAY_MS = 86400000;
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The next order from `now` (local time): closes Monday (today, on a Monday), arrives Thursday. */
export function creameryWeek (now = new Date()) {
  const toMonday = (1 - now.getDay() + 7) % 7;
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + toMonday, 12);
  return { orderBy: iso(monday), arrives: iso(new Date(monday.getTime() + 3 * DAY_MS)) };
}

/**
 * The real order (2026-12-21): the server reads the creamery's own page once
 * a day and on a tap (aws-lambda/creameryOrder.js) and keeps it at
 * fridge/<key>/creameryOrder = { readAt, deliveries: [{ date, label, closes,
 * open, total, items: [{ id?, name, size, qty, price }] }], error }.
 * The next delivery that can still be changed, or null.
 */
export function nextOpenDelivery (order, now = new Date()) {
  const today = iso(now);
  return (order?.deliveries || []).filter((d) => d && d.open && d.closes && d.closes >= today).sort((a, b) => a.date.localeCompare(b.date))[0] || null;
}

/** The order the creamery rows belong to: the real one when it's known, else theirs, unless it has closed. */
export function openOrder (rows = [], now = new Date(), order = null) {
  const real = nextOpenDelivery(order, now);
  if (real) return { orderBy: real.closes, arrives: real.date, real: true };
  const today = iso(now);
  const stamped = rows.map((row) => row?.orderBy).filter((day) => day && day >= today).sort()[0];
  return stamped ? { orderBy: stamped, arrives: iso(new Date(new Date(`${stamped}T12:00:00`).getTime() + 3 * DAY_MS)) } : creameryWeek(now);
}

/** "Monday, December 21" */
export const dayLabel = (day) => new Date(`${day}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

/**
 * The creamery's photo of an item, from the catalog's ImgPaths (2026-12-18):
 * a site path, served from their CDN. Null for anything else.
 */
export function creameryPhotoUrl (imgPaths) {
  const path = (Array.isArray(imgPaths) ? imgPaths : [])[0];
  if (typeof path !== 'string' || !/^\/[\w\-./]+\.(jpe?g|png|webp)$/i.test(path) || path.includes('..')) return null;
  return `https://cdn.southmountaincreamery.com${path}`;
}

/** The item's page at the creamery, when the menu named one. */
export function creameryItemUrl (id, name = '') {
  if (!id) return CREAMERY_STORE;
  const slug = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `https://store.southmountaincreamery.com/p/shop/item/${encodeURIComponent(id)}/${slug}`;
}

export const isCreamery = (row) => row?.shop === 'creamery';

/** Where a ticked row was bought, kept on its food. */
export const boughtAt = (row, day) => ({ shop: isCreamery(row) ? 'creamery' : 'store', on: day });

/** A row moved by hand between the shops. */
export function movePatch (row, toCreamery, now = new Date()) {
  if (toCreamery) {
    const { orderBy, arrives } = creameryWeek(now);
    return { shop: 'creamery', orderBy, arrives };
  }
  return { shop: null, orderBy: null, arrives: null, creameryId: null };
}

/**
 * The order as one message for Carrie, who places it (Matt, 2026-12-21: "can
 * we instead just have the button compose a message to Carrie that she then
 * can easily act on"). Each item: its name, how many, and its own page.
 * `items` = [{ name, amount, url }].
 */
export function orderMessage ({ orderBy, items = [] } = {}) {
  const lines = [orderBy ? `Creamery order, closes ${dayLabel(orderBy)}:` : 'Creamery order:', ''];
  for (const item of items) {
    if (!item?.name) continue;
    lines.push(`- ${item.name}${item.amount ? ` (${item.amount})` : ''}`);
    if (item.url) lines.push(`  ${item.url}`);
  }
  return lines.join('\n').trim();
}

/** A new text with the message filled in, for a phone that can't share. */
export const smsLink = (text) => `sms:&body=${encodeURIComponent(text)}`;

// ---------------------------------------------------------------------------
// Adding the list's creamery rows to the real order (2026-12-21). Matt: "I
// remove anything I don't want you to order and then click one button to add
// all of the items to our cart in the correct quantities."

const UNIT_WORDS = { lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb', oz: 'oz', ounce: 'oz', ounces: 'oz', count: 'count', ct: 'count', dozen: 'dozen', gallon: 'gallon', gallons: 'gallon', quart: 'quart', quarts: 'quart', pint: 'pint', pints: 'pint' };
const measure = (text) => {
  const m = String(text || '').toLowerCase().match(/(\d+(?:\.\d+)?|\.\d+)\s*([a-z]+)?/);
  if (!m) return null;
  return { n: Number(m[1]), unit: UNIT_WORDS[m[2]] || (m[2] ? null : '') };
};

/**
 * How many of the creamery's packages a row means. "2 lb" of something sold
 * by the 1 lb is 2; "1 lb" of something sold by the 1.5 lb is 1; a bare "2"
 * is two packages; anything that can't be compared is 1. Never more than 6.
 */
export function packagesFor (amount, size) {
  const want = measure(amount);
  if (!want || !(want.n > 0)) return 1;
  if (want.unit === '') return Math.max(1, Math.min(6, Math.round(want.n)));
  const pack = measure(size);
  if (!pack || !(pack.n > 0) || !want.unit || want.unit !== pack.unit) return 1;
  return Math.max(1, Math.min(6, Math.ceil(want.n / pack.n - 0.01)));
}

/** How many of an item a delivery holds now (by the creamery's item id). */
export const inOrderQty = (delivery, creameryId) => (creameryId ? (delivery?.items || []).filter((item) => String(item.id || '') === String(creameryId)).reduce((sum, item) => sum + (Number(item.qty) || 0), 0) : 0);

/**
 * What a tap would do. `rows` = [{ key, name, creameryId, amount, size }].
 * → [{ key, name, id, want, have, add }]: `add` is how many more the order
 * needs to reach what the row means. A row with no creamery item can't be added.
 */
export function orderPlan (rows = [], delivery = null) {
  return rows.map((row) => {
    const id = row.creameryId ? String(row.creameryId) : null;
    const want = packagesFor(row.amount, row.size);
    const have = inOrderQty(delivery, id);
    return { key: row.key, name: row.name, id, want, have, add: id ? Math.max(0, want - have) : 0 };
  });
}

/** [{ id, qty }] cut into turns of at most `max` units, splitting a big one. */
export function turns (list = [], max = 6) {
  const out = [[]];
  let room = max;
  for (const row of list) {
    let left = row.qty;
    while (left > 0) {
      if (!room) { out.push([]); room = max; }
      const take = Math.min(left, room);
      out[out.length - 1].push({ id: row.id, qty: take });
      left -= take;
      room -= take;
    }
  }
  return out.filter((turn) => turn.length);
}

/**
 * What happened, in a sentence or two. `results` = the server's
 * [{ id, mode, asked, done, why }] from every turn; `names` = id → name.
 */
export function changeSummary (results = [], names = {}) {
  const byId = new Map();
  for (const r of results) {
    const key = `${r.mode}:${r.id}`;
    const sum = byId.get(key) || { ...r, asked: 0, done: 0, why: '' };
    sum.asked += r.asked; sum.done += r.done; sum.why = r.why || sum.why;
    byId.set(key, sum);
  }
  const all = [...byId.values()];
  const added = all.filter((r) => r.mode === 'add' && r.done > 0);
  const removed = all.filter((r) => r.mode === 'remove' && r.done > 0);
  const short = all.filter((r) => r.done < r.asked);
  const label = (r) => `${r.done > 1 ? `${r.done} ` : ''}${names[r.id] || 'an item'}`;
  const listed = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
  const lines = [];
  if (added.length) lines.push(`Added to the order: ${listed(added.map(label))}.`);
  if (removed.length) lines.push(`Taken out: ${listed(removed.map(label))}.`);
  for (const r of short) lines.push(`${r.mode === 'add' ? 'Couldn’t add' : 'Couldn’t take out'} ${names[r.id] || 'an item'}${r.done ? ` (got ${r.done} of ${r.asked})` : ''}: ${r.why || 'the creamery didn’t take it'}.`);
  return lines.join(' ') || 'Nothing changed.';
}

/** "read 20 minutes ago" for the line under the box. */
export function readAgo (readAt, now = Date.now()) {
  const minutes = Math.round((now - Number(readAt || 0)) / 60000);
  if (!readAt || minutes < 0) return '';
  if (minutes < 2) return 'just now';
  if (minutes < 60) return `${minutes} minutes ago`;
  if (minutes < 36 * 60) return `${Math.round(minutes / 60)} hour${Math.round(minutes / 60) === 1 ? '' : 's'} ago`;
  return `${Math.round(minutes / 1440)} days ago`;
}

// ---------------------------------------------------------------------------
// A delivery that has come goes into the house (2026-12-21). Matt: "This
// should also help suppergood keep track of what we have in the house, yeah?"
// Creamery food has no receipt, and Carrie adds things on the creamery's own
// site that never touch the list. The server keeps what each delivery held
// once it can no longer change (fridge/<key>/creameryDelivered/<date>); on
// the day, Shopping offers to put it in the house.

const MEATS = /^(beef|chicken|pork|turkey|lamb|bison|veal|duck)$/i;
// Sizes and the creamery's own shorthand, which are not part of what a food is called.
const NOT_A_NAME = /\d|^(hg|qt|gal|pt|pint|quart|gallon|half gallon|seasonal|each)$/i;
const sentence = (text) => { const t = String(text).replace(/\s+/g, ' ').trim().toLowerCase(); return t ? t[0].toUpperCase() + t.slice(1) : ''; };

/**
 * A plain name for a creamery item, to start from (he can change it, and the
 * change is remembered): "Butter - Unsalted - 1 lbs - 4 sticks" → "Unsalted
 * butter"; "Chicken - Breasts" → "Chicken breasts"; "Yogurt - Plain - 32oz" →
 * "Plain yogurt"; "Whole Homogenized - HG" → "Whole milk".
 */
export function houseName (creameryName) {
  const parts = String(creameryName || '').replace(/\([^)]*\)/g, ' ').split(' - ').map((part) => part.replace(/\s+/g, ' ').trim()).filter((part) => part && !NOT_A_NAME.test(part));
  if (!parts.length) return sentence(String(creameryName || '').replace(/\([^)]*\)/g, ' '));
  const [first, second] = parts;
  // Their milks are named for how they're made, never "milk".
  if (/homogenized|creamline|skim|2%|1%/i.test(first) && !/milk|cream|yogurt|kefir|butter/i.test(parts.join(' '))) return sentence(`${first.replace(/\s*homogenized/i, '')} milk`.trim());
  if (!second) return sentence(first);
  return MEATS.test(first) ? sentence(`${first} ${second}`) : sentence(`${second} ${first}`);
}

const dayOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Deliveries that have come (in the last six days) and are not in the house yet, oldest first. */
export function deliveriesToTakeIn (delivered = {}, now = new Date()) {
  const today = dayOf(now);
  const since = dayOf(new Date(now.getTime() - 6 * DAY_MS));
  return Object.values(delivered || {})
    .filter((d) => d && d.date && d.date <= today && d.date >= since && !d.takenAt && Array.isArray(d.items) && d.items.length)
    .sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * The lines to offer for one delivery: [{ key, id, creamery, qty, name, rowId }].
 * The name is what he called it last time (`remembered`: creamery id → name),
 * else the list row that asked for it, else a plain guess. `rows` =
 * [{ id, creameryId, name }] (the list's creamery rows, to tick when it's in).
 */
export function takeInLines (delivery, { remembered = {}, rows = [] } = {}) {
  return (delivery?.items || []).map((item, i) => {
    const id = item.id ? String(item.id) : null;
    const row = id ? rows.find((r) => String(r.creameryId || '') === id) : null;
    return { key: `${id || 'x'}-${i}`, id, creamery: item.name, qty: Number(item.qty) > 0 ? Number(item.qty) : 1, name: (id && remembered[id]) || row?.name || houseName(item.name), rowId: row?.id || null };
  });
}
