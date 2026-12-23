// A DINNER SOMEONE ASKED FOR (2026-12-23). Matt, for Natalie: "say, I want to
// make chili at some point. And then that should get put into the mix. You
// should find a recipe and then suggest one and we'll sort of put it into the
// system." The server half is aws-lambda/wish.js.
//
// One record per ask at fridge/<key>/wishes/<id> (in the fridge so the phone
// and the kitchen wall both reach it):
//
//   { id, said, who, by, at,
//     status: looking | found | wanted | failed | passed | made,
//     lookingSince, recipe, error, earlier: [names turned down], wantedAt, madeAt }
//
//   looking  a recipe is being searched for (the server writes the answer
//            onto the record itself, so nobody has to keep a screen open)
//   found    a recipe is suggested: "Yes, put it in" / "Find another" / "Never mind"
//   wanted   they said yes: it rides along with every menu request until it
//            is cooked. The menu puts it among tonight's dinners once the
//            house can make it and asks for what it lacks until then.
//   failed   nothing was found; `error` says why, and "Try again" asks afresh
//   passed   "Never mind"
//   made     it was cooked. If they then say "Yes, again" it becomes one of
//            Our dinners the usual way (keeperMeal.js).
//
// Pure and import-free: the kitchen wall uses this very file.

const list = (node) => (Array.isArray(node) ? node : Object.values(node || {})).filter(Boolean);
const norm = (name) => String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
const clip = (value, max) => String(value || '').trim().slice(0, max);

/** A search that has gone this long without an answer is taken as lost (the job has 15 minutes at most). */
export const LOOKING_MS = 10 * 60 * 1000;

export const newWishId = (now = Date.now()) => `w${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** The record for a new ask, or null when nothing was said. */
export function newWish ({ said, who = '', by = '', now = Date.now(), id = newWishId(now) }) {
  const text = clip(said, 300).replace(/\s+/g, ' ');
  if (!text) return null;
  return { id, said: text, who: clip(who, 40), by: clip(by, 60), at: now, status: 'looking', lookingSince: now };
}

/** Every wish that still wants showing, newest first, each with where it stands. */
export function wishesToShow (wishes, now = Date.now()) {
  return list(wishes)
    .filter((w) => w && w.id && w.said && !['passed', 'made'].includes(w.status))
    .map((w) => ({ ...w, stuck: w.status === 'looking' && now - Number(w.lookingSince || w.at || 0) > LOOKING_MS }))
    .sort((a, b) => Number(b.at || 0) - Number(a.at || 0));
}

/** What the `wish` job is sent: the ask, the house, their taste by name, and what was already turned down for it. */
export function wishRequest (wish, menuPantry = {}) {
  return {
    kind: 'wish',
    said: wish.said,
    ...(wish.who ? { who: wish.who } : {}),
    inventory: menuPantry.inventory || [],
    meals: list(menuPantry.meals).map((m) => clip(m.name, 80)).filter(Boolean).slice(0, 80),
    declined: menuPantry.declined || [],
    shopping: menuPantry.shopping || [],
    earlier: list(wish.earlier).map((name) => clip(name, 120)).filter(Boolean).slice(-12),
    today: menuPantry.today
  };
}

/** The writes (relative to the wish's own record) for each thing a person can do with one. */
export const lookAgain = (wish, now = Date.now()) => ({
  status: 'looking',
  lookingSince: now,
  error: null,
  recipe: null,
  // "Find another" must not come back with the same one.
  earlier: [...list(wish.earlier), ...(wish.recipe?.name ? [wish.recipe.source?.title || wish.recipe.name] : [])].slice(-12)
});
export const sayYes = (now = Date.now()) => ({ status: 'wanted', wantedAt: now });
export const neverMind = (now = Date.now()) => ({ status: 'passed', passedAt: now });

/**
 * Wanted dinners that have since been cooked: a kitchen log entry of the same
 * name, dated on or after the day they said yes. → [{ id, madeAt }]
 */
export function wishesMade (wishes, log, now = Date.now()) {
  const day = (ms) => new Date(Number(ms) || 0).toISOString().slice(0, 10);
  const out = [];
  for (const wish of list(wishes)) {
    if (wish.status !== 'wanted' || !wish.recipe?.name) continue;
    // A day's grace: dates in the log are the kitchen's local day, the stamp is UTC.
    const since = day(Number(wish.wantedAt || wish.at || 0) - 24 * 3600 * 1000);
    const cooked = list(log).some((entry) => norm(entry.name) === norm(wish.recipe.name) && String(entry.date || '').slice(0, 10) >= since);
    if (cooked) out.push({ id: wish.id, madeAt: now });
  }
  return out;
}

/**
 * The lines the menu is given for the dinners they said yes to (`asked` in
 * the menu request): each one whole, so the menu can write it for the wall
 * when the house can make it and ask for what it lacks until then.
 */
export function wishLines (wishes) {
  return list(wishes)
    .filter((w) => w.status === 'wanted' && w.recipe?.name)
    .sort((a, b) => Number(a.wantedAt || 0) - Number(b.wantedAt || 0))
    .slice(0, 8)
    .map((w) => {
      const r = w.recipe;
      const day = new Date(Number(w.wantedAt || w.at || 0)).toISOString().slice(0, 10);
      const takes = list(r.ingredients).map((i) => `${i.amount || ''} ${i.name}`.trim()).join(', ');
      const bits = [
        `${r.name} (${w.who ? `${w.who} asked` : 'asked'} for "${w.said}" on ${day})`,
        r.minutes ? `about ${r.minutes} minutes` : '',
        takes ? `takes ${takes}` : '',
        r.how ? `how: ${r.how}` : '',
        r.forCarrie ? `for Carrie: ${r.forCarrie}` : ''
      ].filter(Boolean);
      return bits.join('; ').slice(0, 2600);
    });
}

/** "You have" and "To buy" for a suggested recipe, as the cards read. */
export function recipeStanding (recipe) {
  const have = list(recipe?.ingredients).filter((i) => i.cardId && !i.basic).map((i) => i.have || i.name);
  const buy = list(recipe?.buy).map((b) => `${b.name}${b.amount ? ` (${b.amount})` : ''}`);
  return { have: [...new Set(have)], buy };
}
