// The menu: every dinner the house can make right now, written by Claude
// after each fridge check and receipt (aws-lambda/menu.js has the why, in
// Matt's words). This file is everything the apps do with it that is plain
// arithmetic, and it is pure: the phone, the kitchen wall
// (~/code/enjoy-cooking/src/kitchen imports this very file) and the household
// server all read the menu the same way.
//
//   fridge/<key>/menu        { madeAt, madeFor, note, dinners: [...], buy: [...] }
//   fridge/<key>/menuWanted  a time: "the house changed, the menu is stale"
//   fridge/<key>/menuJob     { startedAt, by }: someone is already asking
//
// A dinner says which CARDS it draws on and how much of each
// (`uses: [{ cardId, amount, packages }]`). So "can this be made tonight",
// "how many dinners are in the house" and "what does cooking it use up" are
// sums over the fridge's cards as they stand NOW. The menu does not have to
// be rewritten when a dinner is cooked: the cards change and the sums follow.

const DAY = 86400000;
const list = (node) => (Array.isArray(node) ? node : Object.values(node || {})).filter(Boolean);
const iso = (date) => {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};
const toDay = (value) => {
  if (!value) return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const n = Number(value);
  const at = new Date(Number.isFinite(n) ? (n < 1e11 ? n * 1000 : n) : value);
  return Number.isNaN(at.getTime()) ? null : iso(at);
};

/**
 * Is this card food that is in the house? Every card is, until someone takes
 * it off (cooked, "It's gone", a read-out). The guessed use-by date used to
 * decide this, so a food quietly left the dinners while The house still
 * listed it; Matt, 2026-12-16: "I can let you know if food goes bad."
 */
export function cardIsHere (timer) {
  return Boolean(timer && timer.title);
}

/** How many packages each card holds now: { cardId: count }. */
export function cardCounts (timers = {}, now = new Date()) {
  const out = {};
  for (const [id, timer] of Object.entries(timers || {})) {
    if (cardIsHere(timer, now)) out[id] = Number(timer.quantity) > 0 ? Number(timer.quantity) : 1;
  }
  return out;
}

const norm = (name) => String(name || '').trim().toLowerCase();

/**
 * What Claude is sent. `timers` are the fridge's cards by id; `meals` the
 * hat; `recipes` the weeknight recipes (for their minutes); `log`, `tried`,
 * `passes` and `missing` are the kitchen's own records (<hat>/cooking/kitchen).
 */
