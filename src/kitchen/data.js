// The kitchen's reads and writes, all under the hat the session names.
// Menu only (2026-12-16): the menu Claude writes from the house is the one
// source of tonight's dinners; the course's fixed recipes, Today's idea and
// the old picker stayed behind in ~/code/enjoy-cooking.
import { dbGet, dbPatch, dbPost, dbPut } from './db.js';
import { loadMenu, menuDinner, useUp } from './menu.js';
import { keeperMeal } from '../store/keeperMeal.js';
import { NOW_PATH, dinnerOf, nightOf, nowRecord, reviewOf } from '../store/cookingNow.js';
import { auth } from '@/firebase';

/** Who is having their say: the signed-in person (the wall has its own account). */
export const reviewerId = () => auth.currentUser?.uid || 'kitchen';

/**
 * One person's say on a dinner (store/cookingNow.js reviewOf): liked or not
 * and a note, kept on its log entry so the next menu hears it. For a new
 * dinner "Yes, again" / "Not for us" is the like.
 */
export function reviewFrom ({ liked = null, comment = '', verdict = null } = {}, at = Date.now()) {
  return reviewOf({ liked: liked || (verdict === 'again' ? 'yes' : verdict === 'no' ? 'no' : null), comment }, at);
}

/** "How was it?" after a dinner was logged; `skipped` hides the question for this person. */
export function saveReview (hat, logId, { liked = null, comment = '', skipped = false } = {}) {
  const review = skipped ? { skipped: true, at: Date.now() } : reviewOf({ liked, comment });
  if (!review) return Promise.resolve(null);
  return dbPut(`${hat}/cooking/kitchen/log/${logId}/reviews/${reviewerId()}`, review);
}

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
// The grocery catalog is the kitchen's one big read (about 90 KB) and it
// changes a few times a week. The wall asked for it every minute while the
// list was up and every three while dinner was: 130 MB a day out of the
// database from one tablet (2026-12-23). So a copy is kept for ten minutes;
// `maxAgeMs: 0` asks again now (the list names a food the copy doesn't have).
const CATALOG_KEEP_MS = 10 * 60 * 1000;
let keptCatalog = { hat: '', at: 0, catalog: null };
export async function readCatalog (hat, { maxAgeMs = CATALOG_KEEP_MS, now = Date.now(), get = dbGet } = {}) {
  if (keptCatalog.hat === hat && keptCatalog.catalog && now - keptCatalog.at < maxAgeMs) return keptCatalog.catalog;
  const catalog = await get(`${hat}/grocery-catalog`);
  if (catalog) keptCatalog = { hat, at: now, catalog };
  return catalog;
}

