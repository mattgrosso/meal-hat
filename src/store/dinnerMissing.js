// What a menu dinner is short of, and putting that on the shopping list when
// someone asks ("Put what's missing on the list" on a dinner's page).
//
// A card that is used up is DELETED, so its name used to go with it and the
// dinner could only say it "needs 1 lb". Since 2026-12-29 the menu job keeps
// the card's title on each use (aws-lambda/menu.js checkMenu). A menu written
// before that, whose card is gone, cannot name the food: it is shown by its
// amount and left off the button (menus rewrite themselves after every
// read-out and receipt, so these age out within days).
//
// The rows are hand rows (no menuStamp, so "Plan the shop" never clears
// them), with the dinner as their reason (`fromMenu`, which the list shows
// under the row and the change log and the list conversation read).
// Pure: the store reads the list and catalog afresh and writes.

import { foodNamed } from './listTalk.js';

const list = (node) => (Array.isArray(node) ? node : Object.values(node || {})).filter(Boolean);
const clip = (text, n) => String(text || '').trim().slice(0, n);

/** Each use the dinner is short of: { cardId, name, amount } (name '' when nothing can name it). */
export function missingFor (dinner, timers = {}) {
  const lacking = new Set(list(dinner?.lacking));
  return list(dinner?.uses)
    .filter((use) => lacking.has(use.cardId))
    .map((use) => ({ cardId: use.cardId, name: clip(timers[use.cardId]?.title || use.title, 80), amount: clip(use.amount, 60) }));
}

/** The shopping-list and catalog writes for a dinner's missing foods; a food already waiting on the list is left alone. */
export function missingWrites (dinner, missing, { catalog = {}, shoppingList = {}, newId, now = Date.now() } = {}) {
  const writes = {};
  const added = [];
  const waiting = new Set(list(shoppingList).filter((row) => !row.purchased).map((row) => row.groceryId));
  const fresh = { ...catalog };
  for (const item of list(missing)) {
    if (!item.name) continue;
    let entry = foodNamed(fresh, item.name);
    if (!entry) {
      entry = { id: newId(), name: item.name, defaultUnits: '', defaultAisle: 0 };
      writes[`grocery-catalog/${entry.id}`] = entry;
      fresh[entry.id] = entry;
    }
    if (waiting.has(entry.id)) continue;
    waiting.add(entry.id);
    const id = newId();
    writes[`shopping-list/${id}`] = {
      id,
      groceryId: entry.id,
      quantity: 1,
      units: entry.defaultUnits || '',
      aisle: entry.defaultAisle || 0,
      location: entry.defaultLocation || null,
      source: 'manual',
      purchased: false,
      fromMenu: clip([item.amount, `for ${clip(dinner?.name, 80) || 'a dinner'}`].filter(Boolean).join(': '), 200),
      addedAt: now,
      addedOn: 'app'
    };
    added.push(entry.name);
  }
  return { writes, added };
}
