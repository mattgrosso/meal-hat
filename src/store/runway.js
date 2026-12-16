// The runway: how long the house can go before the next shop.
//
// Matt, 2026-12-16: "a quick way for me to see how long of a runway we have
// before I need to go shopping."
//
// Two clocks, and the shop is due when the first one runs out:
//
//   DINNERS. How many of the hat's meals can be made, one after another, from
//   what the fridge tally says is in the house. Each package is spent once:
//   two meals that both want the one bag of mozzarella are one dinner, not
//   two. Meals he has already drawn (the pool) are counted first, then the
//   rest by whichever uses food going off soonest.
//
//   REGULARS. The staples (milk, eggs, bread) predicted to run out, from the
//   usage log's own prediction (store/usage.js). Listed, not counted against
//   the dinners.
//
// "Spent once" is in the food's own measure, not whole packages (Matt: "A
// single package of mozzarella will last for several meals"): a meal takes
// what its recipe asks for out of the package (`packageSize`, the same bridge
// "Made it" uses), so a 4-cup bag covers two 2-cup meals. Only a food with NO
// package size is taken a whole package at a time, the cautious reading.
//
// The tally can only ever say YOU HAVE IT. So a dinner is counted only when
// every one of its foods is vouched for; "one thing short" lists the meals a
// single item would unlock, which is the useful list for a quick stop.
//
// Pure: no store, no network. The app's card and the household server's
// "what's my runway" both call this.
import { liveTimersFor, normalizeName } from './fridge/inHouse.js';
import { predictRunOut } from './usage.js';
import { toISODate, todayISO } from './schedule.js';

