// South Mountain Creamery, the household's farm delivery (2026-12-17).
//
// Matt: "How would the meal planner suggest that we add something from the
// creamery? It should consider that when planning meals. But we need to
// update our order by a certain date ... The other thing it needs to know is
// that Carrie will eat meat from the creamery."
//
// The menu job reads the creamery's catalog (its store searches through
// Algolia with a public search-only key in its own page; the cooking course
// has read it since 2026-09-23) and is told when the next order closes and
// lands. It carries NO stock flag: in the catalog is not "available this
// week"; that only shows signed in. Cached for a day per warm Lambda.
//
// The cycle, from Matt (2026-09-23): order by Monday, delivered Wednesday
// night or Thursday morning. A holiday can move it; nothing here knows that.

const APP_ID = 'JMMSNKRPZU';
const SEARCH_KEY = '2210760d93f8d38758c41cb563586f27';
const INDEX = 'prod_SMCLive_Middletown';
const DAY_MS = 86400000;
// What the menu plans around: meat and fish (Carrie eats the creamery's) and
// produce. Their milk, eggs and the rest are a standing order already.
const KINDS = ['Meat & Seafood', 'Produce'];

let cached = null;
let cachedAt = 0;

async function creameryCatalog ({ fetchImpl = fetch, now = Date.now() } = {}) {
  if (cached && now - cachedAt < DAY_MS) return cached;
  const response = await fetchImpl(`https://${APP_ID}-dsn.algolia.net/1/indexes/${INDEX}/query`, {
    method: 'POST',
    headers: { 'X-Algolia-Application-Id': APP_ID, 'X-Algolia-API-Key': SEARCH_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: '', hitsPerPage: 1000, attributesToRetrieve: ['ID', 'Name', 'Price', 'Measurement', 'Categories'] })
  });
  if (!response.ok) throw new Error(`creamery catalog ${response.status}`);
  const hits = (await response.json()).hits || [];
  cached = creameryItems(hits);
  cachedAt = now;
  return cached;
}

/** The hits the menu sees: { id, name, kind, price, size }, meat first. */
function creameryItems (hits = []) {
  return hits
    .map((hit) => ({
      id: String(hit.ID || ''),
      name: String(hit.Name || '').replace(/\s+/g, ' ').trim().slice(0, 80),
      kind: hit.Categories?.[0]?.parent?.name || '',
      price: Number(hit.Price) || 0,
      size: String(hit.Measurement || '').replace(/\.00\b/, '').slice(0, 20)
    }))
    .filter((item) => item.id && item.name && KINDS.includes(item.kind))
    .sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.name.localeCompare(b.name))
    .slice(0, 220);
}

// Every item the creamery sells, by name → its id (milk and butter too, which
// the menu's list above leaves out). The order page names its items but only
// numbers the ones in the delivery it has up; this numbers the rest. Asked of
// the catalog search, not the store, once a day per warm server.
let idsCached = null;
let idsAt = 0;
async function creameryIdsByName ({ fetchImpl = fetch, now = Date.now() } = {}) {
  if (idsCached && now - idsAt < DAY_MS) return idsCached;
  const response = await fetchImpl(`https://${APP_ID}-dsn.algolia.net/1/indexes/${INDEX}/query`, {
    method: 'POST',
    headers: { 'X-Algolia-Application-Id': APP_ID, 'X-Algolia-API-Key': SEARCH_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: '', hitsPerPage: 1000, attributesToRetrieve: ['ID', 'Name'] })
  });
  if (!response.ok) throw new Error(`creamery catalog ${response.status}`);
  const map = {};
  for (const hit of (await response.json()).hits || []) {
    const name = String(hit.Name || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (name && hit.ID) map[name] = String(hit.ID);
  }
  idsCached = map;
  idsAt = now;
  return map;
}

const iso = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;

/**
 * The next order: closes Monday (today, on a Monday), arrives the Thursday
 * after. `today` is the household's YYYY-MM-DD.
 */
function creameryWeek (today) {
  const d = new Date(`${today}T12:00:00Z`);
  const toMonday = (1 - d.getUTCDay() + 7) % 7;
  const monday = new Date(d.getTime() + toMonday * DAY_MS);
  return { orderBy: iso(monday), arrives: iso(new Date(monday.getTime() + 3 * DAY_MS)) };
}

const weekday = (isoDay) => new Date(`${isoDay}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });

const isDay = (value) => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value);
const lines = (value, max = 40) => (Array.isArray(value) ? value : []).filter((l) => typeof l === 'string' && l.length > 0 && l.length <= 300).slice(0, max);

/**
 * The household's real order as the app sent it (read from the creamery's own
 * page, 2026-12-21), checked: → { orderBy, arrives, inOrder: [lines],
 * arriving: { date, items } | null }, or null when there is none to trust.
 */
function realOrder (sent, today) {
  if (!sent || !isDay(sent.orderBy) || !isDay(sent.arrives) || sent.orderBy < today || sent.arrives < sent.orderBy) return null;
  const arriving = sent.arriving && isDay(sent.arriving.date) && sent.arriving.date >= today ? { date: sent.arriving.date, items: lines(sent.arriving.items) } : null;
  return { orderBy: sent.orderBy, arrives: sent.arrives, inOrder: lines(sent.inOrder), arriving: arriving && arriving.items.length ? arriving : null };
}

/** The prompt's section on the creamery. `real` (realOrder) replaces the Monday-to-Thursday guess. */
function creamerySection (items, today, real = null) {
  if (!items?.length) return '';
  const { orderBy, arrives } = real || creameryWeek(today);
  const already = real && real.inOrder.length ? `\nALREADY IN THAT ORDER (do not put these in "buy" again unless a dinner needs more than is there; plan dinners knowing they are coming):\n${real.inOrder.map((l) => `- ${l}`).join('\n')}\n` : '';
  const coming = real && real.arriving ? `\nARRIVING ${weekday(real.arriving.date)} (ordered, can no longer be changed, not in the house yet):\n${real.arriving.items.map((l) => `- ${l}`).join('\n')}\n` : '';
  return `
SOUTH MOUNTAIN CREAMERY (their farm delivery)
A local farm that delivers to the house once a week. The next order closes ${weekday(orderBy)} and arrives ${weekday(arrives)}. Meat and fish from here is the only meat Carrie eats; the cards above say "from the creamery" where that is what they are.${already}${coming}
What it sells now (name, size, price):
${items.map((i) => `- ${i.name} (${i.size || 'each'}, $${i.price.toFixed(2)})`).join('\n')}
`;
}

module.exports = { creameryCatalog, creameryItems, creameryIdsByName, creameryWeek, creamerySection, realOrder, KINDS };
