import { describe, it, expect } from 'vitest';
import { handAddNames, handAddPlan, handAddTimer, UNKNOWN_FOOD_DAYS } from '../../../src/store/fridge/handAdd';
import { topUpPlan } from '../../../src/store/fridge/inHouse';

const NOW = new Date('2026-12-09T12:00:00Z');
const inDays = (n) => new Date(NOW.getTime() + n * 24 * 60 * 60 * 1000).toISOString();

describe('handAddNames', () => {
  it('puts the cards first, then the catalog, one spelling per food', () => {
    const names = handAddNames({
      timers: { a: { title: 'Whole Milk' }, b: { title: 'whole milk' } },
      catalog: { g1: { name: 'Eggs' }, g2: { name: 'Whole Milk' }, g3: { name: '' } }
    });
    expect(names).toEqual(['Whole Milk', 'Eggs']);
  });

  it('copes with nothing loaded yet', () => {
    expect(handAddNames({ timers: null, catalog: null })).toEqual([]);
  });
});

describe('handAddPlan', () => {
  it('ignores an empty name', () => {
    expect(handAddPlan({ title: '   ' }, {}, NOW)).toBeNull();
  });

  it('uses what this house has learned about the food', () => {
    const plan = handAddPlan({ title: 'milk' }, {
      templates: { Milk: { title: 'Milk', days: 9, mean: 9, count: 3, anchor: 10 } }
    }, NOW);
    expect(plan).toMatchObject({ title: 'milk', days: 9, basis: 'yours', quantity: 1, shelfStable: false });
    expect(plan.expiryDate).toBe(inDays(9));
  });

  it('falls back to the catalog shelf life, then to a week', () => {
    const catalog = { g1: { name: 'Greek Yogurt', shelfLifeDays: 14 } };
    expect(handAddPlan({ title: 'greek yogurt' }, { catalog }, NOW)).toMatchObject({ title: 'Greek Yogurt', days: 14, basis: 'catalog' });
    expect(handAddPlan({ title: 'Dragonfruit' }, {}, NOW)).toMatchObject({ days: UNKNOWN_FOOD_DAYS, basis: 'guess' });
  });

  it('takes the card spelling, and says which card it will top up', () => {
    const plan = handAddPlan({ title: 'hot dog bun', count: 2 }, {
      timers: { t1: { title: 'Hot Dog Buns', quantity: 3, expiryDate: inDays(4) } },
      catalog: { g1: { name: 'Hot dog buns' } }
    }, NOW);
    expect(plan.title).toBe('Hot Dog Buns');
    expect(plan.quantity).toBe(2);
    expect(plan.existing).toEqual({ title: 'Hot Dog Buns', quantity: 3 });
  });

  it('marks a long-keeping food as pantry, unless the house taught it goes off', () => {
    const catalog = { g1: { name: 'Rice', shelfLifeDays: 700 } };
    expect(handAddPlan({ title: 'Rice' }, { catalog }, NOW).shelfStable).toBe(true);
    expect(handAddPlan({ title: 'Peas' }, { catalog: { g: { name: 'Peas', shelfLifeDays: 400 } }, templates: { Peas: { title: 'Peas', days: 400 } } }, NOW).shelfStable).toBe(false);
  });

  it('treats a nonsense count as one', () => {
    expect(handAddPlan({ title: 'Eggs', count: '' }, {}, NOW).quantity).toBe(1);
    expect(handAddPlan({ title: 'Eggs', count: -2 }, {}, NOW).quantity).toBe(1);
    expect(handAddPlan({ title: 'Eggs', count: '0.5' }, {}, NOW).quantity).toBe(0.5);
  });
});

describe('handAddTimer', () => {
  it('leaves quantity off at one and carries pantry', () => {
    expect(handAddTimer({ title: 'Eggs', expiryDate: 'x', quantity: 1, shelfStable: false })).toEqual({ title: 'Eggs', expiryDate: 'x' });
    expect(handAddTimer({ title: 'Rice', expiryDate: 'x', quantity: 2, shelfStable: true })).toEqual({ title: 'Rice', expiryDate: 'x', quantity: 2, shelfStable: true });
  });

  it('tops up the existing card rather than making a second one', () => {
    const timers = { t1: { title: 'Milk', expiryDate: inDays(3) } };
    const plan = handAddPlan({ title: 'milk', count: 1 }, { timers }, NOW);
    const top = topUpPlan(handAddTimer(plan), timers, NOW);
    expect(top).toMatchObject({ id: 't1', changes: { quantity: 2 } });
  });
});
