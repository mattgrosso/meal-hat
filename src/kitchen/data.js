// The kitchen's reads and writes, all under the hat the session names.
// Menu only (2026-12-16): the menu Claude writes from the house is the one
// source of tonight's dinners; the course's fixed recipes, Today's idea and
// the old picker stayed behind in ~/code/enjoy-cooking.
import { dbGet, dbPatch, dbPost } from './db.js';
import { loadMenu, useUp } from './menu.js';

/** Today as this device's calendar day, "2026-12-16". */
export function todayString (now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * Everything tonight needs, in parallel. A part that fails comes back empty:
 * the wall still works from what it has. `meals` and `catalog` are only for
 * asking for a new menu.
 */
export async function loadTonight (hat) {
  const soft = (promise) => promise.catch(() => null);
  const [meals, recipes, log, catalog, fridgeKey] = await Promise.all([
    dbGet(`${hat}/meals`),
    soft(dbGet(`${hat}/cooking/dinners`)),
    soft(dbGet(`${hat}/cooking/kitchen/log`, 'orderBy="$key"&limitToLast=60')),
    soft(dbGet(`${hat}/grocery-catalog`)),
    soft(dbGet(`${hat}/fridgeKey`))
  ]);
  const key = typeof fridgeKey === 'string' && fridgeKey.length >= 32 ? fridgeKey : null;
  const timers = key ? await soft(dbGet(`fridge/${key}/timers`)) : null;
  const { menu, wanted, job } = await loadMenu(key);
  return {
    meals: meals || {},
    recipes: recipes || {},
    log: log || {},
    catalog: catalog || {},
    timers: timers || {},
    fridgeKey: key,
    menu,
    menuWanted: wanted,
    menuJob: job
  };
}

/**
 * A dinner that was not on the menu ("we made homemade pizza tonight"): the
 * food it used comes out of the house and it goes in the kitchen's log, so
 * tonight shows as cooked and the next menu knows what was eaten.
 */
export async function logMadeElse (hat, { name, uses, said = '', fridgeKey = null, timers = {} }) {
  const at = Date.now();
  const dinner = { mealId: `else-${at}`, name: String(name).slice(0, 80), uses };
  const used = await useUp(fridgeKey, dinner, timers).catch(() => []);
  await dbPost(`${hat}/cooking/kitchen/log`, { mealId: dinner.mealId, offMenu: true, kind: 'own', name: dinner.name, date: todayString(new Date(at)), finishedAt: at, said: String(said).slice(0, 300), used });
  return used;
}

/** She said "not tonight". Kept so the next menu hears about it. */
export const logPass = (hat, { mealId, name, minutes }) =>
  dbPost(`${hat}/cooking/kitchen/passes`, { mealId, name, minutes: minutes || null, date: todayString(), at: Date.now() }).catch(() => null);

/**
 * Dinner was cooked (Matt: "'Finished' should take out the food it used"):
 * its food comes out of the fridge, it goes in the kitchen's log (how long it
 * REALLY took), a new one or a twist she would make again is remembered, and
 * tonight is written on the hat's record of what was eaten.
 */
export async function logCooked (hat, { dinner, startedAt, finishedAt = Date.now(), timeChoice = null, verdict = null, amount = null, fridgeKey = null, timers = {} }) {
  const today = todayString(new Date(finishedAt));
  const tookMinutes = Math.max(1, Math.round((finishedAt - startedAt) / 60000));
  const used = await useUp(fridgeKey, dinner, timers).catch(() => []);
  if (verdict) await dbPatch(`${hat}/cooking/kitchen/tried/${dinner.mealId}`, { name: dinner.name, minutes: dinner.minutes, verdict, date: today, tookMinutes, kind: dinner.kind, basedOn: dinner.basedOn || null }).catch(() => null);
  await dbPost(`${hat}/cooking/kitchen/log`, { mealId: dinner.mealId, menu: true, kind: dinner.kind, basedOn: dinner.basedOn || null, verdict, name: dinner.name, date: today, startedAt, finishedAt, tookMinutes, saidMinutes: dinner.minutes, timeChoice, used, ...(amount ? { amount } : {}) });
  const row = (globalThis.crypto?.randomUUID?.() || `${finishedAt}-${Math.random().toString(16).slice(2)}`);
  await dbPatch(hat, { [`drawnMeals/${row}`]: { id: row, name: dinner.name.slice(0, 60), assignedDate: today, manual: true, cookedOn: today } }).catch(() => null);
}
