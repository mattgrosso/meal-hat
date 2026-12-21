import { describe, it, expect } from 'vitest';
import { wallScreen, listRows, matchFood, suggestFoods, splitSpoken, planAdd, sayList } from '@/kitchen/groceries.js';

const at = (h, m) => new Date(2026, 11, 17, h, m);
const catalog = {
  g1: { id: 'g1', name: 'Eggs', defaultUnits: '', defaultAisle: 3 },
  g2: { id: 'g2', name: 'Lemon', defaultUnits: 'lemon', defaultAisle: 1.5, defaultLocation: 'upstairs' },
  g3: { id: 'g3', name: 'Tomato', defaultUnits: '', defaultAisle: 1 },
  g4: { id: 'g4', name: 'Hot Dog Buns', defaultUnits: 'buns', defaultAisle: 28 },
  g5: { id: 'g5', name: 'Cheezits', defaultUnits: 'Box', defaultAisle: 6 }
};

describe('the kitchen wall grocery list', () => {
  it('shows the list all day and dinner from 4:30 to 8:30 pm', () => {
    expect(wallScreen(at(7, 0))).toBe('list');
    expect(wallScreen(at(16, 29))).toBe('list');
    expect(wallScreen(at(16, 30))).toBe('dinner');
    expect(wallScreen(at(20, 29))).toBe('dinner');
    expect(wallScreen(at(20, 30))).toBe('list');
    expect(wallScreen(at(2, 0))).toBe('list');
  });

  it('lists what is still to buy, A to Z, with the catalog name and fresh adds marked', () => {
    const now = at(12, 0).getTime();
    const rows = listRows({
      a: { id: 'a', groceryId: 'g4', quantity: 1, purchased: false },
      b: { id: 'b', groceryId: 'g1', quantity: 2, purchased: false, addedAt: now - 1000 },
      c: { id: 'c', groceryId: 'g2', quantity: 1, purchased: true },
      d: { id: 'd', groceryId: 'gone', name: 'apples', quantity: 1, addedAt: now - 2 * 86400000 }
    }, catalog, now);
    expect(rows.map((r) => r.name)).toEqual(['apples', 'Eggs', 'Hot Dog Buns']);
    expect(rows.find((r) => r.name === 'Eggs')).toMatchObject({ quantity: 2, fresh: true });
    expect(rows.find((r) => r.name === 'apples').fresh).toBe(false);
  });

  it('finds a food by name, plural or not', () => {
    expect(matchFood('eggs', catalog)?.id).toBe('g1');
    expect(matchFood('lemons', catalog)?.id).toBe('g2');
    expect(matchFood('Tomatoes', catalog)?.id).toBe('g3');
    expect(matchFood('hot dog bun', catalog)?.id).toBe('g4');
    expect(matchFood('cheezits', catalog)?.id).toBe('g5');
    expect(matchFood('milk', catalog)).toBeNull();
  });

  it('suggests foods that start with, then contain, what is typed', () => {
    expect(suggestFoods('ch', catalog)).toEqual(['Cheezits']);
    expect(suggestFoods('dog', catalog)).toEqual(['Hot Dog Buns']);
    expect(suggestFoods('', catalog)).toEqual([]);
  });

  it('pulls the foods out of what was said', () => {
    expect(splitSpoken('Add eggs, milk and a lemon to the list')).toEqual(['eggs', 'milk', 'lemon']);
    expect(splitSpoken("we're out of hot dog buns")).toEqual(['hot dog buns']);
    expect(splitSpoken('we need more cheezits please')).toEqual(['cheezits']);
    expect(splitSpoken('bananas')).toEqual(['bananas']);
    expect(splitSpoken('')).toEqual([]);
  });

  it('adds a known food as a new row shaped like the phone\'s', () => {
    const ids = ['row1'];
    const plan = planAdd('lemons', { list: {}, catalog, now: 5, makeId: () => ids.shift() });
    expect(plan.name).toBe('Lemon');
    const logged = Object.entries(plan.updates).filter(([path]) => path.startsWith('changes/'));
    expect(Object.fromEntries(Object.entries(plan.updates).filter(([path]) => !path.startsWith('changes/')))).toEqual({
      'shopping-list/row1': { id: 'row1', groceryId: 'g2', quantity: 1, units: 'lemon', aisle: 1.5, location: 'upstairs', source: 'manual', purchased: false, addedAt: 5, addedOn: 'wall' }
    });
    // And the change log hears about it (store/changeLog.js).
    expect(logged).toHaveLength(1);
    expect(logged[0][1]).toMatchObject({ area: 'list', what: 'added', food: 'Lemon', by: 'wall', row: 'row1' });
  });

  it('tops up a food already waiting on the list, never a bought one', () => {
    const list = {
      r0: { id: 'r0', groceryId: 'g1', quantity: 1, purchased: true },
      r1: { id: 'r1', groceryId: 'g1', quantity: 2, purchased: false, source: 'stock' }
    };
    const plan = planAdd('eggs', { list, catalog, now: 9 });
    expect(Object.keys(plan.updates).filter((path) => !path.startsWith('changes/'))).toEqual(['shopping-list/r1']);
    expect(Object.values(plan.updates).find((value) => value.area === 'list')).toMatchObject({ what: 'changed', detail: 'how many: 2 to 3' });
    expect(plan.updates['shopping-list/r1']).toMatchObject({ quantity: 3, source: 'stock', addedAt: 9 });
  });

  it('puts a food nobody has bought before in the catalog too', () => {
    const ids = ['food1', 'row1'];
    const plan = planAdd('oat milk', { list: {}, catalog, now: 1, makeId: () => ids.shift() });
    expect(plan.updates['grocery-catalog/food1']).toEqual({ id: 'food1', name: 'Oat milk', defaultUnits: '', defaultAisle: 0 });
    expect(plan.updates['shopping-list/row1']).toMatchObject({ groceryId: 'food1', quantity: 1, source: 'manual' });
  });

  it('says what it added the way a person would', () => {
    expect(sayList(['Eggs'])).toBe('eggs');
    expect(sayList(['Eggs', 'Milk'])).toBe('eggs and milk');
    expect(sayList(['Eggs', 'Milk', 'Lemon'])).toBe('eggs, milk and lemon');
  });
});

