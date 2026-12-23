// The kitchen's side of THE MENU: every dinner the house can make right now,
// written by Claude after each fridge check and receipt (Meal Hat's
// aws-lambda/menu.js has the why, in Matt's words: "None of our recipes
// should be seen as locked ... derive meals based on what we have").
//
// The sums (what can be made, what cooking uses up, when the menu is stale)
// are Meal Hat's own file, imported from that repo, so the wall and the phone
// cannot disagree. This file is the reading, the asking and the writing.
import { cookedPatch, dinnerStatus, cardCounts, hasSettled, jobIsLive, menuIsStale, menuRequest, storedMenu } from '@/store/menu.js';
import { authToken, dbGet, dbPatch, dbPost, dbPut } from './db.js';
import { requestPantry } from '@/utils/fridge/pantry';
import { wishLines } from '@/store/wishes.js';

// How long she has: 15, 30, or 45 and more (60 stands for "any length").
export const TIME_CHOICES = [
  { minutes: 15, label: '15', unit: 'minutes' },
  { minutes: 30, label: '30', unit: 'minutes' },
  { minutes: 60, label: '45+', unit: 'or more' }
];
const SLACK = 5; // a 20-minute dinner is fine on a "15" night; a 25 is not
export const fits = (dinner, minutes) => !minutes || minutes >= 60 || dinner.minutes <= minutes + SLACK;

const SCAN_URL = 'https://ifnzds1okb.execute-api.us-east-1.amazonaws.com/scan';
const POLL_EVERY_MS = 5000;
const MAX_POLLS = 150; // twelve minutes; a menu takes about three
const LONG = 35;

const list = (node) => (Array.isArray(node) ? node : Object.values(node || {})).filter(Boolean);

/** Tonight's dinners from the menu: makeable now, fitting the time, best first. */
export function menuOffers (menu, timers, { minutes, declined = [], cookedNames = [], now = new Date() } = {}) {
  const counts = cardCounts(timers, now);
  const cooked = new Set(cookedNames.map((name) => String(name).toLowerCase()));
  let offers = list(menu?.dinners)
    .filter((dinner) => dinnerStatus(dinner, counts).canMake && fits(dinner, minutes) && !cooked.has(dinner.name.toLowerCase()))
    .map((dinner) => ({
      mealId: menuMealId(menu, dinner),
      menuId: dinner.id,
      name: dinner.name,
      minutes: dinner.minutes,
      kind: dinner.kind,
      why: dinner.line || '',
      note: dinner.forCarrie || ''
    }));
  // A night with real time on it: the long dinners first, since it is the only night they can be made.
  if (minutes >= 60) offers = [...offers.filter((o) => o.minutes >= LONG), ...offers.filter((o) => o.minutes < LONG)];
  const passed = (offer) => declined.indexOf(offer.mealId);
  return [...offers.filter((o) => passed(o) < 0), ...offers.filter((o) => passed(o) >= 0).sort((a, b) => passed(a) - passed(b))];
}

/** A stable name for "this dinner of this menu", so a reload mid-cook finds it again. */
export const menuMealId = (menu, dinner) => `menu-${menu?.madeAt || 0}-${dinner.id}`;

/** A menu dinner in the cook screen's shape. Null when this menu no longer has it. */
export function menuDinner (menu, timers, mealId) {
  const dinner = list(menu?.dinners).find((d) => menuMealId(menu, d) === mealId);
  if (!dinner) return null;
  return {
    menu: true,
    mealId,
    name: dinner.name,
    kind: dinner.kind,
    basedOn: dinner.basedOn || '',
    minutes: dinner.minutes,
    note: [dinner.line, dinner.forCarrie].filter(Boolean).join(' '),
    gather: [
      ...list(dinner.uses).map((use) => ({ item: timers?.[use.cardId]?.title || 'Something from the house', amount: use.amount, from: 'house', cardId: use.cardId })),
      ...list(dinner.basics).map((basic) => ({ item: basic.charAt(0).toUpperCase() + basic.slice(1), from: 'pantry' }))
    ],
    steps: dinner.steps,
    finish: dinner.finish || 'Serve it up.',
    uses: dinner.uses
  };
}

/** The menu and whether the house has changed since it was written. */
export async function loadMenu (fridgeKey) {
  if (!fridgeKey) return { menu: null, wanted: 0, job: null };
  const [menu, wanted, job] = await Promise.all([
    dbGet(`fridge/${fridgeKey}/menu`).catch(() => null),
    dbGet(`fridge/${fridgeKey}/menuWanted`).catch(() => null),
    dbGet(`fridge/${fridgeKey}/menuJob`).catch(() => null)
  ]);
  return { menu: menu && Array.isArray(menu.dinners) ? menu : null, wanted: Number(wanted) || 0, job };
}

const device = `wall-${Math.random().toString(16).slice(2, 8)}`;

/**
 * If the house has changed since the menu was written and nobody is already
 * asking, ask. Resolves to the new menu, or null when there was nothing to
 * do or it could not be had (the old menu stays: a stale menu still only
 * offers what the cards can make).
 */
