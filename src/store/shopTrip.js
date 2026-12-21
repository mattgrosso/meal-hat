// The shop that was ticked off, kept until a receipt covers it (2026-12-21).
//
// Matt: "a notification that comes back ... a few hours after I've stopped
// checking items off the list that asks me if I did in fact get the receipt
// if it hasn't seen the receipt yet, so if I forget the receipt or lose it,
// then I can say, yeah, go ahead and add those things or not, but if I scan
// the receipt, then it doesn't bother."
//
// So a receipt stays the way food comes in; this is only the backstop.
//
//   <hat>/shopTrip = { firstTickAt, lastTickAt, items: { <rowId>: { groceryId, name, count } },
//                      receiptAt, done: 'added' | 'declined', doneAt }
//
// Kept apart from the list because ticked rows are cleared off the list the
// next day (clearOldTicks), and the question may be asked after that.
// Creamery rows never join: they have no receipt and arrive on Thursday.
//
// Pure and import-free: the notifications Lambda bundles it (push/plan.mjs).

const HOUR = 3600000;
export const ASK_AFTER = 3 * HOUR; // quiet this long after the last tick: the shop is over
export const NEW_TRIP_AFTER = 12 * HOUR; // a tick this long after the last one is a new shop
export const FORGET_AFTER = 3 * 24 * HOUR; // never ask about a shop older than this

const at = (value) => Number(value) || 0;

/** Units that measure food rather than count it: one row of them is one package. */
const MEASURES = /^(lbs?|pounds?|oz|ounces?|g|grams?|kg|ml|l|liters?|litres?|cups?|tbsp|tsp|tablespoons?|teaspoons?|fl ?oz|pints?|quarts?|gallons?)$/i;

/** How many packages a ticked row brought home. */
export function packagesFor (row = {}) {
  const n = Number(row.quantity);
  if (!Number.isFinite(n) || n <= 0) return 1;
  if (MEASURES.test(String(row.units || '').trim().replace(/\.$/, ''))) return 1;
  return Math.min(12, Math.max(1, Math.round(n)));
}

/** True while the trip still has its question open: food ticked, nothing settled it. */
export function tripOpen (trip) {
  if (!trip || trip.done || !at(trip.firstTickAt)) return false;
  if (at(trip.receiptAt) >= at(trip.firstTickAt)) return false;
  return Object.keys(trip.items || {}).length > 0;
}

/** Open, the shop looks over (three quiet hours), and not so old the food is long put away. */
export function tripWaiting (trip, now = Date.now()) {
  if (!tripOpen(trip)) return false;
  const quiet = now - at(trip.lastTickAt);
  return quiet >= ASK_AFTER && quiet < FORGET_AFTER;
}

/** Is a tick now the start of a new shop? */
function startsNew (trip, now) {
  if (!trip || !at(trip.firstTickAt) || trip.done) return true;
  if (at(trip.receiptAt) >= at(trip.firstTickAt)) return true;
  return now - at(trip.lastTickAt) >= NEW_TRIP_AFTER;
}

/**
 * The writes (relative to <hat>/shopTrip, for update()) for ticking a row.
 * `name` is the food's catalog name. Returns null for a row that never joins.
 */
export function tickWrites (trip, row, name, now = Date.now()) {
  if (!row?.id || !name || row.shop === 'creamery') return null;
  // A receipt read in the last few hours already covers a late tick.
  if (at(trip?.receiptAt) && now - at(trip.receiptAt) < NEW_TRIP_AFTER && now >= at(trip.receiptAt)) return null;
  const item = { groceryId: row.groceryId || null, name: String(name).slice(0, 80), count: packagesFor(row) };
  if (startsNew(trip, now)) {
    return { firstTickAt: now, lastTickAt: now, items: { [row.id]: item }, receiptAt: null, done: null, doneAt: null };
  }
  return { lastTickAt: now, [`items/${row.id}`]: item };
}

/** Unticking takes the row back out of the trip. */
export function untickWrites (trip, rowId) {
  return trip?.items?.[rowId] ? { [`items/${rowId}`]: null } : null;
}

/** The ticked foods, one per name, counts summed: [{ name, count }]. */
export function tripFoods (trip) {
  const byName = new Map();
  for (const item of Object.values(trip?.items || {})) {
    if (!item?.name) continue;
    const key = item.name.trim().toLowerCase();
    const was = byName.get(key);
    byName.set(key, { name: was?.name || item.name.trim(), count: (was?.count || 0) + (Number(item.count) || 1) });
  }
  return [...byName.values()];
}

/** "14 things" */
export function tripCountText (trip) {
  const n = tripFoods(trip).length;
  return `${n} thing${n === 1 ? '' : 's'}`;
}