describe('the wall list by kind of food', async () => {
  const { kindOf, groupRows } = await import('@/kitchen/groceries.js');
  it('sorts the house\'s real list into kinds', () => {
    const kinds = {
      produce: ['Avocado', 'Garlic', 'Lemon', 'Lettuce', 'Cherry Tomatoes'],
      dairy: ['American Cheese Slices', 'Cheddar Cheese', 'Eggs', 'Mozzarella', 'Ricotta', 'Shredded cheddar'],
      bread: ['Flour tortillas', 'Hamburger Buns', 'Hot Dog Buns', 'Sandwich Bread', 'Tortilla', 'Whole Grain Bread'],
      protein: ['Italian sausage and veggie sausage', 'Veggie patties', 'Chicken Patties'],
      pasta: ['Shells', 'Spaghetti', 'Tortellini', 'Cheese tortellini'],
      jars: ['Black beans', 'Nutella', 'Refried Beans'],
      snacks: ['Cheezits', 'Wheat thins', 'Chips']
    };
    for (const [kind, names] of Object.entries(kinds)) {
      for (const name of names) expect([name, kindOf(name).id]).toEqual([name, kind]);
    }
    // Misfiles caught on the whole catalog, 2026-12-17.
    expect(kindOf('Mozzarella Pearls').id).toBe('dairy');
    expect(kindOf('Saran Wrap').id).toBe('house');
    expect(kindOf('Green Beans').id).toBe('produce');
    expect(kindOf('Peanut Butter').id).toBe('jars');
    expect(kindOf('Milk').id).toBe('dairy');
    expect(kindOf('Chocolate Milk').id).toBe('drinks');
    expect(kindOf('Kraft Mac and cheese').id).toBe('pasta');
    expect(kindOf('Paper towels').id).toBe('house');
    expect(kindOf('Leftover pizza').id).toBe('other');
  });
  it('groups in a fixed order and leaves out empty kinds', () => {
    const groups = groupRows([{ id: 1, name: 'Wheat thins' }, { id: 2, name: 'Eggs' }, { id: 3, name: 'Foil' }]);
    expect(groups.map((g) => g.id)).toEqual(['dairy', 'snacks', 'house']);
  });
});
