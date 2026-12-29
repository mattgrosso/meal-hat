import { describe, it, expect } from 'vitest';
import { missingFor, missingWrites } from '../../src/store/dinnerMissing.js';

const dinner = {
  name: 'Pesto Pasta',
  lacking: ['pasta', 'old'],
  uses: [
    { cardId: 'pesto', title: 'Pesto', amount: 'half a jar', packages: 0.5 },
    { cardId: 'pasta', title: 'Cavatappi', amount: '1 lb', packages: 1 },
    { cardId: 'old', amount: '2 cups', packages: 1 }
  ]
};

describe('what a dinner is short of', () => {
  it('names the short foods from the card, else the name the menu kept, else nothing', () => {
    expect(missingFor(dinner, { pesto: { title: 'Pesto' } })).toEqual([
      { cardId: 'pasta', name: 'Cavatappi', amount: '1 lb' },
      { cardId: 'old', name: '', amount: '2 cups' }
    ]);
  });

  it('puts them on as hand rows for this dinner, matching the catalog and skipping what already waits', () => {
    let n = 0;
    const newId = () => `id${++n}`;
    const catalog = { g1: { id: 'g1', name: 'Cavatappi', defaultUnits: 'box' } };
    const missing = [{ name: 'Cavatappi', amount: '1 lb' }, { name: 'Zucchini', amount: '1' }, { name: '', amount: '2 cups' }];
    const { writes, added } = missingWrites(dinner, missing, { catalog, shoppingList: {}, newId, now: 5 });
    expect(added).toEqual(['Cavatappi', 'Zucchini']);
    expect(writes['shopping-list/id1']).toMatchObject({ groceryId: 'g1', units: 'box', source: 'manual', purchased: false, fromMenu: '1 lb: for Pesto Pasta', addedOn: 'app', addedAt: 5 });
    expect(writes['shopping-list/id1'].menuStamp).toBeUndefined();
    expect(writes['grocery-catalog/id2']).toMatchObject({ name: 'Zucchini' });
    expect(writes['shopping-list/id3']).toMatchObject({ groceryId: 'id2', fromMenu: '1: for Pesto Pasta' });

    const again = missingWrites(dinner, missing, { catalog, shoppingList: { r: { groceryId: 'g1', purchased: false } }, newId });
    expect(again.added).toEqual(['Zucchini']);
  });
});
