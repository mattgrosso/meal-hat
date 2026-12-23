// A new dinner someone said "Yes, again" to becomes one of "Our dinners"
// (Matt, 2026-12-22: "will new meals get added to that as we approve them
// and eat them and like them?"). Pure: the kitchen's logCooked writes what
// this returns at <hat>/meals/<id>, the same shape AddMeal saves, so it can
// be edited there and the menu reads it as one of theirs.

const list = (node) => (Array.isArray(node) ? node : Object.values(node || {})).filter(Boolean);
const norm = (name) => String(name || '').trim().toLowerCase();

/** "Boil the water. Salt it well." from the menu's steps, for `meal.how`. */
export function howFromSteps (steps, finish = '') {
  const lines = list(steps).map((step) => String(step.text || step.title || '').trim()).filter(Boolean);
  if (finish) lines.push(String(finish).trim());
  return lines.join(' ').slice(0, 1200) || null;
}

/**
 * The meal to save, or null when there is nothing to add: not a "Yes,
 * again", one of their own as they make it (standby), or a dinner of that
 * name (or from that very menu dinner) is already on the list.
 */
export function keeperMeal ({ dinner, verdict, timers = {}, catalog = {}, meals = {}, now = Date.now() }) {
  if (verdict !== 'again' || !dinner || !String(dinner.name || '').trim()) return null;
  if (dinner.kind === 'standby') return null;
  const name = String(dinner.name).trim().slice(0, 80);
  const have = list(meals);
  if (have.some((meal) => norm(meal.name) === norm(name) || (dinner.mealId && meal.fromMenu === dinner.mealId))) return null;

  const byName = new Map(Object.entries(catalog || {}).filter(([, entry]) => entry && entry.name).map(([id, entry]) => [norm(entry.name), id]));
  const ingredients = [];
  for (const use of list(dinner.uses)) {
    const title = timers?.[use.cardId]?.title;
    const id = title ? byName.get(norm(title)) : null;
    if (id && !ingredients.some((i) => i.groceryItemId === id)) ingredients.push({ groceryItemId: id, quantity: 1 });
  }
  const id = `${now}-${String(dinner.mealId || 'kitchen').replace(/[^A-Za-z0-9-]/g, '')}`;
  return {
    id,
    name,
    how: howFromSteps(dinner.steps, dinner.finish),
    ingredients,
    fromMenu: dinner.mealId || null,
    addedAt: now
  };
}
