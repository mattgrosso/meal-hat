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

/** The order the creamery rows belong to: theirs, unless it has closed. */
export function openOrder (rows = [], now = new Date()) {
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
