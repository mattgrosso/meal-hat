// Harris Teeter, through Kroger's official developer API (2026-12-17).
//
// Matt: "It would be awesome if the app knew exactly what they sell and where
// it is." Giant publishes nothing; Kroger's Products API, filtered to one
// store, gives each product's aisle (number, side, bay), price, sale price and
// stock level. The house shops at Harris Teeter Constitution Square (NoMa,
// 1201 1st St NE), Kroger location 09700352.
//
// Two operations, both synchronous (a second or two, no model involved):
//   match:  food names -> the best product at the store, plus a few others to
//           choose from in the app.
//   fresh:  product ids -> today's aisle, price, sale price and stock.
//
// The app keys (KROGER_CLIENT_ID / KROGER_CLIENT_SECRET) are the Lambda's
// environment; the same pair lives in ~/.config/kroger/keys.env for scripts.
// Client-credentials only: nothing here acts as a Kroger customer. Kroger
// allows 10,000 product calls a day per app; a list open costs one or two.

const API = 'https://api.kroger.com/v1';
const LOCATION = '09700352';
const STORE_NAME = 'Harris Teeter';

let token = null;
let tokenUntil = 0;

async function accessToken (env = process.env, fetchImpl = fetch) {
  if (token && Date.now() < tokenUntil) return token;
  const basic = Buffer.from(`${env.KROGER_CLIENT_ID}:${env.KROGER_CLIENT_SECRET}`).toString('base64');
  const res = await fetchImpl(`${API}/connect/oauth2/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials&scope=product.compact'
  });
  if (!res.ok) throw new Error(`Kroger token: ${res.status}`);
  const body = await res.json();
  token = body.access_token;
  tokenUntil = Date.now() + Math.max(60, (Number(body.expires_in) || 1800) - 120) * 1000;
  return token;
}

async function productsGet (params, env, fetchImpl) {
  const query = new URLSearchParams({ 'filter.locationId': LOCATION, ...params });
  const res = await fetchImpl(`${API}/products?${query}`, { headers: { Authorization: `Bearer ${await accessToken(env, fetchImpl)}` } });
  if (!res.ok) throw new Error(`Kroger products: ${res.status}`);
  return (await res.json()).data || [];
}

const titleCase = (s) => String(s || '').toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

/** One product as the app keeps it. */
function shapeProduct (p) {
  const where = (p.aisleLocations || [])[0] || null;
  const item = (p.items || [])[0] || {};
  const price = item.price || {};
  const n = Number(where?.number);
  const label = String(where?.description || '').trim();
  return {
    id: String(p.productId),
    name: String(p.description || '').replace(/[®™]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120),
    brand: String(p.brand || '').slice(0, 60),
    size: String(item.size || '').slice(0, 40),
    aisle: where && Number.isFinite(n) && n > 0
      ? { number: n, label: /^aisle\b/i.test(label) || !label ? '' : titleCase(label), side: String(where.side || ''), bay: Number(where.bayNumber) || 0 }
      : null,
    price: Number(price.regular) || 0,
    promo: Number(price.promo) && Number(price.promo) < Number(price.regular) ? Number(price.promo) : 0,
    stock: String(item.inventory?.stockLevel || ''),
    soldBy: String(item.soldBy || ''),
    // Kroger's departments. The store's open sections (produce, meat, the
    // deli, the bakery) have no aisle number, so this names where to look.
    categories: [...new Set((p.categories || []).map(String))].slice(0, 4)
  };
}

// Words that say nothing about which product a food is.
const FILLER = new Set(['a', 'an', 'and', 'or', 'the', 'of', 'in', 'with', 'for', 'similar', 'shape', 'whatever', 'looks', 'smells', 'good', 'not', 'premade', 'fresh']);
const words = (s) => String(s || '').toLowerCase().replace(/[®™'’]/g, '').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/)
  .filter((w) => w && !FILLER.has(w)).map((w) => w.replace(/(ies)$/, 'y').replace(/(es|s)$/, ''));

/**
 * Which of the store's results a food means. Kroger's own order is a fair
 * start; a result naming more of the food's words, one with an aisle, and one
 * in stock do better. Pure, so the choice can be tested and rerun.
 */
function pickProduct (food, products) {
  const want = words(food);
  if (!products.length) return null;
  const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const forBabies = /\bbaby food\b/i.test(food);
  const forPets = /\b(dog|cat|pet|puppy|kitten)s?\b/i.test(food);
  const scored = products.map((p, rank) => {
    const mine = words(p.name);
    const have = new Set(words(`${p.brand} ${p.name}`));
    // "Cheezits" is "Cheez-It": the food's letters, run together, in the name.
    const squashed = want.length && squash(p.name).includes(squash(food).replace(/s$/, ''));
    const hits = squashed ? want.length : want.filter((w) => have.has(w)).length;
    const recall = want.length ? hits / want.length : 0;
    // Short names that are mostly the food ("Fresh Bunch of Bananas") beat
    // long ones that merely mention it ("Freeze-Dried Bananas Trail Mix").
    const precision = mine.length ? mine.filter((w) => want.includes(w)).length / mine.length : 0;
    const cats = p.categories || [];
    const score = recall * 4 + precision
      + (p.stock && p.stock !== 'TEMPORARILY_OUT_OF_STOCK' ? 0.3 : 0)
      - rank * 0.25
      - (cats.includes('Baby') && !forBabies ? 6 : 0)
      - (cats.includes('Pet Care') && !forPets ? 6 : 0);
    return { p, score, hits };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0].hits ? scored[0].p : null;
}

/** The search phrase for a food: "Penne or Ziti" asks for penne. */
const searchTerm = (food) => String(food || '').split(/\s+or\s+|,|\(/i)[0].trim().slice(0, 60) || String(food || '').slice(0, 60);

/** names: food names, or { name, term } when the food's name searches badly. */
async function match (names, { env = process.env, fetchImpl = fetch } = {}) {
  const out = {};
  for (const entry of names) {
    const name = typeof entry === 'string' ? entry : entry.name;
    const term = (typeof entry === 'object' && entry.term) || searchTerm(name);
    const products = (await productsGet({ 'filter.term': term, 'filter.limit': '20' }, env, fetchImpl)).map(shapeProduct);
    const best = pickProduct(typeof entry === "object" && entry.term ? entry.term : name, products);
    out[name] = { best, others: products.filter((p) => p !== best).slice(0, 8) };
  }
  return out;
}

async function search (term, { env = process.env, fetchImpl = fetch } = {}) {
  return (await productsGet({ 'filter.term': String(term).slice(0, 60), 'filter.limit': '20' }, env, fetchImpl)).map(shapeProduct);
}

async function fresh (ids, { env = process.env, fetchImpl = fetch } = {}) {
  const out = {};
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const found = await productsGet({ 'filter.productId': chunk.join(','), 'filter.limit': '50' }, env, fetchImpl);
    for (const p of found) out[String(p.productId)] = shapeProduct(p);
  }
  return out;
}

/**
 * The request the app sends: { store: { match: [names], fresh: [ids], search: term } }.
 * Bounded, so one request can't spend the day's allowance.
 */
async function handleStore (request, options = {}) {
  const names = [...new Set((Array.isArray(request?.match) ? request.match : []).map((n) => String(n || '').trim()).filter(Boolean))].slice(0, 25);
  const ids = [...new Set((Array.isArray(request?.fresh) ? request.fresh : []).map(String).filter((id) => /^\d{6,14}$/.test(id)))].slice(0, 150);
  const term = typeof request?.search === 'string' ? request.search.trim() : '';
  const result = { store: STORE_NAME, location: LOCATION, at: Date.now() };
  if (names.length) result.matched = await match(names, options);
  if (ids.length) result.fresh = await fresh(ids, options);
  if (term) result.found = await search(term, options);
  return result;
}

module.exports = { handleStore, match, fresh, search, pickProduct, shapeProduct, searchTerm, words, LOCATION, STORE_NAME };