export function menuRequest ({ timers = {}, catalog = {}, meals = {}, recipes = {}, log = {}, tried = {}, passes = {}, missing = {}, lessons = {}, chosen = [], turnedDown = {}, creameryOrder = null, asked = [], now = new Date() } = {}) {
  const today = iso(now);
  const byName = new Map(list(catalog).filter((entry) => entry?.name).map((entry) => [norm(entry.name), entry]));
  const inventory = Object.entries(timers || {})
    .filter(([id, timer]) => id.length <= 40 && cardIsHere(timer, now))
    .map(([id, timer]) => {
      const entry = byName.get(norm(timer.title));
      const card = { id, title: String(timer.title).slice(0, 80), quantity: Number(timer.quantity) > 0 ? Number(timer.quantity) : 1 };
      // What one package holds, in the unit their own meals use: it is what lets "2 cups" become half a bag.
      if (entry && Number(entry.packageSize) > 0 && entry.defaultUnits) card.unit = `${entry.packageSize} ${entry.defaultUnits}`.slice(0, 40);
      // Where the app last had it bought (the list records it on the tick):
      // the creamery's meat is the only meat Carrie eats.
      if (entry?.boughtAt?.shop === 'creamery') card.creamery = true;
      if (timer.shelfStable) card.pantry = true;
      // How long it has been in the house, for the food that goes off first:
      // the menu leads with dinners that use up fresh meat (Carrie, 2026-12-30:
      // be "particularly aggressive about using the meat before it goes bad").
      // It orders the menu; it never takes a card off it.
      const added = timer.createdAt ? new Date(timer.createdAt).getTime() : NaN;
      if (!timer.shelfStable && Number.isFinite(added)) card.days = Math.max(0, Math.min(60, Math.floor((now.getTime() - added) / DAY)));
      return card;
    })
    .slice(0, 400);

  const lastHad = {};
  const note = (mealId, day) => { if (mealId && day && day <= today && (!lastHad[mealId] || day > lastHad[mealId])) lastHad[mealId] = day; };
  for (const meal of list(meals)) note(meal.id, toDay(meal.lastCooked) || toDay(meal.lastDrawn));
  for (const entry of list(log)) note(entry.mealId, toDay(entry.date));

  const hat = list(meals).filter((meal) => meal?.name).map((meal) => {
    const out = {
      name: String(meal.name).slice(0, 80),
      ingredients: list(meal.ingredients).map((i) => {
        const entry = catalog[i.groceryItemId];
        return entry?.name ? { name: entry.name, quantity: i.quantity ?? '', units: entry.defaultUnits || '' } : null;
      }).filter(Boolean)
    };
    if (meal.how) out.how = String(meal.how).slice(0, 400);
    if (recipes[meal.id]?.minutes) out.minutes = recipes[meal.id].minutes;
    if (lastHad[meal.id]) out.lastHad = lastHad[meal.id];
    return out;
  }).slice(0, 80);

  const since = iso(new Date(now.getTime() - 21 * DAY));
  // How they changed it, in their words (Finished's "We changed it", or "We
  // made it differently" on a dinner left without Finished; 2026-12-29).
  const quoted = (text) => `"${String(text).replace(/\s+/g, ' ').trim().slice(0, 200)}"`;
  const howChanged = (entry) => {
    if (entry.changed?.said) return `, changed from the recipe: ${quoted(entry.changed.said)}`;
    if (entry.instead?.name && entry.said) return `, made instead of the menu's ${String(entry.instead.name).slice(0, 80)}: ${quoted(entry.said)}`;
    return '';
  };
  const line = (text) => String(text).slice(0, 300);
  const recent = list(log).filter((entry) => entry.name && toDay(entry.date) >= since)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .map((entry) => line(`${toDay(entry.date)}: ${entry.name}${entry.tookMinutes ? ` (took ${entry.tookMinutes} minutes)` : ''}${howChanged(entry)}`)).slice(0, 30);
  const keepers = list(tried).filter((t) => t.verdict === 'again' && t.name).map((t) => line(t.name)).slice(0, 30);
  const passed = {};
  for (const pass of list(passes)) if (pass.name && toDay(pass.date) >= since) passed[pass.name] = (passed[pass.name] || 0) + 1;
  // "Not this one" on the list's Something new (ShoppingList.vue).
  const refused = list(turnedDown).filter((t) => t && t.name).map((t) => line(`${t.name}: offered as something new; they said no`));
  const declined = [
    ...refused,
    ...list(tried).filter((t) => t.verdict === 'no' && t.name).map((t) => line(`${t.name}: tried it, not for them`)),
    ...Object.entries(passed).filter(([, times]) => times >= 2).map(([name, times]) => line(`${name}: passed on ${times} times lately`))
  ].slice(0, 40);
  // "How much was there?" on the finish screen (CookView.vue): too little or too
  // much, with what the dinner drew on, so the next menu sizes it better.
  const SAID = { little: 'too little', right: 'about right', much: 'too much' };
  const amounts = list(log).filter((entry) => entry.name && SAID[entry.amount] && toDay(entry.date) >= iso(new Date(now.getTime() - 60 * DAY)))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .map((entry) => {
      const drew = list(entry.used).map((u) => (u && u.title ? `${u.amount || ''} ${u.title}`.trim() : '')).filter(Boolean).join(', ');
      return line(`${toDay(entry.date)}: ${entry.name}: ${SAID[entry.amount]}${drew ? ` (drew on ${drew})` : ''}`);
    }).slice(0, 30);
  // "Did you like it?" and the notes left after a dinner (each person's, on
  // its log entry: store/cookingNow.js reviewOf; Matt, 2026-12-22).
  const LIKE = { yes: 'liked it', no: 'did not like it' };
  const reviews = list(log).filter((entry) => entry.name && entry.reviews && toDay(entry.date) >= iso(new Date(now.getTime() - 90 * DAY)))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .map((entry) => {
      const says = list(entry.reviews).filter((r) => !r.skipped && (LIKE[r.liked] || r.comment));
      if (!says.length) return '';
      const parts = says.map((r) => [LIKE[r.liked] ? `one ${LIKE[r.liked]}` : '', r.comment ? `"${String(r.comment).replace(/\s+/g, ' ').trim()}"` : ''].filter(Boolean).join(': '));
      return line(`${toDay(entry.date)}: ${entry.name}: ${parts.join('; ')}`);
    }).filter(Boolean).slice(0, 30);
  const notThere = list(missing).filter((m) => m.food && toDay(m.date) >= since)
    .map((m) => line(`${toDay(m.date)}: no ${m.food}${m.dinner ? ` (for ${m.dinner})` : ''}`)).slice(0, 30);

  // What he has taught the shopping list in conversation (listTalk.js), so
  // the menu's "buy" never asks for what they get elsewhere.
  const shopping = list(lessons).filter((l) => l && l.text).map((l) => String(l.text).slice(0, 300)).slice(0, 40);
  // Foods the house likes to keep in (what used to be "regulars", which put
  // themselves back on the list by their own rules; Matt, 2026-12-20: drop
  // them). The plan is told, and decides with everything else in view.
  const stocked = list(catalog).filter((entry) => entry?.name && entry.staple && !entry.notShopped).map((entry) => String(entry.name).slice(0, 80)).sort().slice(0, 60);
  // Something new chosen last time (the previous menu's tryNext): it comes back
  // as a dinner once its food is in the house, or is offered again.
  const refusedNames = new Set(list(turnedDown).map((t) => String(t?.name || '').toLowerCase()));
  const already = list(chosen).filter((t) => t && t.name && !refusedNames.has(String(t.name).toLowerCase())).slice(0, 4)
    .map((t) => line(`${t.name}${t.line ? `: ${t.line}` : ''}${(t.buy || []).length ? ` (needs ${(t.buy || []).map((b) => b.name).join(', ')})` : ''}`));
  // The creamery's real order, when the server has read it (store/creamery.js):
  // the real cutoff and delivery day, what is already in the next order (so
  // the plan doesn't ask for it again) and what is about to arrive.
  const deliveries = list(creameryOrder?.deliveries).filter((d) => d && d.date >= today);
  const openOne = deliveries.filter((d) => d.open && d.closes && d.closes >= today).sort((a, b) => a.date.localeCompare(b.date))[0];
  const coming = deliveries.filter((d) => !d.open && list(d.items).length).sort((a, b) => a.date.localeCompare(b.date))[0];
  const named = (d) => list(d?.items).map((item) => line(`${item.qty > 1 ? `${item.qty} x ` : ''}${item.name}${item.size ? ` (${item.size})` : ''}`)).slice(0, 40);
  const creamery = openOne ? { orderBy: openOne.closes, arrives: openOne.date, inOrder: named(openOne), ...(coming ? { arriving: { date: coming.date, items: named(coming) } } : {}) } : null;
  // Dinners someone asked for and said yes to (store/wishes.js wishLines makes the
  // lines; they are passed in because this file imports nothing).
  const askedFor = (Array.isArray(asked) ? asked : []).filter((text) => typeof text === 'string' && text).map((text) => text.slice(0, 2600)).slice(0, 8);
  return { pantry: { kind: 'menu', inventory, meals: hat, recent, keepers, declined, missing: notThere, ...(creamery ? { creameryOrder: creamery } : {}), ...(amounts.length ? { amounts } : {}), ...(reviews.length ? { reviews } : {}), ...(shopping.length ? { shopping } : {}), ...(stocked.length ? { stocked } : {}), ...(already.length ? { chosen: already } : {}), ...(askedFor.length ? { asked: askedFor } : {}), today } };
}

