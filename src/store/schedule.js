// Dates, and the bookkeeping that goes with putting a meal on one.
//
// Pulled out of DrawMeals/ShowMeals/DrawnMealSchedule, which each carried their
// own copy of the same drawnDates update. Pure functions, so this is testable
// without Firebase — the same reason ingredients.js was extracted.
//
// ── On date formats ──────────────────────────────────────────────────────────
//
// Two formats were in use at once. `assignedDate` was written with
// toDateString() ("Wed Aug 19 2026") while `drawnDates` held epoch numbers, so
// every read re-parsed a locale-shaped string and nothing could be compared
// without converting first.
//
// Calendar dates are now ISO `YYYY-MM-DD`. A dinner is a day, not an instant:
// ISO sorts lexically (so "is this upcoming?" is a string compare), survives a
// timezone change, and — the reason it matters here — lets Firebase range-query
// drawnMeals by date instead of the client downloading every meal ever drawn.
//
// Reading stays tolerant of the old shapes forever. There are years of records
// in the old format and no reason to make anyone migrate before they load.

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const pad = (n) => String(n).padStart(2, '0');

/**
 * Normalize anything we have ever stored — an ISO string, a Date, an epoch
 * number, or a toDateString() string — to `YYYY-MM-DD`.
 *
 * Returns null for values that aren't dates at all, so callers can decide what
 * to do rather than propagating an "Invalid Date".
 */
