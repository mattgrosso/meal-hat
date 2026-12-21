import { describe, it, expect } from 'vitest';
import { listChanges, changeWrites, rowsAfter } from '@/store/changeLog.js';
import { shopPlanWrites } from '@/store/menu.js';

// Matt, 2026-12-21: "we should maintain a full log of everything that gets
// changed and why so that we can always troubleshoot."
const now = new Date('2026-12-21T15:00:00.000Z');
const catalog = { e: { id: 'e', name: 'Eggs' }, k: { id: 'k', name: 'Ketchup' } };
const before = {
  r1: { id: 'r1', groceryId: 'e', quantity: 1, purchased: false, menuStamp: 5, fromMenu: '1 dozen: shakshuka' },
  r2: { id: 'r2', groceryId: 'k', quantity: 1, purchased: true }
};

describe('the change log', () => {
  it('says what each write does to the list, by whom and why', () => {
    const entries = listChanges(before, {
      'shopping-list/r1': null,
      'shopping-list/r2/purchased': false,
      'shopping-list/r3': { id: 'r3', groceryId: 'k', quantity: 2, purchased: false },
      'grocery-catalog/e/skippedUntil': '2026-12-28'
    }, { catalog, by: 'talk', why: 'he said: "we have two cartons"', now });
    expect(entries.map((e) => [e.what, e.food, e.by])).toEqual([['removed', 'Eggs', 'talk'], ['unticked', 'Ketchup', 'talk'], ['added', 'Ketchup', 'talk']]);
    expect(entries[0]).toMatchObject({ at: '2026-12-21T15:00:00.000Z', area: 'list', row: 'r1', why: 'he said: "we have two cartons"', detail: 'it was on for: 1 dozen: shakshuka' });
  });

  it('knows a tick, a new count, and a bought row cleared the next day', () => {
    expect(listChanges(before, { 'shopping-list/r1': { ...before.r1, purchased: true } }, { catalog, now })[0]).toMatchObject({ what: 'ticked', food: 'Eggs', by: 'app' });
    expect(listChanges(before, { 'shopping-list/r1/quantity': 3 }, { catalog, now })[0]).toMatchObject({ what: 'changed', detail: 'how many: 1 to 3' });
    expect(listChanges(before, { 'shopping-list/r2': null }, { catalog, by: 'tidy', now })[0]).toMatchObject({ what: 'removed', why: 'bought on an earlier day' });
    expect(listChanges(before, { 'shopping-list/r1/aisle': 4 }, { catalog, now })).toEqual([]);
    expect(rowsAfter(before, { 'shopping-list/r1/quantity': 3 }).after.r1.quantity).toBe(3);
  });

  it('writes entries under changes/, in order', () => {
    const writes = changeWrites(listChanges(before, { 'shopping-list/r1': null, 'shopping-list/r2': null }, { catalog, now }), 1000);
    const keys = Object.keys(writes);
    expect(keys).toHaveLength(2);
    expect(keys.every((key) => key.startsWith('changes/'))).toBe(true);
    expect([...keys].sort()).toEqual(keys);
  });

  it('the plan logs each row it puts on and takes off, with the menu\'s own reason', () => {
    let n = 0;
    const menu = { madeAt: 9, buy: [{ name: 'Ketchup', amount: '1 bottle', why: 'hot dogs' }] };
    const { writes } = shopPlanWrites(menu, { catalog, shoppingList: before, newId: () => `new${++n}`, now: now.getTime() });
    const log = Object.entries(writes).filter(([path]) => path.startsWith('changes/')).map(([, entry]) => entry);
    expect(log.map((e) => [e.what, e.food, e.by, e.why])).toEqual([
      ['removed', 'Eggs', 'plan', 'not on the plan from the menu of 1970-01-01T00:00:00.009Z'],
      ['added', 'Ketchup', 'plan', '1 bottle: hot dogs']
    ]);
    expect(log[0].detail).toBe('it was on for: 1 dozen: shakshuka');
  });
});