/** Can this dinner be made from the cards as they stand? Also what it lacks. A card within 15% of the amount counts: "about half a bag" is not a measurement. */
export function dinnerStatus (dinner, counts = {}) {
  const lacking = list(dinner?.uses).filter((use) => (counts[use.cardId] || 0) + 1e-6 < use.packages * 0.85);
  return { canMake: lacking.length === 0 && list(dinner?.uses).length > 0, lacking: lacking.map((use) => use.cardId) };
}

/**
 * The menu against the house as it is now:
 *   dinners:  every menu dinner with `canMake`
 *   together: how many can be made one after another, each using up its
 *             share (the count the home screen shows: "dinners in the house")
 */
export function menuNow (menu, timers = {}, now = new Date()) {
  const counts = cardCounts(timers, now);
  const dinners = list(menu?.dinners).map((dinner) => ({ ...dinner, ...dinnerStatus(dinner, counts) }));
  const left = { ...counts };
  let together = 0;
  const inOrder = [];
  for (const dinner of dinners) {
    if (!dinnerStatus(dinner, left).canMake) continue;
    for (const use of dinner.uses) left[use.cardId] = Math.max(0, (left[use.cardId] || 0) - use.packages);
    together += 1;
    inOrder.push(dinner.name);
  }
  return { dinners, together, inOrder };
}

