import { foodKey } from './foodName.js';
// What the fridge is allowed to say about the shopping list.
//
// THE GAP THIS CLOSES (found 2026-09-20). The fridge could already suppress a
// shopping-list row — but only for a food flagged `staple`, and exactly 2 of
// the 126 groceries were. So on a real week's list, seven rows (Cheddar,
// American Cheese Slices, Hamburger Buns, Garlic, Sandwich Bread, Tortellini,
// Lettuce) sat there asking to be bought while live timers for all seven sat
// in the fridge. The inventory existed and the list ignored it.
//
// A staple was never the right gate. "Do I already have this?" is the same
// question for olive oil and for lettuce; `staple` only ever meant "and don't
// nag me about it when I don't".
//
// THE DIRECTION RULE IS UNCHANGED AND NOT NEGOTIABLE: the fridge may say YOU
// HAVE IT and nothing else. A food with no timer is a food nobody has
// described, not a food you are out of — so absence falls straight through to
// the existing behaviour and the row stays on the list. Same reasoning as
// every other read of this data.
//
// AN EXPIRED TIMER DOES NOT SUPPRESS. It is evidence the food was here and has
// since gone off, which argues for buying more, not less.
//
// UNLESS SOMEBODY HAS SAID IT IS HERE SINCE (2026-09-28). A talk-through that
// mentions a food past its date stamps the timer `seenAt` and leaves the
// expiry alone — the wall still shows it past date, so somebody looks at it.
// But "we have seven hamburger buns" is a person standing at the cupboard, and
// a list that asks for buns anyway is the exact complaint: "things that I
// definitely listed... still ended up on the shopping list". The next
// talk-through that does not mention it removes it, as for any other timer.

// The unit problem is `consume.js`'s, and the answer is the same one: a timer
// holds PACKAGES, a shopping row asks in whatever unit the recipe uses, and
// `packageSize` is the bridge between them. 10 slices of sandwich bread
// against a 20-slice loaf is half a package, and one loaf covers it.

const asPositiveNumber = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
};

// One food, however it's worded: see foodName.js.
export const normalizeName = foodKey;

/**
 * The cards holding one food. Every card counts until it is taken off; the
 * guessed use-by date decides nothing (2026-12-20).
 */
export function liveTimersFor (name, timers = {}, now = new Date()) {
  const wanted = normalizeName(name);
  if (!wanted) return [];

  return Object.entries(timers || {})
    .map(([id, timer]) => ({ id, ...timer }))
    .filter((timer) => timer && normalizeName(timer.title) === wanted)
    .sort((a, b) => new Date(a.expiryDate) - new Date(b.expiryDate));
}

/**
 * How much of this food the house holds, in packages.
 *
 * A timer with no `quantity` is one package — that is what a timer has always
 * meant, and every timer created before quantities existed relies on it.
 */
export function packagesOnHand (name, timers = {}, now = new Date()) {
  return liveTimersFor(name, timers, now)
    .reduce((total, timer) => total + (asPositiveNumber(timer.quantity) ?? 1), 0);
}

/**
 * Where an incoming food goes: onto the card already holding it, or (null) a
 * new card. Returns `{ id, title, changes, detail }` for a top-up.
 *
 * Several cards for one food: the one going off soonest takes it, so the
 * food converges on one card instead of growing more.
 */
export function topUpPlan (incoming = {}, timers = {}, now = new Date()) {
  const key = foodKey(incoming.title);
  if (!key) return null;
  const adding = asPositiveNumber(incoming.quantity) ?? 1;

  const cards = Object.entries(timers || {})
    .map(([id, timer]) => ({ id, ...timer }))
    .filter((timer) => timer && foodKey(timer.title) === key)
    .sort((a, b) => new Date(a.expiryDate) - new Date(b.expiryDate));
  if (!cards.length) return null;

  // Bought food always ADDS to the card that holds it. A card past its
  // guessed date used to be replaced (two jars plus one bought became one);
  // dates no longer decide anything (Matt: "I can let you know if food goes
  // bad").
  const card = cards[0];
  const had = asPositiveNumber(card.quantity) ?? 1;
  return {
    id: card.id,
    title: card.title,
    changes: { quantity: had + adding },
    detail: `${had} → ${had + adding}`
  };
}