export async function ensureMenu ({ hat, fridgeKey, menu, wanted, job, data }) {
  // `hasSettled`: a receipt flags the menu once per item; wait until the house has stopped changing.
  if (!hat || !fridgeKey || !wanted || !menuIsStale(menu, wanted) || !hasSettled(wanted) || jobIsLive(job)) return null;
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${fridgeKey}`, 'X-Firebase-Token': (await authToken()) || '' };
  await dbPut(`fridge/${fridgeKey}/menuJob`, { startedAt: Date.now(), by: device });
  try {
    const kitchen = await dbGet(`${hat}/cooking/kitchen`).catch(() => null);
    const lessons = await dbGet(`${hat}/list-lessons`).catch(() => null);
    const creameryOrder = await dbGet(`fridge/${fridgeKey}/creameryOrder`).catch(() => null);
    const wishes = await dbGet(`fridge/${fridgeKey}/wishes`).catch(() => null);
    const request = menuRequest({ timers: data.timers, catalog: data.catalog, meals: data.meals, recipes: data.recipes || {}, log: kitchen?.log, tried: kitchen?.tried, passes: kitchen?.passes, missing: kitchen?.missing, lessons: lessons || {}, chosen: menu?.tryNext, turnedDown: kitchen?.turnedDown, creameryOrder, asked: wishLines(wishes) });
    // The server stores the finished menu itself (perishable-vision.js storeMenu).
    const started = await fetch(SCAN_URL, { method: 'POST', headers, body: JSON.stringify({ pantry: { ...request.pantry, store: { wanted, force: false } } }) });
    const { jobId, error } = await started.json().catch(() => ({}));
    if (!started.ok || !jobId) throw new Error(error || `the menu service answered ${started.status}`);
    for (let poll = 0; poll < MAX_POLLS; poll += 1) {
      await new Promise((resolve) => setTimeout(resolve, POLL_EVERY_MS));
      // A fresh token each time: a menu takes minutes and tokens last an hour, but a wall sits here for weeks.
      const response = await fetch(`${SCAN_URL}?job=${encodeURIComponent(jobId)}`, { headers: { ...headers, 'X-Firebase-Token': (await authToken()) || '' } }).catch(() => null);
      const body = response ? await response.json().catch(() => ({})) : {};
      if (body.status === 'failed') throw new Error(body.error || 'the menu could not be written');
      if (body.status !== 'done') continue;
      const result = body.menu ? body : body.result;
      if (!result?.menu) throw new Error('the menu came back empty');
      // Stored by the server: read that copy, never write a second one.
      if (result.stored) return (await dbGet(`fridge/${fridgeKey}/menu`)) || null;
      const stored = storedMenu(result, { wanted });
      await dbPut(`fridge/${fridgeKey}/menu`, stored);
      return stored;
    }
    throw new Error('the menu took too long');
  } catch (error) {
    console.error('Could not write the menu:', error);
    return null;
  } finally {
    await dbPut(`fridge/${fridgeKey}/menuJob`, null).catch(() => null);
  }
}

/**
 * "We made something else tonight" (aws-lambda/pantry.js readCooked): what
 * was said and the cards in the house go up; back comes the dinner's name and
 * what it most likely used, each use naming a card, with the card's title
 * filled in here for the screen. Resolves to { understood, name, uses, reply }.
 */
export async function askCooked ({ fridgeKey, said, timers, catalog, ask = requestPantry }) {
  const inventory = menuRequest({ timers, catalog }).pantry.inventory;
  if (!inventory.length) return { understood: false, name: '', uses: [], reply: 'The app has nothing on record in the house yet.' };
  const answer = await ask({ kind: 'cooked', inventory, said: String(said).slice(0, 600) }, { householdKey: fridgeKey, idToken: (await authToken()) || '' });
  const result = answer?.result || answer || {};
  const uses = list(result.uses).filter((use) => timers?.[use.cardId]).map((use) => ({ ...use, title: timers[use.cardId].title }));
  return { understood: Boolean(result.understood), name: String(result.name || ''), uses, reply: String(result.reply || '') };
}

/** Say the house has changed, so the next look rewrites the menu. */
export const wantMenu = (fridgeKey) => dbPut(`fridge/${fridgeKey}/menuWanted`, Date.now()).catch(() => null);

/** Dinner was cooked: its food comes out of the fridge. Returns what was used, in words. */
export async function useUp (fridgeKey, dinner, timers) {
  const { patch, used } = cookedPatch(dinner, timers);
  if (fridgeKey && Object.keys(patch).length) await dbPatch(`fridge/${fridgeKey}/timers`, patch);
  // The house's own log (fridge/<key>/history), so a card that went has a reason on record.
  if (fridgeKey) {
    const at = new Date().toISOString();
    for (const use of used) await dbPost(`fridge/${fridgeKey}/history`, { at, title: use.title, action: use.left ? 'recounted' : 'used up', source: 'dinner', detail: `${dinner?.name || 'a dinner'} used ${use.amount || 'some'}${use.left ? `; ${use.left} left` : ''}` }).catch(() => null);
  }
  return used;
}

/**
 * The cook found a food was not there. Its card goes, the miss is kept (the
 * next menu is told), and a new menu is asked for.
 */
export async function reportMissing ({ hat, fridgeKey, dinner, cardIds, timers }) {
  const today = new Date();
  const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const patch = {};
  for (const cardId of cardIds) {
    const title = timers?.[cardId]?.title;
    if (!title) continue;
    patch[cardId] = null;
    await dbPost(`fridge/${fridgeKey}/history`, { at: today.toISOString(), title, action: 'removed', source: 'kitchen', detail: `not there when cooking ${dinner.name}` }).catch(() => null);
    await dbPost(`${hat}/cooking/kitchen/missing`, { food: title, dinner: dinner.name, date, at: Date.now() }).catch(() => null);
  }
  if (Object.keys(patch).length) await dbPatch(`fridge/${fridgeKey}/timers`, patch);
  await wantMenu(fridgeKey);
}