/**
 * What cooking a dinner takes out of the fridge: a patch for
 * `fridge/<key>/timers` ({ '<id>/quantity': n } or { '<id>': null } when a
 * card is used up), and the same in words. Never below zero; a card already
 * gone is skipped.
 */
export function cookedPatch (dinner, timers = {}, now = new Date()) {
  const counts = cardCounts(timers, now);
  const patch = {};
  const used = [];
  for (const use of list(dinner?.uses)) {
    const have = counts[use.cardId];
    if (have === undefined) continue;
    const left = Math.round((have - use.packages) * 100) / 100;
    const title = timers[use.cardId].title;
    if (left <= 0.05) { patch[use.cardId] = null; used.push({ title, amount: use.amount, left: 0 }); } else { patch[`${use.cardId}/quantity`] = left; used.push({ title, amount: use.amount, left }); }
  }
  return { patch, used };
}

/** Is the menu behind the house? (No menu, or the house changed after it was made for.) */
export function menuIsStale (menu, wanted) {
  if (!menu || !Array.isArray(menu.dinners)) return true;
  return Number(wanted) > Number(menu.madeFor || 0);
}

/**
 * Has the house stopped changing? A receipt flags the menu once per item, so
 * asking on the first flag would write a menu from half a shop and then
 * another one. The flag has to be this old before anyone asks.
 */
export const SETTLE_MS = 90 * 1000;
export const hasSettled = (wanted, now = Date.now()) => now - Number(wanted || 0) >= SETTLE_MS;

/** Is somebody already asking? A marker older than `staleMs` is a request that died. */
export function jobIsLive (job, now = Date.now(), staleMs = 6 * 60 * 1000) {
  return Boolean(job?.startedAt) && now - Number(job.startedAt) < staleMs;
}

/** The answer from the service, as it is stored. */
export function storedMenu (result, { wanted, now = Date.now() } = {}) {
  const menu = result?.menu || {};
  return { madeAt: now, madeFor: Number(wanted) || now, note: menu.note || '', dinners: menu.dinners || [], buy: menu.buy || [], tryNext: menu.tryNext || [], ...(menu.creamery ? { creamery: menu.creamery } : {}) };
}

const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const leftOff = (entry, now = new Date()) => Boolean(entry?.notShopped) || Boolean(entry?.skippedUntil && String(entry.skippedUntil).slice(0, 10) >= localDay(now));
const sameFood = (a, b) => String(a || '').trim().toLowerCase().replace(/e?s$/, '') === String(b || '').trim().toLowerCase().replace(/e?s$/, '');

/**
 * The menu's "to buy" as shopping-list writes (Matt: "tell me what to buy
 * when I go shopping"). The list IS that now, plus whatever he adds himself:
 *   - rows an EARLIER menu put there and he has not bought go (the house
 *     changed; so did what is worth buying)
 *   - each food on this menu's list gets a row, unless one is already
 *     waiting for it (his own, or this menu's)
 *   - a food the catalog does not know is added to it
 * Returns { writes: { path: value|null }, added, removed }, paths relative
 * to the hat. `newId()` makes ids. Rows are `source: 'manual'` (every reader
 * of the list already knows that kind) marked with `menuStamp` and `fromMenu`.
 */