export function toISODate (value) {
  if (value === null || value === undefined || value === '') return null;

  // Already ISO. Return as-is rather than round-tripping through Date, which
  // would reinterpret it as UTC midnight and, west of Greenwich, hand back the
  // previous day.
  if (typeof value === 'string' && ISO_DATE.test(value)) return value;

  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  // Local components, not toISOString(): the stored value is a calendar day, and
  // toISOString() shifts to UTC, which moves the day for anyone not on UTC.
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * ISO date -> Date at LOCAL midnight.
 *
 * `new Date('2026-08-19')` is parsed as UTC midnight per spec, which is the
 * previous day in every negative-offset timezone. Building from components
 * avoids that.
 */
export function fromISODate (iso) {
  const normalized = toISODate(iso);
  if (!normalized) return null;

  const [year, month, day] = normalized.split('-').map(Number);
  return new Date(year, month - 1, day);
}

/** Today, as an ISO date, in the user's own timezone. */
export function todayISO (now = new Date()) {
  return toISODate(now);
}

/**
 * Is this drawn meal still to come? Inclusive of today — you have not eaten
 * tonight's dinner yet, and its ingredients still belong on the shopping list.
 */
export function isUpcoming (assignedDate, now = new Date()) {
  const iso = toISODate(assignedDate);
  return iso ? iso >= todayISO(now) : false;
}

/** Chronological, by calendar day. Undated entries sort last rather than throwing. */
export function compareByDate (a, b) {
  const left = toISODate(a?.assignedDate);
  const right = toISODate(b?.assignedDate);
  if (left === right) return 0;
  if (!left) return 1;
  if (!right) return -1;
  return left < right ? -1 : 1;
}

// How many past draw dates to keep per meal.
//
// Only drawnDates[0] is ever read — it is the whole basis of the
// "drawn too recently?" check. The array was nonetheless unbounded and rewritten
// in full on every draw, so a meal in weekly rotation accumulated hundreds of
// timestamps that no code ever looked at. A short window keeps enough history to
// weight future draws by "how long since we had this" without growing forever.
export const DRAWN_DATES_KEPT = 10;

/**
 * The meal record as it should look after being drawn for `isoDate`.
 *
 * Returns a NEW object; the caller decides how to persist it. Newest date
 * first, deduped, capped. `lastDrawn` is maintained for older records that
 * still read it.
 */
export function withDrawnDate (meal, isoDate, { keep = DRAWN_DATES_KEPT } = {}) {
  const drawnOn = toISODate(isoDate);
  if (!meal || !drawnOn) return meal;

  // Existing history, normalized — these are epoch numbers on older records.
  let history = (meal.drawnDates || []).map(toISODate).filter(Boolean);

  // Older records carried only `lastDrawn`. Seed from it so a meal's first draw
  // under the new shape doesn't look like it has never been drawn.
  if (!history.length && meal.lastDrawn) {
    const seeded = toISODate(meal.lastDrawn);
    if (seeded) history = [seeded];
  }

  const drawnDates = [drawnOn, ...history.filter((date) => date !== drawnOn)].slice(0, keep);

  return { ...meal, drawnDates, lastDrawn: drawnDates[0] };
}

/**
 * Was this meal drawn too recently to come up again on `isoDate`?
 *
 * Distance is measured in whole calendar days between the most recent draw and
 * the target day, so it does not drift with clock time.
 */
export function drawnTooRecently (meal, isoDate) {
  if (!meal?.minDaysBetween) return false;

  const mostRecent = toISODate((meal.drawnDates || [])[0]) || toISODate(meal.lastDrawn);
  const target = toISODate(isoDate);
  if (!mostRecent || !target) return false;

  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  const days = Math.abs(Math.round((fromISODate(target) - fromISODate(mostRecent)) / MS_PER_DAY));

  return days < meal.minDaysBetween;
}

/**
 * The ISO date `days` before today — the lower bound of what gets loaded.
 *
 * Built by walking the Date's own day counter rather than subtracting
 * milliseconds, so a DST change in the window doesn't shift the answer.
 */
export function isoDaysAgo (days, now = new Date()) {
  const date = fromISODate(todayISO(now));
  date.setDate(date.getDate() - days);
  return toISODate(date);
}

/** Every calendar day from start to end, inclusive, as ISO dates. */
export function datesInRange (start, end) {
  const first = fromISODate(start);
  const last = fromISODate(end ?? start);
  if (!first || !last || last < first) return [];

  const dates = [];
  const cursor = new Date(first);
  while (cursor <= last) {
    dates.push(toISODate(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return dates;
}

/**
 * Which drawn meal the "next meal" highlight belongs on — its id, or null.
 *
 * Bug report (Natalie, 2026-08-24): "the highlighted green on the drawn meals
 * page is always one day ahead so right now it's highlighting Tuesday instead
 * of Monday."
 *
 * The cause was `new Date(meal.assignedDate)` on a bare 'YYYY-MM-DD', which
 * parses as UTC MIDNIGHT — 8pm the previous day in this timezone. Monday's
 * meal therefore looked like it fell on Sunday: it failed the "is it today"
 * test AND the "is it still ahead" test, so Tuesday's meal (parsing as Monday
 * 8pm, still in the future) took the highlight. Exactly one day ahead, every
 * day, all year.
 *
 * Compared as ISO strings here, which sort chronologically by themselves and
 * involve no date parsing at all — there is no timezone left to get wrong.
 * This lives in the store rather than the component so it can be tested
 * directly, which is how the bug would have been caught.
 *
 * THE 6PM RULE IS GONE (Matt, 2026-08-28): "the homepage where it highlights
 * what today's meal is is incorrect, it's telling me tomorrow but it should
 * be telling me today." Filed at 6:41pm — which was the old rule working as
 * designed, and the design being wrong.
 *
 * The rule was that tonight's dinner stopped being "next" at 18:00, on the
 * theory you had presumably eaten it. It predates the timezone fix above and
 * was invisible until then, because the highlight was a day ahead at every
 * hour anyway. Two things are wrong with it. Dinner at 6pm sharp is an
 * assumption the app has no business making, and more to the point this
 * highlight answers "what's for dinner today" — a question that stays true
 * until the day ends, whether or not you've eaten. So today's meal now holds
 * the highlight until midnight.
 */
export function nextMealId (meals, now = new Date()) {
  const today = todayISO(now);

  const upcoming = [...(meals || [])]
    .sort(compareByDate)
    .find((meal) => {
      const date = toISODate(meal && meal.assignedDate);
      if (!date) return false;
      return date >= today;
    });

  return upcoming ? upcoming.id : null;
}

/**
 * Dragging one schedule row onto another: the DATES stay where they are and
 * everything else trades places. Returns the two rows to write.
 *
 * Everything else, not just `mealId`. A one-off carries its own `name` and
 * `manual`, and a Learn to Cook lesson night also carries `lesson` and its
 * `ingredients` (enjoy-cooking's mealHatSchedule.js). Swapping only `mealId`
 * wrote both rows back as `{ id, mealId, assignedDate }`: a one-off lost its
 * name and vanished from the schedule, and a lesson night lost the marker the
 * course finds it by. `meal` is the component's resolved copy, never stored.
 */
export function swapScheduleRows (a, b) {
  const payload = ({ id, assignedDate, meal, ...rest }) => rest;
  return [
    { ...payload(b), id: a.id, assignedDate: toISODate(a.assignedDate) },
    { ...payload(a), id: b.id, assignedDate: toISODate(b.assignedDate) }
  ];
}

/**
 * The day a "Made it" tick says the meal was cooked.
 *
 * The row's own date when that night has come, because ticking Tuesday's
 * dinner off on Thursday is a record of Tuesday. It used to be today's date
 * whatever row was ticked, so a late tick made the meal look two days more
 * recent than it was, and the draw held it back for longer than its cadence.
 * A night still ahead (cooked early, plans changed) is today: a meal cannot
 * be cooked in the future.
 */
export function cookedDateFor (assignedDate, now = new Date()) {
  const today = todayISO(now);
  const date = toISODate(assignedDate);
  return date && date <= today ? date : today;
}

/**
 * Everything one "Made it" writes, as hat-relative paths for ONE atomic
 * update(): the schedule row's `cookedOn` stamp, and the meal's `lastCooked`.
 *
 * - The row is stamped so the schedule can show which nights were cooked,
 *   and so the fridge cannot be used up twice by a second tick.
 * - `lastCooked` only ever moves FORWARD. Ticking off last week's night after
 *   this week's must not drag the meal's history backwards.
 * - A one-off (`meal.oneOff`, the schedule's stand-in for a hand-typed night
 *   or a Learn to Cook lesson) has no hat entry. Its stand-in's id is the
 *   ROW's id, and writing `meals/<that>` would plant a phantom meal in the hat.
 */
export function cookedUpdates ({ row, meal, date }) {
  const updates = {};
  if (!date) return updates;

  if (row && row.id) updates[`drawnMeals/${row.id}/cookedOn`] = date;

  if (meal && meal.id && !meal.oneOff) {
    const previous = toISODate(meal.lastCooked);
    if (!previous || previous < date) updates[`meals/${meal.id}/lastCooked`] = date;
  }

  return updates;
}