export async function loadTonight (hat) {
  const soft = (promise) => promise.catch(() => null);
  const [meals, recipes, log, catalog, fridgeKey, cookingNow] = await Promise.all([
    dbGet(`${hat}/meals`),
    soft(dbGet(`${hat}/cooking/dinners`)),
    soft(dbGet(`${hat}/cooking/kitchen/log`, 'orderBy="$key"&limitToLast=60')),
    soft(readCatalog(hat)),
    soft(dbGet(`${hat}/fridgeKey`)),
    soft(dbGet(`${hat}/${NOW_PATH}`))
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
    menuJob: job,
    cookingNow: cookingNow || null
  };
}

/**
 * A dinner that was not on the menu ("we made homemade pizza tonight"): the
 * food it used comes out of the house and it goes in the kitchen's log, so
 * tonight shows as cooked and the next menu knows what was eaten.
 */
export async function logMadeElse (hat, { name, uses, said = '', fridgeKey = null, timers = {}, date = null, finishedAt = null, instead = null, liked = null, comment = '' }) {
  const at = Date.now();
  const dinner = { mealId: `else-${at}`, name: String(name).slice(0, 80), uses };
  const used = await useUp(fridgeKey, dinner, timers).catch(() => []);
  const review = reviewFrom({ liked, comment });
  // `date` is "last night"; otherwise today. `instead`: the menu dinner it was
  // started as ("We made it differently").
  await dbPost(`${hat}/cooking/kitchen/log`, {
    mealId: dinner.mealId,
    offMenu: true,
    kind: 'own',
    name: dinner.name,
    date: date || todayString(new Date(at)),
    finishedAt: Number(finishedAt) || at,
    said: String(said).slice(0, 300),
    used,
    ...(instead ? { instead: { mealId: String(instead.mealId || ''), name: String(instead.name || '').slice(0, 120) }, startedAt: Number(instead.startedAt) || null } : {}),
    ...(review ? { reviews: { [reviewerId()]: review } } : {})
  });
  return used;
}

/**
 * "We made it differently": a dinner started on the kitchen screens and left
 * without Finished, told as it really went (store/cookingNow.js). What the
 * reader worked out comes out of the house, the night is the night it was
 * cooked, and the cook is closed. `said` is their own words.
 */
export async function logMadeDifferently (hat, record, { name, uses, said = '', liked = null, comment = '', fridgeKey = null, timers = {} }) {
  const finishedAt = Math.max(Number(record.at) || 0, Number(record.startedAt) + 60000);
  const used = await logMadeElse(hat, { name, uses, said, fridgeKey, timers, date: nightOf(record, todayString), finishedAt, instead: record, liked, comment });
  await clearCookingNow(hat);
  return used;
}

/** She said "not tonight". Kept so the next menu hears about it. */
export const logPass = (hat, { mealId, name, minutes }) =>
  dbPost(`${hat}/cooking/kitchen/passes`, { mealId, name, minutes: minutes || null, date: todayString(), at: Date.now() }).catch(() => null);

/**
 * Dinner was cooked (Matt: "'Finished' should take out the food it used"):
 * its food comes out of the fridge, it goes in the kitchen's log (how long it
 * REALLY took), and a new one or a twist she would make again is remembered.
 */
// `changed`: "Did you make it as written?" answered "We changed it" (Finished,
// 2026-12-29): { said, name, uses }, their words and what the reader worked
// out the dinner really used. Only that comes out of the house, and the log
// keeps their words so the next menu hears how they make it.
export async function logCooked (hat, { dinner, startedAt, finishedAt = Date.now(), timeChoice = null, verdict = null, amount = null, liked = null, comment = '', fridgeKey = null, timers = {}, later = false, changed = null }) {
  const today = todayString(new Date(finishedAt));
  const tookMinutes = Math.max(1, Math.round((finishedAt - startedAt) / 60000));
  const asMade = changed && Array.isArray(changed.uses) ? { ...dinner, uses: changed.uses } : dinner;
  const used = await useUp(fridgeKey, asMade, timers).catch(() => []);
  const change = changed && String(changed.said || '').trim() ? { said: String(changed.said).trim().slice(0, 300), ...(changed.name ? { name: String(changed.name).slice(0, 120) } : {}) } : null;
  if (verdict) await dbPatch(`${hat}/cooking/kitchen/tried/${dinner.mealId}`, { name: dinner.name, minutes: dinner.minutes, verdict, date: today, tookMinutes, kind: dinner.kind, basedOn: dinner.basedOn || null }).catch(() => null);
  if (verdict === 'again') await saveKeeper(hat, { dinner, fridgeKey, timers, now: finishedAt }).catch(() => null);
  const review = reviewFrom({ liked, comment, verdict });
  await dbPost(`${hat}/cooking/kitchen/log`, { mealId: dinner.mealId, menu: true, kind: dinner.kind, basedOn: dinner.basedOn || null, verdict, name: dinner.name, date: today, startedAt, finishedAt, tookMinutes, saidMinutes: dinner.minutes, timeChoice, used, ...(amount ? { amount } : {}), ...(review ? { reviews: { [reviewerId()]: review } } : {}), ...(later ? { saidLater: Date.now() } : {}), ...(change ? { changed: change } : {}) });
  await clearCookingNow(hat);
}

/**
 * A new dinner said "Yes, again" joins "Our dinners" (store/keeperMeal.js),
 * with its steps as how it's made. A dinner said eaten later carries no
 * steps, so they come from the menu it was on, while that menu is current.
 */
async function saveKeeper (hat, { dinner, fridgeKey, timers, now }) {
  let full = dinner;
  if (!(Array.isArray(dinner.steps) && dinner.steps.length) && fridgeKey) {
    const menu = await dbGet(`fridge/${fridgeKey}/menu`).catch(() => null);
    const fromMenu = menu ? menuDinner(menu, timers, dinner.mealId) : null;
    if (fromMenu) full = { ...fromMenu, ...dinner, steps: fromMenu.steps, finish: fromMenu.finish, uses: dinner.uses?.length ? dinner.uses : fromMenu.uses };
  }
  const [catalog, meals] = await Promise.all([dbGet(`${hat}/grocery-catalog`), dbGet(`${hat}/meals`)]);
  const meal = keeperMeal({ dinner: full, verdict: 'again', timers, catalog: catalog || {}, meals: meals || {}, now });
  if (meal) await dbPut(`${hat}/meals/${meal.id}`, meal);
  return meal;
}

// --- the dinner in progress, for the household (store/cookingNow.js) ---------
/** Where the cook screen has got to. Best effort: cooking goes on without it. */
export const saveCookingNow = (hat, parts) => dbPut(`${hat}/${NOW_PATH}`, nowRecord(parts)).catch(() => null);
export const clearCookingNow = (hat) => dbPut(`${hat}/${NOW_PATH}`, null).catch(() => null);

/**
 * "We ate it" for a dinner whose cook never tapped Finished: exactly what
 * Finished does (food out of the house, the kitchen's log, the verdict),
 * dated when the last step was taken.
 */
export function logAteLater (hat, record, { verdict = null, amount = null, liked = null, comment = '', fridgeKey = null, timers = {} } = {}) {
  return logCooked(hat, { dinner: dinnerOf(record), startedAt: record.startedAt, finishedAt: Math.max(Number(record.at) || 0, Number(record.startedAt) + 60000), timeChoice: record.timeChoice || null, verdict, amount, liked, comment, fridgeKey, timers, later: true });
}
