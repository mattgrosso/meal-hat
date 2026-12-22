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
