// A dinner being cooked, kept for the whole household (2026-12-22).
//
// Matt: "Earlier tonight my daughter cooked grilled cheese and soup ... she
// didn't mark it done at the end and I don't see an easy way to do it", and
// "It would be nice if we all got a notification after a certain amount of
// time has passed after someone stepped through most/all of the steps of a
// recipe. Infer when we ate something and ask us how it was."
//
// Where the cook is used to live only in the cooking device's localStorage,
// forgotten at midnight, and "Finished" was the only thing that logged the
// dinner and took its food out of the house. Now the cook screen also keeps
// `<hat>/cooking/kitchen/now`: which dinner (with what it uses, so it can be
// logged later even after the menu is rewritten), how far it got, and when.
// Tonight (phone and wall) offers "We ate it" / "We didn't make it" for one
// left unfinished, and the notifications Lambda asks "How was ...?" an hour
// after the last step. Nothing leaves the house until someone taps.
//
// Pure and import-free: the push Lambda bundles it.

export const NOW_PATH = 'cooking/kitchen/now';
export const QUIET_MS = 20 * 60 * 1000; // no step for this long: not being cooked right now
export const ASK_AFTER_MS = 60 * 60 * 1000; // the notice, an hour after the last step
export const ASK_UNTIL_MS = 20 * 60 * 60 * 1000; // ...and not once it is this old
export const KEEP_MS = 3 * 24 * 60 * 60 * 1000; // after this it is no longer offered

const list = (node) => (Array.isArray(node) ? node : Object.values(node || {})).filter(Boolean);

/** The record the cook screen writes, from its dinner and where it is. */
export function nowRecord ({ dinner, startedAt, phase = 'gather', step = 0, timeChoice = null, at = Date.now() }) {
  const steps = list(dinner?.steps).length;
  return {
    mealId: String(dinner?.mealId || ''),
    name: String(dinner?.name || 'Dinner').slice(0, 120),
    minutes: Number(dinner?.minutes) || null,
    kind: dinner?.kind || null,
    basedOn: dinner?.basedOn || null,
    uses: list(dinner?.uses).map((use) => ({ cardId: String(use.cardId || ''), amount: String(use.amount || ''), packages: Number(use.packages) || 0 })).filter((use) => use.cardId),
    steps,
    step: phase === 'gather' ? 0 : Math.max(0, Number(step) || 0),
    phase: ['gather', 'steps', 'done'].includes(phase) ? phase : 'gather',
    startedAt: Number(startedAt) || at,
    at,
    timeChoice: timeChoice || null
  };
}

/** How far through it got: 0 (getting things out) to 1 (all the steps). */
export function progressOf (record) {
  if (!record) return 0;
  if (record.phase === 'done') return 1;
  if (record.phase !== 'steps' || !record.steps) return 0;
  return Math.min(1, (Number(record.step) + 1) / record.steps);
}

/** "most/all of the steps". */
export const mostlyCooked = (record) => progressOf(record) >= 0.6;

/**
 * The dinner still waiting to be said eaten or not: the record, unless it is
 * missing, too old, or something has been logged since it was started (it
 * was finished, or a different dinner was said).
 */
export function unfinished (record, log = {}, now = Date.now()) {
  if (!record || !record.mealId || !Number(record.startedAt)) return null;
  if (now - Number(record.at || record.startedAt) > KEEP_MS) return null;
  const logged = list(log).some((entry) => Number(entry.finishedAt) >= Number(record.startedAt) || (entry.mealId === record.mealId && Number(entry.startedAt) === Number(record.startedAt)));
  return logged ? null : record;
}

/** Someone is at the stove right now (a step in the last 20 minutes, not at the end). */
export const cookingRightNow = (record, now = Date.now()) => Boolean(record) && record.phase !== 'done' && now - Number(record.at || 0) < QUIET_MS;

/** Is it time to ask "How was it?" */
export function askDue (record, log = {}, now = Date.now()) {
  const waiting = unfinished(record, log, now);
  if (!waiting || !mostlyCooked(waiting)) return false;
  const quiet = now - Number(waiting.at || waiting.startedAt);
  return quiet >= ASK_AFTER_MS && quiet < ASK_UNTIL_MS;
}