// Where the menu said to buy it (2026-12-17): a creamery row carries the
// creamery's item and the order it belongs to, so the list can box it apart
// from the Harris Teeter walk, and the tick can record where it came from.
const whereFrom = (item, menu) => (item?.shop === 'creamery'
  ? { shop: 'creamery', ...(item.creameryId ? { creameryId: String(item.creameryId) } : {}), ...(menu?.creamery?.orderBy ? { orderBy: menu.creamery.orderBy, arrives: menu.creamery.arrives } : {}) }
  : {});

/**
 * Planning the shop is asked for, never automatic (Matt, 2026-12-17: "Maybe
 * the meal generator should only happen manually. So, I'll see that the
 * runway is getting short and I'll load the list and tell it to generate").
 * The menu still rewrites itself after every read-out and receipt, so
 * Tonight stays true; its buy list reaches the shopping list only when
 * <hat>/shopPlan.wanted was set ("Plan the shop") before the menu was made.
 * Used by the app and by the notifications Lambda, which applies it with
 * nobody's phone open.
 */
export const shopPlanDue = (plan, menu) => Boolean(plan?.wanted && menu?.madeAt && Number(menu.madeAt) >= Number(plan.wanted) && plan.appliedFor !== menu.madeAt);

/** The writes (paths under the hat) that put a planned menu's buy list on the list and close the plan. */
export function shopPlanWrites (menu, { catalog = {}, shoppingList = {}, newId, now = Date.now(), by = 'plan' }) {
  const { writes, added, removed } = buyListWrites(menu, { catalog, shoppingList, newId });
  // The change log (store/changeLog.js has the shape; repeated here because
  // this file imports nothing): one entry per row the plan put on or took off.
  const at = new Date(now).toISOString();
  const names = Object.fromEntries(list(catalog).filter((entry) => entry?.id).map((entry) => [entry.id, entry.name]));
  for (const [path, value] of Object.entries(writes)) if (path.startsWith('grocery-catalog/') && value?.id) names[value.id] = value.name;
  const plan = `the plan from the menu of ${new Date(Number(menu?.madeAt) || now).toISOString()}`;
  let n = 0;
  for (const [path, value] of Object.entries({ ...writes })) {
    const [node, id, field] = path.split('/');
    if (node !== 'shopping-list' || field) continue;
    const row = value || shoppingList?.[id];
    if (!row) continue;
    writes[`changes/${(now + n).toString(36)}-p${String(n).padStart(3, '0')}`] = {
      at,
      area: 'list',
      by,
      row: id,
      food: String(names[row.groceryId] || row.groceryId || 'a food').slice(0, 80),
      what: value ? 'added' : 'removed',
      why: value ? String(row.fromMenu || plan).slice(0, 300) : `not on ${plan}`,
      detail: value ? `${plan}${row.shop === 'creamery' ? '; creamery' : ''}${row.tryFor ? `; to try ${row.tryFor}` : ''}` : (row.fromMenu ? `it was on for: ${String(row.fromMenu).slice(0, 160)}` : '')
    };
    n += 1;
  }
  return { writes: { ...writes, 'shopPlan/wanted': null, 'shopPlan/appliedFor': menu.madeAt, 'shopPlan/appliedAt': now }, added, removed };
}

/** A Something new row still waiting for a yes or no (its own box on the list). */
export const inNewBox = (row) => Boolean(row?.tryFor) && !row.tryConfirmed;

