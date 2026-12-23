// Asking for a dinner (store/wishes.js has the record and the why; the
// server half is aws-lambda/wish.js). The reading and writing, over the
// kitchen's REST helpers, which work the same for a person on a phone and for
// the wall's own account: so Tonight and the kitchen tablet share this file.
import { authToken, dbGet, dbPatch, dbPut } from './db.js';
import { menuRequest } from '@/store/menu.js';
import { lookAgain, neverMind, newWish, sayYes, wishRequest, wishesMade } from '@/store/wishes.js';
import { SCAN_URL } from '@/utils/fridge/scan';

const at = (fridgeKey, id = '') => `fridge/${fridgeKey}/wishes${id ? `/${id}` : ''}`;
const soft = (promise) => promise.catch(() => null);

/** Every wish on record (an object by id; empty when there are none). */
export const loadWishes = async (fridgeKey) => (fridgeKey ? (await soft(dbGet(at(fridgeKey)))) || {} : {});

/**
 * Start the search for one wish. The server writes the answer onto the
 * record itself (found, or failed with a reason), so this returns as soon as
 * the job is accepted; whoever is looking at the record sees it land.
 */
async function startLooking ({ hat, fridgeKey, wish }) {
  try {
    const [timers, catalog, meals, lessons, kitchen] = await Promise.all([
      soft(dbGet(`fridge/${fridgeKey}/timers`)), soft(dbGet(`${hat}/grocery-catalog`)), soft(dbGet(`${hat}/meals`)), soft(dbGet(`${hat}/list-lessons`)), soft(dbGet(`${hat}/cooking/kitchen`))
    ]);
    const { pantry } = menuRequest({ timers: timers || {}, catalog: catalog || {}, meals: meals || {}, lessons: lessons || {}, tried: kitchen?.tried, passes: kitchen?.passes, turnedDown: kitchen?.turnedDown });
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${fridgeKey}`, 'X-Firebase-Token': (await authToken()) || '' };
    const started = await fetch(SCAN_URL, { method: 'POST', headers, body: JSON.stringify({ pantry: { ...wishRequest(wish, pantry), store: { wishId: wish.id } } }) });
    const body = await started.json().catch(() => ({}));
    if (!started.ok || !body.jobId) throw new Error(body.error || `the recipe search answered ${started.status}`);
  } catch (error) {
    await soft(dbPatch(at(fridgeKey, wish.id), { status: 'failed', error: String(error.message || error).slice(0, 300) }));
  }
}

/** "I'd like to make chili sometime." → the new record (already saved and being looked for), or null. */
export async function askFor ({ hat, fridgeKey, said, who = '', by = '' }) {
  const wish = newWish({ said, who, by });
  if (!wish || !hat || !fridgeKey) return null;
  await dbPut(at(fridgeKey, wish.id), wish);
  startLooking({ hat, fridgeKey, wish }); // not awaited: the record says how it went
  return wish;
}

/** "Find another" (or "Try again" after a failure): the same ask, minus the ones turned down. */
export async function findAnother ({ hat, fridgeKey, wish }) {
  const patch = lookAgain(wish);
  await dbPatch(at(fridgeKey, wish.id), patch);
  startLooking({ hat, fridgeKey, wish: { ...wish, ...patch } });
  return { ...wish, ...patch };
}

/** "Yes, put it in": it now rides along with every menu, and the menu is asked to take it in. */
export async function putItIn ({ fridgeKey, wish }) {
  const patch = sayYes();
  await dbPatch(at(fridgeKey, wish.id), patch);
  await soft(dbPut(`fridge/${fridgeKey}/menuWanted`, Date.now()));
  return { ...wish, ...patch };
}

export async function dropWish ({ fridgeKey, wish }) {
  const patch = neverMind();
  await dbPatch(at(fridgeKey, wish.id), patch);
  return { ...wish, ...patch };
}

/** Wanted dinners that have been cooked since are closed (they stop riding along with the menu). */
export async function closeMade ({ hat, fridgeKey, wishes }) {
  if (!Object.values(wishes || {}).some((w) => w && w.status === 'wanted')) return [];
  const log = await soft(dbGet(`${hat}/cooking/kitchen/log`, 'orderBy="$key"&limitToLast=40'));
  const made = wishesMade(wishes, log || {});
  await Promise.all(made.map(({ id, madeAt }) => soft(dbPatch(at(fridgeKey, id), { status: 'made', madeAt }))));
  return made.map((m) => m.id);
}