/** "got to step 5 of 6", "went through every step", "got the things out". */
export function progressText (record) {
  if (!record) return '';
  if (record.phase === 'done' || (record.phase === 'steps' && record.steps && record.step + 1 >= record.steps)) return 'went through every step';
  if (record.phase === 'steps' && record.steps) return `got to step ${record.step + 1} of ${record.steps}`;
  return 'got the things out';
}

/** The dinner in the shape logCooked takes. */
export const dinnerOf = (record) => ({ mealId: record.mealId, name: record.name, minutes: record.minutes, kind: record.kind, basedOn: record.basedOn, uses: list(record.uses) });

// --- "How was it?" for a dinner that WAS finished (2026-12-22) ---------------
// Matt, the same night: his daughter made tortellini soup, tapped Finished,
// and "I would love to have if we had each gotten a notification that asked
// us how it went ... whether we liked it or not, and leave a comment". So a
// dinner in the kitchen's log carries `reviews/<uid>` = { liked: 'yes'|'no'|
// null, comment, at } (or { skipped, at }), one per person, and the next
// menu hears them (src/store/menu.js `reviews`).

export const LIKED = ['yes', 'no'];

/** One person's say on a dinner, cleaned; null when there is nothing in it. */
export function reviewOf ({ liked = null, comment = '' } = {}, at = Date.now()) {
  const say = LIKED.includes(liked) ? liked : null;
  const text = String(comment || '').trim().slice(0, 500);
  if (!say && !text) return null;
  return { ...(say ? { liked: say } : {}), ...(text ? { comment: text } : {}), at };
}

const reviewable = (entry) => entry && entry.menu && entry.name && Number(entry.finishedAt) > 0;

/**
 * The newest dinner finished in the last 20 hours that this person has not
 * had their say on: { id, ...entry }, or null. `uid` null: anyone's.
 */
export function reviewWaiting (log = {}, uid = null, now = Date.now()) {
  const entries = Array.isArray(log) ? log.map((e, i) => [String(i), e]) : Object.entries(log || {});
  const recent = entries.filter(([, e]) => reviewable(e) && now - Number(e.finishedAt) >= 0 && now - Number(e.finishedAt) < ASK_UNTIL_MS)
    .sort((a, b) => Number(b[1].finishedAt) - Number(a[1].finishedAt));
  const found = recent.find(([, e]) => !uid || !(e.reviews && e.reviews[uid]));
  return found ? { id: found[0], ...found[1] } : null;
}

/** For the notice: the newest dinner finished an hour to 20 hours ago, or null. */
export function reviewAskDue (log = {}, now = Date.now()) {
  const entry = reviewWaiting(log, null, now);
  return entry && now - Number(entry.finishedAt) >= ASK_AFTER_MS ? entry : null;
}

// --- "We made it differently" (2026-12-29) ------------------------------------
// Carrie, on the tablet: the menu's grilled cheese and soup became grilled
// cheese with Swiss (Matt's with ham), on the sourdough and her own bread, and
// no soup. "We ate it" would have taken the soup out too and "We didn't make
// it" nothing. So a dinner left unfinished can be told as it really went: the
// "something else" reader hears what they say WITH the dinner they started,
// and what it answers is what comes out of the house.

/** The night a left-over cook belongs to: the day of its last step. */
export function nightOf (record, toDay) {
  const at = Number(record?.at) || Number(record?.startedAt) || Date.now();
  return toDay(new Date(at));
}

/**
 * What the reader is sent: the dinner they started, what the menu meant it to
 * use (card titles from `timers`), then their own words. Their words always
 * survive whole; the starting point is cut to fit the reader's 600 characters.
 */
export function differentlySaid (record, timers = {}, said = '') {
  const own = String(said || '').trim().slice(0, 360);
  const uses = list(record?.uses)
    .map((use) => {
      const title = timers?.[use.cardId]?.title;
      return title ? `${title}${use.amount ? ` (${use.amount})` : ''}` : null;
    })
    .filter(Boolean);
  let start = `They started "${String(record?.name || 'a dinner').slice(0, 80)}" from the app's menu`;
  if (uses.length) start += `, which was going to use ${uses.join(', ')}`;
  start = start.slice(0, 600 - own.length - 60);
  return `${start}. They made it differently. What they made: ${own}`;
}
