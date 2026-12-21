// The grocery list on the kitchen wall (Matt, 2026-12-17: "put something
// else on the kitchen tablet during the day and just show how much time do
// you have starting at like 4:30 p.m. … a running grocery list is a good
// idea, though, especially if we can make it pretty").
//
// The wall shows the list all day and dinner from 4:30 to 8:30 pm. It only
// ADDS to the list, the same way the phone's quick add does (one row per food
// still to buy, a new food joins the catalog); ticking things off stays on
// the phone, in the shop.
import { openRowForGrocery } from '@/store/purchases.js';

export const DINNER_FROM = 16 * 60 + 30; // 4:30 pm
export const DINNER_UNTIL = 20 * 60 + 30; // 8:30 pm

/** Which screen the wall shows at this moment: 'dinner' or 'list'. */
export function wallScreen (now = new Date()) {
  const minute = now.getHours() * 60 + now.getMinutes();
  return minute >= DINNER_FROM && minute < DINNER_UNTIL ? 'dinner' : 'list';
}

// How long a food reads as just added.
export const FRESH_MS = 24 * 60 * 60 * 1000;

/** The foods still to buy, A to Z: { id, name, quantity, fresh }. */
export function listRows (list = {}, catalog = {}, now = Date.now()) {
  return Object.values(list || {})
    .filter((row) => row && !row.purchased)
    .map((row) => ({
      id: row.id,
      name: String((catalog[row.groceryId] || {}).name || row.name || 'Something').trim(),
      quantity: Number(row.quantity) > 1 ? Number(row.quantity) : 1,
      fresh: Boolean(row.addedAt && now - row.addedAt < FRESH_MS)
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
}

// The list is grouped by kind of food, each kind with its own flat colour
// (Matt, 2026-12-17: "You didn't exactly make it look pretty ... It's going to
// be on the screen most of the time"). Worked out from the name, first match
// wins, so "hot dog buns" is bread before "hot dog" could make it protein.
export const KINDS = [
  { id: 'produce', label: 'Produce', words: ['lettuce', 'avocado', 'lemon', 'lime', 'garlic', 'onion', 'shallot', 'tomato', 'potato', 'apple', 'banana', 'berries', 'berry', 'strawberries', 'blueberries', 'raspberries', 'cherries', 'cherry', 'grape', 'carrot', 'celery', 'bell pepper', 'peppers', 'jalapeno', 'spinach', 'zucchini', 'asparagus', 'broccoli', 'cucumber', 'mushroom', 'basil', 'cilantro', 'parsley', 'kale', 'fruit', 'salad', 'scallion', 'ginger', 'squash', 'pear', 'peach', 'plum', 'melon', 'watermelon', 'cabbage', 'cauliflower', 'green bean', 'herbs', 'arugula', 'corn', 'greens', 'pea shoots', 'snap peas', 'edamame', 'paw paw', 'orange'] },
  { id: 'dairy', label: 'Dairy & eggs', words: ['cheese', 'cheddar', 'mozzarella', 'ricotta', 'parmesan', 'parmesean', 'feta', 'milk', 'butter', 'yogurt', 'yoghurt', 'cream', 'egg', 'egg salad', 'egg bites', 'egg whites', 'cottage', 'half and half', 'mozzarella pearls'] },
  { id: 'bread', label: 'Bread', words: ['bread', 'bun', 'bagel', 'tortilla', 'pita', 'roll', 'muffin', 'naan', 'baguette', 'croissant'] },
  { id: 'protein', label: 'Protein', words: ['sausage', 'patties', 'patty', 'tofu', 'chicken', 'beef', 'turkey', 'pork', 'bacon', 'ham', 'hamburger', 'fish', 'salmon', 'shrimp', 'tempeh', 'hot dog', 'veggie dog', 'meatball', 'nuggets', 'morsels', 'fillets', 'pepperoni', 'thighs', 'stir fry', 'sushi'] },
  { id: 'pasta', label: 'Pasta, grains & baking', words: ['spaghetti', 'shells', 'tortellini', 'pasta', 'penne', 'ziti', 'rice', 'noodle', 'orzo', 'cavatappi', 'rotini', 'farfalle', 'macaroni', 'mac and cheese', 'shells and cheese', 'oats', 'quinoa', 'flour', 'couscous', 'lasagna', 'linguine', 'gnocchi', 'ramen', 'sugar', 'salt', 'pepper', 'brownie mix', 'mix', 'frosting', 'yeast', 'baking soda', 'baking powder'] },
  { id: 'jars', label: 'Cans & jars', words: ['beans', 'sauce', 'soup', 'broth', 'stock', 'bouillon', 'bullion', 'nutella', 'peanut butter', 'jam', 'jelly', 'salsa', 'queso', 'oil', 'oil spray', 'vinegar', 'pesto', 'honey', 'syrup', 'mustard', 'ketchup', 'mayo', 'mayonnaise', 'relish', 'dressing', 'paste', 'olives', 'pickles', 'chickpeas', 'masala', 'sun dried tomatoes'] },
  { id: 'snacks', label: 'Snacks & breakfast', words: ['chips', 'cheezits', 'cheez its', 'crackers', 'thins', 'cookie', 'cookie dough', 'pretzel', 'popcorn', 'bar', 'candy', 'chocolate', 'cereal', 'granola', 'nuts', 'goldfish', 'triscuits', 'triscuts', 'snack', 'snack packs', 'croutons', 'bites'] },
  { id: 'frozen', label: 'Frozen', words: ['frozen', 'ice cream', 'ice cream sandwiches', 'waffle', 'toaster waffles', 'popsicle', 'sorbet', 'frozen dinners'] },
  { id: 'drinks', label: 'Drinks', words: ['juice', 'lemonade', 'coke', 'soda', 'seltzer', 'mt dew', 'sparkling water', 'tea', 'coffee', 'eggnog', 'beer', 'wine', 'chocolate milk', 'milk'] },
  { id: 'house', label: 'Around the house', words: ['foil', 'aluminum foil', 'saran wrap', 'plastic wrap', 'paper towels', 'toilet paper', 'tissues', 'soap', 'dish soap', 'toothpaste', 'detergent', 'dog food', 'dog treats', 'trash bags', 'sponges', 'napkins'] }
];
export const OTHER = { id: 'other', label: 'Everything else' };

/**
 * Which kind of food this is, by its name. The keyword nearest the END wins,
 * since the last word says what a thing is: "cheese tortellini" is pasta,
 * "hot dog buns" bread, "tomato sauce" a jar. A tie goes to the longer
 * keyword, so "peanut butter" is a jar and "ice cream" frozen.
 */
export function kindOf (name) {
  const text = norm(name);
  let best = null;
  for (const kind of KINDS) {
    for (const word of kind.words) {
      // Whole words only ("pear" is not in "pearls"), plurals allowed.
      const pattern = new RegExp(`(?:^| )${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:s|es)?(?= |$)`, 'g');
      let match;
      while ((match = pattern.exec(text))) {
        const end = match.index + match[0].length;
        if (!best || end > best.end || (end === best.end && word.length > best.length)) best = { kind, end, length: word.length };
      }
    }
  }
  return best ? best.kind : OTHER;
}

/** listRows, in groups by kind, in KINDS order; empty groups left out. */
export function groupRows (rows = []) {
  const order = [...KINDS, OTHER];
  return order
    .map((kind) => ({ id: kind.id, label: kind.label, rows: rows.filter((row) => kindOf(row.name).id === kind.id) }))
    .filter((group) => group.rows.length);
}

function norm (text) {
  return String(text || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
}
// "Lemons" finds "Lemon", "tomatoes" finds "Tomato", "eggs" finds "Eggs".
const singular = (text) => norm(text).split(' ').map((word) => (word.length > 3 && /(?:ch|sh|x|o)es$/.test(word) ? word.slice(0, -2) : word.length > 3 && /[^s]s$/.test(word) ? word.slice(0, -1) : word)).join(' ');

/** The catalog food this name means, or null. */
export function matchFood (name, catalog = {}) {
  const wanted = singular(name);
  if (!wanted) return null;
  return Object.values(catalog || {}).find((entry) => entry && entry.name && singular(entry.name) === wanted) || null;
}

/** Catalog foods whose name starts with (then contains) what is typed. */
export function suggestFoods (typed, catalog = {}, limit = 6) {
  const text = norm(typed);
  if (!text) return [];
  const names = [...new Set(Object.values(catalog || {}).map((entry) => entry?.name && String(entry.name).trim()).filter(Boolean))];
  const starts = names.filter((name) => norm(name).startsWith(text));
  const inside = names.filter((name) => !norm(name).startsWith(text) && norm(name).includes(text));
  return [...starts, ...inside].slice(0, limit);
}

const LEAD = /^(?:(?:ok(?:ay)?|hey|please|can you|could you|would you)\s+)*(?:add|put|get|buy|we need(?: more| some)?|we(?: are|re) out of|were out of|out of|need|i need|we(?: are|re) low on|low on)\s+/;
const TAIL = /\s+(?:to|on|onto)\s+(?:the|my|our)\s+(?:grocery |shopping )?list(?:\s+please)?$|\s+please$/;
const ARTICLE = /^(?:a|an|some|more|the|another)\s+/;

/** "Add eggs, milk and a lemon to the list" -> ['eggs', 'milk', 'lemon']. */
export function splitSpoken (text) {
  // As norm(), but the commas stay: they divide the foods.
  let said = String(text || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9, ]+/g, ' ').replace(/\s+/g, ' ').trim();
  said = said.replace(LEAD, '').replace(TAIL, '');
  const parts = said.split(/\s*(?:,|\band\b|\bplus\b|\balso\b)\s*/);
  const seen = new Set();
  const out = [];
  for (let part of parts) {
    part = part.replace(ARTICLE, '').replace(LEAD, '').replace(TAIL, '').trim();
    if (!part || seen.has(part)) continue;
    seen.add(part);
    out.push(part);
  }
  return out;
}

const titled = (text) => String(text).trim().replace(/\s+/g, ' ').replace(/^./, (c) => c.toUpperCase());

/**
 * The database update that puts one food on the list, as paths under the
 * hat: a new food joins the catalog; a food already on the list goes up by
 * one; anything else gets a new row shaped like the phone's quick add.
 * Returns { name, updates, row }.
 */
export function planAdd (name, { list = {}, catalog = {}, now = Date.now(), makeId = () => globalThis.crypto.randomUUID() } = {}) {
  const updates = {};
  let food = matchFood(name, catalog);
  if (!food) {
    food = { id: makeId(), name: titled(name), defaultUnits: '', defaultAisle: 0 };
    updates[`grocery-catalog/${food.id}`] = food;
  }
  const open = openRowForGrocery(list, food.id);
  let row;
  if (open) {
    row = { ...open, quantity: (Number(open.quantity) || 1) + 1, addedAt: now };
  } else {
    row = {
      id: makeId(),
      groceryId: food.id,
      quantity: 1,
      units: food.defaultUnits || '',
      aisle: food.defaultAisle || 0,
      location: food.defaultLocation || null,
      source: 'manual',
      purchased: false,
      addedAt: now,
      addedOn: 'wall'
    };
  }
  updates[`shopping-list/${row.id}`] = row;
  // The change log (store/changeLog.js).
  updates[`changes/${now.toString(36)}-w${Math.random().toString(36).slice(2, 7)}`] = { at: new Date(now).toISOString(), area: 'list', what: open ? 'changed' : 'added', food: String(food.name).slice(0, 80), by: 'wall', why: 'put on at the kitchen tablet', row: row.id, ...(open ? { detail: `how many: ${Number(open.quantity) || 1} to ${row.quantity}` } : {}) };
  return { name: food.name, updates, row, food };
}

/** "eggs", "eggs and milk", "eggs, milk and bread". */
export function sayList (names = []) {
  const items = names.map((name) => String(name).toLowerCase());
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}