export function buyListWrites (menu, { catalog = {}, shoppingList = {}, newId }) {
  const stamp = Number(menu?.madeAt) || 0;
  const writes = {};
  let added = 0;
  let removed = 0;
  const rows = Object.entries(shoppingList || {}).filter(([, row]) => row);
  for (const [key, row] of rows) {
    // A dinner to try he said yes to stays bought-for until he buys it.
    if (row.menuStamp && row.menuStamp !== stamp && !row.purchased && !row.tryConfirmed) { writes[`shopping-list/${key}`] = null; removed += 1; }
  }
  const confirmed = new Set(rows.filter(([, row]) => row.tryConfirmed && row.tryFor).map(([, row]) => row.tryFor));
  const waiting = new Set(rows.filter(([key, row]) => !row.purchased && writes[`shopping-list/${key}`] !== null).map(([, row]) => row.groceryId));
  const foods = list(catalog).filter((entry) => entry?.id && entry?.name);
  for (const item of list(menu?.buy)) {
    let entry = foods.find((food) => sameFood(food.name, item.name));
    if (!entry) {
      entry = { id: newId(), name: String(item.name).slice(0, 80), defaultUnits: '', defaultAisle: 0 };
      writes[`grocery-catalog/${entry.id}`] = entry;
      foods.push(entry);
    }
    if (waiting.has(entry.id)) continue;
    // Taught in conversation: bought elsewhere, or left off this week
    // (listTalk.js shopsFor; repeated here because this file imports nothing).
    if (leftOff(entry)) continue;
    waiting.add(entry.id);
    const id = newId();
    writes[`shopping-list/${id}`] = {
      id,
      groceryId: entry.id,
      quantity: 1,
      units: entry.defaultUnits || '',
      aisle: entry.defaultAisle || 0,
      location: entry.defaultLocation || null,
      source: 'manual',
      purchased: false,
      menuStamp: stamp,
      fromMenu: [item.amount, item.why].filter(Boolean).join(': ').slice(0, 200),
      ...whereFrom(item, menu)
    };
    added += 1;
  }
  // Something new (2026-12-17, Matt: "Claude [could] help us expand our meal
  // borders ... it could have a list of things ... we think you might enjoy
  // these"): what each new dinner needs, marked with the dinner it is for, so
  // the list can show them together under its name with a "Not this one".
  for (const dinner of list(menu?.tryNext)) {
    for (const item of list(dinner?.buy)) {
      let entry = foods.find((food) => sameFood(food.name, item.name));
      if (!entry) {
        entry = { id: newId(), name: String(item.name).slice(0, 80), defaultUnits: '', defaultAisle: 0 };
        writes[`grocery-catalog/${entry.id}`] = entry;
        foods.push(entry);
      }
      if (waiting.has(entry.id) || leftOff(entry)) continue;
      waiting.add(entry.id);
      const id = newId();
      writes[`shopping-list/${id}`] = {
        id,
        groceryId: entry.id,
        quantity: 1,
        units: entry.defaultUnits || '',
        aisle: entry.defaultAisle || 0,
        location: entry.defaultLocation || null,
        source: 'manual',
        purchased: false,
        menuStamp: stamp,
        tryFor: String(dinner.name).slice(0, 80),
        // Offered again after he said yes: it goes straight to the aisles.
        ...(confirmed.has(String(dinner.name).slice(0, 80)) ? { tryConfirmed: true } : {}),
        ...whereFrom(item, menu),
        ...(dinner.line ? { tryLine: String(dinner.line).slice(0, 240) } : {}),
        fromMenu: [item.amount, `for ${dinner.name}`].filter(Boolean).join(': ').slice(0, 200)
      };
      added += 1;
    }
  }
  return { writes, added, removed };
}

/**
 * What the Magic Mirror shows (mirrorFeed/<hat>/<secret>, published by the
 * meal-hat-push Lambda on its 15-minute sweep): how many dinners the house
 * holds and a few that can be made tonight, quick ones first. No schedule:
 * there is none any more. The old `upcoming` list is sent empty so a mirror
 * on old code shows nothing rather than a stale week.
 */
export function mirrorMenuFeed (menu, timers = {}, now = new Date()) {
  const view = menuNow(menu, timers, now);
  const makeable = view.dinners.filter((dinner) => dinner.canMake);
  const quickFirst = [...makeable.filter((d) => d.minutes <= 35), ...makeable.filter((d) => d.minutes > 35)];
  return {
    upcoming: [],
    tonight: {
      count: view.together,
      dinners: quickFirst.slice(0, 4).map((dinner) => ({ id: dinner.id, name: dinner.name, minutes: dinner.minutes }))
    }
  };
}

/** Is the published feed already this one? (updatedAt aside) */
export const sameMirrorFeed = (a, b) => JSON.stringify(a?.tonight || null) === JSON.stringify(b?.tonight || null) && (a?.upcoming || []).length === (b?.upcoming || []).length;
