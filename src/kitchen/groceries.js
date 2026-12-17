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

const norm = (text) => String(text || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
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
  return { name: food.name, updates, row, food };
}

/** "eggs", "eggs and milk", "eggs, milk and bread". */
export function sayList (names = []) {
  const items = names.map((name) => String(name).toLowerCase());
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}
