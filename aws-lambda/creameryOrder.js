// The household's real South Mountain Creamery order, read signed in.
//
// Matt, 2026-12-21: "what I really like is for me to be able to or Carrie to
// be able to go to add things to our order and for you to be able to see when
// that order is coming and what's in the order … I would very much like to
// not have to think about it." And, on how: "don't build anything that will
// overload their systems or trigger any notice. We're not pressed for time on
// these checks so let's take it easy."
//
// So this is deliberately light. The whole order is on ONE ordinary page of
// the store (Manage Orders: each coming delivery, what's in it, when it
// closes). A read is: the sign-in box, the sign-in itself (two small posts,
// exactly what the store's own page does) and that one page. Four requests,
// one after another, never in parallel, never retried in a loop. The caller
// decides how often; once a day is the plan.
//
// The store's robots file asks crawlers to stay out. This is the household
// reading its own account, as itself, a few requests a day; Matt's call
// (2026-12-21: "I'm not that worried about the robots file for my own stuff").
//
// The sign-in (the creamery account's email and password) lives in the
// server's settings (CREAMERY_EMAIL, CREAMERY_PASSWORD) and in
// ~/.config/creamery/keys.env on Matt's laptop. Never in the app, the
// database or a log.

const STORE = 'https://store.southmountaincreamery.com';
// An ordinary browser's name: the store's pages are built for one.
const AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const unescapeHtml = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');
const text = (html) => unescapeHtml(String(html || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

/** A tiny cookie jar: the store's session is a few cookies set along the way. */
function jar () {
  const cookies = new Map();
  return {
    take (response) {
      const set = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
      for (const line of set) {
        const [pair] = line.split(';');
        const at = pair.indexOf('=');
        if (at > 0) cookies.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
      }
    },
    header () { return [...cookies].map(([k, v]) => `${k}=${v}`).join('; '); },
    size () { return cookies.size; }
  };
}

/** One request, following redirects by hand so every cookie on the way is kept. */
async function ask (path, { cookies, fetchImpl = fetch, method = 'GET', body, headers = {}, referer = `${STORE}/p/shop/addons` } = {}) {
  let url = path.startsWith('http') ? path : `${STORE}${path}`;
  let response = null;
  for (let hop = 0; hop < 6; hop++) {
    response = await fetchImpl(url, {
      method: hop ? 'GET' : method,
      body: hop ? undefined : body,
      redirect: 'manual',
      headers: { 'User-Agent': AGENT, Accept: 'text/html,*/*', Referer: referer, ...(cookies.size() ? { Cookie: cookies.header() } : {}), ...(hop ? {} : headers) }
    });
    cookies.take(response);
    const next = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
    if (!next) break;
    url = new URL(next, url).toString();
  }
  return { status: response.status, url, html: await response.text() };
}

const field = (html, name) => {
  const tag = (String(html).match(new RegExp(`<input[^>]*name=['"]${name}['"][^>]*>`, 'i')) || [])[0] || '';
  return unescapeHtml((tag.match(/value=['"]([^'"]*)['"]/i) || [])[1] || '');
};

/**
 * Sign in the way the store's own page does: open the sign-in box (it hands
 * out two one-time tokens), check the password, then post the form.
 * → the cookie jar to read with. Throws a plain sentence when it can't.
 */
async function signIn ({ email, password, fetchImpl = fetch } = {}) {
  if (!email || !password) throw new Error('The creamery sign-in is not set up.');
  const cookies = jar();
  const box = await ask('/x/popup/login', { cookies, fetchImpl });
  const security = field(box.html, 'LoginSecurity');
  const token = field(box.html, 'SubmitToken');
  if (!security || !token) throw new Error('The creamery’s sign-in box has changed shape.');
  // The page sends the pair URI-encoded inside a small JSON string, as plain text.
  const check = await ask(`/l/Ajax/check-login/${security}/${Date.now()}`, {
    cookies, fetchImpl, method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
    body: `{"username":"${encodeURIComponent(email)}", "password":"${encodeURIComponent(password)}"}`
  });
  if (check.html.trim() !== 'PASSED') throw new Error(`The creamery refused the sign-in: ${text(check.html).slice(0, 140) || check.status}`);
  const form = new FormData();
  form.set('LoginEmail', email);
  form.set('LoginPassword', password);
  form.set('LoginSecurity', security);
  form.set('SubmitToken', token);
  form.set('Redirect', '');
  await ask('/s/submit/login', { cookies, fetchImpl, method: 'POST', body: form });
  return cookies;
}

/** The Manage Orders page, signed in. Throws when the page isn't the signed-in one. */
async function ordersPage ({ cookies, fetchImpl = fetch }) {
  const page = await ask('/p/dashboard/manage-orders', { cookies, fetchImpl });
  if (!/Scheduled Deliveries/.test(page.html)) throw new Error('The creamery did not show the orders page (signed out, or the page has changed).');
  return page.html;
}

const money = (s) => { const m = String(s || '').replace(/,/g, '').match(/-?\d+(?:\.\d+)?/); return m ? Number(m[0]) : null; };
const iso = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
// Deposits and returns ride along on every order; they are not food.
const NOT_FOOD = /deposits?( returned)?$/i;

/**
 * "Add groceries thru Saturday 12/26" for a delivery on 2026-12-30 → '2026-12-26'.
 * The page gives no year: it is the latest such date on or before the delivery.
 */
function closesOn (note, delivery) {
  const m = String(note || '').match(/thru\s+\w+\s+(\d{1,2})\/(\d{1,2})/i);
  if (!m || !/^\d{4}-\d\d-\d\d$/.test(delivery || '')) return null;
  const year = Number(delivery.slice(0, 4));
  let day = new Date(Date.UTC(year, Number(m[1]) - 1, Number(m[2])));
  if (iso(day) > delivery) day = new Date(Date.UTC(year - 1, Number(m[1]) - 1, Number(m[2])));
  return iso(day);
}

/**
 * The "Scheduled Deliveries" list on the Manage Orders page, as data:
 * → { deliveries: [{ date: '2026-12-30', label: 'Wednesday, December 30',
 *       note: 'Add groceries thru Saturday 12/26', closes: '2026-12-26' | null,
 *       open: can it still be changed, total: 50.06 | null,
 *       items: [{ name, vendor, size, qty, price }] }] }   soonest first.
 * `price` is the line's price (all of that item), as the page shows it.
 * Pure: the page's HTML in, plain data out. A page it can't read gives no deliveries.
 */
function parseOrders (html) {
  const page = String(html || '');
  const from = page.indexOf('Scheduled Deliveries');
  if (from < 0) return { deliveries: [] };
  const list = page.slice(from);
  const starts = [...list.matchAll(/<div class='account-item-container/g)].map((m) => m.index);
  const deliveries = [];
  starts.forEach((start, i) => {
    const block = list.slice(start, starts[i + 1] ?? list.length);
    const date = (block.match(/data-(?:init|alternate)='(\d{4}-\d\d-\d\d)'/) || [])[1];
    if (!date) return;
    const label = text((block.match(/class='account-item-text'>([\s\S]*?)<\/div>/) || [])[1]);
    const note = text((block.match(/class='account-item-days'>([\s\S]*?)<\/div>\s*<\/div>/) || [])[1]);
    const rows = [...block.matchAll(/<div class='account-item-multi-fields account-item-item-list'/g)].map((m) => m.index);
    const items = [];
    rows.forEach((at, r) => {
      const row = block.slice(at, rows[r + 1] ?? block.length);
      const name = text((row.match(/class='account-item-name'>([\s\S]*?)<\/div>/) || [])[1]);
      const qty = Number(text((row.match(/class='item-order-quantity[^']*'[^>]*>([\s\S]*?)<\/span>/) || [])[1]));
      if (!name || NOT_FOOD.test(name) || !(qty > 0)) return;
      items.push({
        name,
        vendor: text((row.match(/class='account-item-vendor'>([\s\S]*?)<\/div>/) || [])[1]),
        size: text((row.match(/class='account-item-sub center'>([\s\S]*?)<\/div>/) || [])[1]),
        qty,
        price: money(text((row.match(/class='account-item-sub right'[^>]*>([\s\S]*?)<\/div>/) || [])[1]))
      });
    });
    const closes = closesOn(note, date);
    const totalAt = block.search(/Order Total/);
    const total = totalAt < 0 ? null : money((text(block.slice(totalAt, totalAt + 600)).match(/\$\s?[\d,]+\.\d\d/) || [])[0]);
    deliveries.push({ date, label, note, closes, open: Boolean(closes), total, items });
  });
  deliveries.sort((a, b) => a.date.localeCompare(b.date));
  return { deliveries };
}

// A sign-in is kept for a quarter of an hour while this server stays warm, so
// a tap that follows a read (or a long list sent in turns) signs in once.
const SESSION_FOR = 15 * 60 * 1000;
let session = null;
/** → { cookies, html }: the orders page, signed in, with as few requests as it takes. */
async function openOrders ({ email, password, fetchImpl = fetch }) {
  if (session && session.email === email && Date.now() - session.at < SESSION_FOR) {
    try { return { cookies: session.cookies, html: await ordersPage({ cookies: session.cookies, fetchImpl }) }; } catch { session = null; }
  }
  const cookies = await signIn({ email, password, fetchImpl });
  const html = await ordersPage({ cookies, fetchImpl });
  session = { email, cookies, at: Date.now() };
  return { cookies, html };
}

/**
 * Each item's creamery id, where it can be known: from the cart the page has
 * up (it numbers its rows), else by name from the catalog (`byName`, lowercase
 * name → id). An item nobody can number just has none.
 */
function withIds (deliveries = [], cart = null, byName = {}) {
  const cartDate = cart ? deliveryFor(cart.label, deliveries)?.date : null;
  const fromCart = new Map((cart?.items || []).map((item) => [item.name.toLowerCase(), item.id]));
  return deliveries.map((delivery) => ({
    ...delivery,
    items: delivery.items.map((item) => {
      const key = item.name.toLowerCase();
      const id = (delivery.date === cartDate && fromCart.get(key)) || byName[key] || null;
      return id ? { ...item, id: String(id) } : item;
    })
  }));
}

/**
 * What to keep of deliveries that can no longer change: the record of what
 * came, for putting it in the house on the day (the page drops a delivery
 * once it has arrived). → writes under fridge/<key>, one path per field so a
 * "taken in" mark beside them is never wiped.
 */
function closedWrites (deliveries = []) {
  const writes = {};
  for (const d of deliveries) {
    if (d.open || !d.items.length) continue;
    writes[`creameryDelivered/${d.date}/date`] = d.date;
    writes[`creameryDelivered/${d.date}/label`] = d.label;
    writes[`creameryDelivered/${d.date}/total`] = d.total;
    writes[`creameryDelivered/${d.date}/items`] = d.items;
  }
  return writes;
}

/** Sign in and read the order: four requests, or one while a sign-in is kept. → parseOrders' shape plus readAt. */
async function readOrders ({ email, password, fetchImpl = fetch, now = Date.now(), byName = {} } = {}) {
  const { html } = await openOrders({ email, password, fetchImpl });
  return { readAt: now, deliveries: withIds(parseOrders(html).deliveries, parseCart(html), byName) };
}

// ---------------------------------------------------------------------------
// Changing the order (2026-12-21). Matt: "I remove anything I don't want you to
// order and then click one button to add all of the items to our cart in the
// correct quantities." Only ever on that tap; nothing here runs by itself.
//
// How the store does it (watched once in a browser, with Matt's yes: salted
// butter added to the Dec 30 order and taken straight back out):
//   - the signed-in session has ONE delivery "selected", the next open one;
//   - an item's quick view (/p/Ajax/quickview/pdp/<item id>) carries a
//     one-item link for add and, when it's in the order, for remove;
//   - GET /p/Ajax/order-manage/<add|remove>/<that link>/-/false/<time>
//     changes the quantity by one and answers
//     "<item id>|||<new quantity>|||<delivery id>|||…", or "ERROR-…".
// One unit is two small requests, made one after another with a pause.

const WHY = {
  'ERROR-MAXED-OUT': 'the creamery has no more of it for this delivery',
  'ERROR-DATE-NOT-AVAILABLE': 'it isn’t offered for this delivery',
  'ERROR-SKIPPED-ORDER': 'this delivery is paused',
  'ERROR-PAST-CUTOFF': 'the order has closed',
  'ERROR-EXTENDED-BELOW-MIN': 'the order is below the creamery’s minimum',
  'ERROR-EXTENDED-NOT-ALLOWED': 'the creamery won’t take changes to this order now'
};
// In one request: the app's gateway gives a request thirty seconds, and a
// unit is two calls and two pauses. The app sends a longer list in turns.
const MAX_UNITS = 6;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The cart the session has selected, from the same page:
 * → { id: '6107747', label: 'Wed 12/30', items: [{ id, name, qty }] } or null.
 */
function parseCart (html) {
  const page = String(html || '');
  // The selected tab is the one with no hover/option class; its date is in the innermost div.
  const pick = page.match(/<div class='cart-selector\s*' data-cart-select='(\d+)'>[\s\S]{0,300}?<div data-cart-select='\1'>([^<]*)<\/div>/);
  if (!pick) return null;
  const id = pick[1];
  const label = text(pick[2]);
  const at = page.search(new RegExp(`<div class='cart-contents[^']*' data-cart-select='${id}'`));
  const end = at < 0 ? -1 : page.indexOf("<div class='cart-contents", at + 30);
  const block = at < 0 ? '' : page.slice(at, end < 0 ? at + 60000 : end);
  const items = [];
  const rows = [...block.matchAll(/<div id='DODRow-\d+' class='cart-item qv-button[^']*' data-qvid='(\d+)'/g)];
  rows.forEach((m, i) => {
    const row = block.slice(m.index, rows[i + 1]?.index ?? block.length);
    const qty = Number(text((row.match(/class='item-order-quantity[^']*'[^>]*>([\s\S]*?)<\/span>/) || [])[1]));
    items.push({ id: m[1], name: text((row.match(/class='item-name'>([\s\S]*?)<\/span>/) || [])[1]), qty: qty > 0 ? qty : 0 });
  });
  return { id, label, items };
}

/** The delivery (from parseOrders) a cart label like "Wed 12/30" means. */
function deliveryFor (label, deliveries = []) {
  const m = String(label || '').match(/(\d{1,2})\/(\d{1,2})/);
  if (!m) return null;
  return deliveries.find((d) => Number(d.date.slice(5, 7)) === Number(m[1]) && Number(d.date.slice(8, 10)) === Number(m[2])) || null;
}

/** An item's one-step link out of its quick view, for 'add' or 'remove'. */
function stepLink (quickview, mode) {
  const found = [...String(quickview || '').matchAll(/orderManage\(\\?["'](add|remove)\\?["'],\s*\\?["']([A-Za-z0-9~_.%|-]{20,200})\\?["']/g)].find((m) => m[1] === mode);
  return found ? found[2] : null;
}

/**
 * Add to and take out of ONE delivery, a unit at a time.
 *   date    the delivery, 'YYYY-MM-DD' (must be the open one the store has selected)
 *   add     [{ id: creamery item id, qty }]
 *   remove  [{ id, qty }]   only what is in the order now is touched
 * → { readAt, deliveries (read again afterwards), results: [{ id, mode, asked, done, qty, why? }] }
 * Throws a plain sentence when nothing could be tried at all.
 */
async function changeOrder ({ email, password, date, add = [], remove = [], fetchImpl = fetch, now = Date.now(), pause = 400, byName = {} } = {}) {
  const clean = (list) => (Array.isArray(list) ? list : [])
    .map((row) => ({ id: String(row?.id || ''), qty: Math.max(1, Math.min(6, Math.round(Number(row?.qty) || 1))) }))
    .filter((row) => /^\d{2,7}$/.test(row.id));
  const adds = clean(add);
  const removes = clean(remove);
  const units = [...adds, ...removes].reduce((sum, row) => sum + row.qty, 0);
  if (!units) throw new Error('Nothing to change.');
  if (units > MAX_UNITS) throw new Error(`That is too many at once (${units}); ${MAX_UNITS} at a time.`);

  const { cookies, html: before } = await openOrders({ email, password, fetchImpl });
  const { deliveries } = parseOrders(before);
  const cart = parseCart(before);
  const selected = cart && deliveryFor(cart.label, deliveries);
  const target = deliveries.find((d) => d.date === date);
  if (!target) throw new Error('The creamery has no delivery on that day.');
  if (!target.open) throw new Error('That order has closed.');
  if (!selected || selected.date !== date) throw new Error(`The creamery has its ${selected ? selected.label : 'other'} order up, not this one. Nothing was changed.`);

  const inCart = new Map(cart.items.map((item) => [item.id, item.qty]));
  const referer = `${STORE}/p/dashboard/manage-orders`;
  const results = [];
  const step = async (id, mode) => {
    const view = await ask(`/p/Ajax/quickview/pdp/${id}/${Date.now()}`, { cookies, fetchImpl, referer });
    const link = stepLink(view.html, mode);
    if (!link) return { ok: false, why: mode === 'add' ? 'it isn’t offered for this delivery' : 'it isn’t in the order' };
    await wait(pause);
    const answer = (await ask(`/p/Ajax/order-manage/${mode}/${link}/-/false/${Date.now()}`, { cookies, fetchImpl, referer })).html.trim();
    await wait(pause);
    if (answer.startsWith('ERROR')) return { ok: false, why: WHY[Object.keys(WHY).find((code) => answer.startsWith(code))] || 'the creamery refused it' };
    const [, qty, deliveryId] = answer.split('|||');
    if (deliveryId && deliveryId !== cart.id) return { ok: false, why: 'the creamery put it on a different delivery; check their site', stop: true };
    return { ok: true, qty: Number(qty) || 0 };
  };
  let halted = false;
  for (const [mode, list] of [['remove', removes], ['add', adds]]) {
    for (const row of list) {
      const result = { id: row.id, mode, asked: row.qty, done: 0, qty: inCart.get(row.id) || 0 };
      results.push(result);
      if (halted) { result.why = 'stopped early'; continue; }
      const limit = mode === 'remove' ? Math.min(row.qty, result.qty) : row.qty;
      if (mode === 'remove' && !limit) { result.why = 'it isn’t in the order'; continue; }
      for (let i = 0; i < limit; i++) {
        const one = await step(row.id, mode);
        if (!one.ok) { result.why = one.why; if (one.stop) halted = true; break; }
        result.done += 1;
        result.qty = one.qty;
      }
    }
  }
  // Read it once more: what the app shows is what the creamery now says.
  const after = await ordersPage({ cookies, fetchImpl });
  return { readAt: now, deliveries: withIds(parseOrders(after).deliveries, parseCart(after), byName), results };
}

module.exports = { signIn, ordersPage, parseOrders, readOrders, changeOrder, withIds, closedWrites, parseCart, deliveryFor, stepLink, closesOn, jar, ask, text, unescapeHtml, STORE, MAX_UNITS };