const DAY = 86400000;
const list = (node) => (Array.isArray(node) ? node : Object.values(node || {})).filter(Boolean);
const addDays = (iso, days) => new Date(Date.parse(`${iso}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY);

/** What is in the house: food name → { name, packages, daysLeft } from the live timers. */
export function houseTally (timers = {}, now = new Date()) {
  const names = new Set(list(timers).map((timer) => normalizeName(timer.title)).filter(Boolean));
  const out = {};
  for (const name of names) {
    const live = liveTimersFor(name, timers, now);
    if (!live.length) continue;
    const packages = live.reduce((sum, timer) => sum + (Number(timer.quantity) > 0 ? Number(timer.quantity) : 1), 0);
    const soonest = Math.min(...live.map((timer) => new Date(timer.expiryDate).getTime()).filter((at) => !Number.isNaN(at)));
    out[name] = { name, packages, daysLeft: Number.isFinite(soonest) ? Math.max(0, Math.round((soonest - now.getTime()) / DAY)) : null };
  }
  return out;
}

/** What one meal needs: [{ key, name, packages }]. A food with no package size needs one whole package. */
export function mealNeeds (meal, catalog = {}) {
  return list(meal?.ingredients).map((ingredient) => {
    const entry = catalog[ingredient.groceryItemId];
    if (!entry?.name) return null;
    const size = Number(entry.packageSize);
    const quantity = Number(ingredient.quantity);
    const packages = size > 0 && quantity > 0 ? quantity / size : 1;
    return { key: normalizeName(entry.name), name: entry.name, packages };
  }).filter(Boolean);
}

/**
 * The runway. Returns:
 *   dinners:   [{ mealId, name, inPool }] that can be made from the house, in the order counted
 *   short:     [{ mealId, name, missing }] meals one food away, pool meals first
 *   coversThrough: the last day the dinners cover (today is the first), or null for none
 *   runningOut: [{ name, on, days }] regulars predicted to run out within `horizonDays`, soonest first
 *   shopBy:    the day after the last covered dinner; `because`: 'dinners' | 'now'
 *   firstRegular: a regular that runs out before then, if any (it does not move shopBy)
 */
export function runway ({ meals = {}, catalog = {}, timers = {}, usageLog = {}, drawn = {}, mealUseById = {}, now = new Date(), horizonDays = 14 } = {}) {
  const today = todayISO(now);
  const tally = houseTally(timers, now);
  const left = Object.fromEntries(Object.entries(tally).map(([key, food]) => [key, food.packages]));

  // The pool: drawn for today or later. They were shopped for, so they are counted first.
  const pool = new Set(list(drawn).filter((row) => row.mealId && toISODate(row.assignedDate) >= today).map((row) => row.mealId));
  const candidates = list(meals).map((meal) => {
    const needs = mealNeeds(meal, catalog);
    if (!needs.length) return null; // "Order pizza" is not something the house holds
    const soonest = Math.min(...needs.map((need) => tally[need.key]?.daysLeft ?? Infinity));
    return { meal, needs, inPool: pool.has(meal.id), soonest };
  }).filter(Boolean)
    .sort((a, b) => Number(b.inPool) - Number(a.inPool) || a.soonest - b.soonest || String(a.meal.name).localeCompare(String(b.meal.name)));

  const dinners = [];
  const waiting = [];
  for (const candidate of candidates) {
    const lacking = candidate.needs.filter((need) => (left[need.key] || 0) + 1e-9 < need.packages);
    if (lacking.length) { waiting.push({ ...candidate, lacking }); continue; }
    for (const need of candidate.needs) left[need.key] -= need.packages;
    dinners.push({ mealId: candidate.meal.id, name: candidate.meal.name, inPool: candidate.inPool });
  }
  // One food away, judged against what is left AFTER the dinners above took theirs.
  const short = waiting.filter((item) => item.lacking.length === 1)
    .map((item) => ({ mealId: item.meal.id, name: item.meal.name, missing: item.lacking[0].name, inPool: item.inPool }))
    .slice(0, 8);

  const horizon = addDays(today, horizonDays);
  const runningOut = Object.entries(usageLog || {})
    .filter(([groceryId]) => catalog[groceryId]?.staple && !catalog[groceryId].fridgeOnly)
    .map(([groceryId, log]) => ({ name: catalog[groceryId].name, prediction: predictRunOut(log, now, mealUseById[groceryId]) }))
    .filter((item) => item.prediction && item.prediction.runsOutOn <= horizon)
    .map((item) => ({ name: item.name, on: item.prediction.runsOutOn < today ? today : item.prediction.runsOutOn }))
    // "Ran out already" from the arithmetic, while the fridge holds some: the
    // fridge was looked at, the arithmetic was not. Believe the fridge.
    .filter((item) => !(item.on <= today && tally[normalizeName(item.name)]?.packages > 0))
    .map((item) => ({ ...item, days: daysBetween(today, item.on) }))
    .sort((a, b) => a.on.localeCompare(b.on) || a.name.localeCompare(b.name));

  const coversThrough = dinners.length ? addDays(today, dinners.length - 1) : null;
  // Shop by the day after the last covered dinner. The regulars do not move
  // that day: the first version let them, and a box of crackers predicted to
  // run out "today" made every runway read "shop today". They are listed
  // beside it, and `firstRegular` is the one that goes before the dinners do.
  const shopBy = dinners.length ? addDays(today, dinners.length) : today;
  const because = dinners.length ? 'dinners' : 'now';
  const firstRegular = runningOut.find((item) => item.on < shopBy) || null;

  return { today, dinners, short, coversThrough, runningOut: runningOut.slice(0, 6), firstRegular, shopBy, because, daysLeft: daysBetween(today, shopBy) };
}

const weekday = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
const dayWord = (result, iso) => {
  const days = daysBetween(result.today, iso);
  return days <= 0 ? 'today' : days === 1 ? 'tomorrow' : days < 7 ? weekday(iso) : `${weekday(iso)} the ${new Date(`${iso}T12:00:00Z`).getUTCDate()}`;
};

/** The runway in two plain lines, for the card and for saying aloud. */
export function runwayWords (result) {
  const n = result.dinners.length;
  const headline = n === 0
    ? 'No full dinners in the house.'
    : `${n} dinner${n === 1 ? '' : 's'} in the house, through ${dayWord(result, result.coversThrough)}.`;
  const shop = result.because === 'now' ? 'Shop today.' : `Shop by ${dayWord(result, result.shopBy)}.`;
  const first = result.firstRegular;
  const sooner = first ? `${first.name} runs out ${first.days <= 0 ? 'today' : first.days === 1 ? 'tomorrow' : `on ${weekday(first.on)}`}, before the dinners do.` : '';
  return { headline, shop, sooner };
}
