import { describe, it, expect } from 'vitest';
import { houseTally, mealNeeds, runway, runwayWords } from '../../src/store/runway.js';

// Matt, 2026-12-16: "a quick way for me to see how long of a runway we have
// before I need to go shopping."

const NOW = new Date(2026, 11, 16, 13, 0);
const inDays = (n) => new Date(NOW.getTime() + n * 86400000).toISOString();

const catalog = {
  shells: { id: 'shells', name: 'Shells' },
  cheddar: { id: 'cheddar', name: 'Cheddar Cheese', packageSize: 2 },
  mozz: { id: 'mozz', name: 'Mozzarella', packageSize: 4 },
  ziti: { id: 'ziti', name: 'Ziti' },
  sauce: { id: 'sauce', name: 'Tomato Sauce', packageSize: 28 },
  ricotta: { id: 'ricotta', name: 'Ricotta', packageSize: 15 },
  milk: { id: 'milk', name: 'Milk', staple: true }
};
const meals = {
  shellsMeal: { id: 'shellsMeal', name: 'Shells and Cheese', ingredients: [{ groceryItemId: 'shells', quantity: 1 }, { groceryItemId: 'cheddar', quantity: 3 }] },
  ziti: { id: 'ziti', name: 'Baked ziti', ingredients: [{ groceryItemId: 'ziti', quantity: 1 }, { groceryItemId: 'mozz', quantity: 2 }, { groceryItemId: 'ricotta', quantity: 13 }, { groceryItemId: 'sauce', quantity: 28 }] },
  pizza: { id: 'pizza', name: 'Homemade Pizza', ingredients: [{ groceryItemId: 'mozz', quantity: 3 }, { groceryItemId: 'sauce', quantity: 14 }] },
  order: { id: 'order', name: 'Order Pizza', ingredients: [] }
};
const timers = {
  a: { title: 'Shells', expiryDate: inDays(300) },
  b: { title: 'Cheddar Cheese', expiryDate: inDays(20), quantity: 2 },
  c: { title: 'Mozzarella', expiryDate: inDays(6) },
  d: { title: 'Ziti', expiryDate: inDays(300) },
  e: { title: 'Tomato Sauce', expiryDate: inDays(300), quantity: 2 },
  f: { title: 'Ricotta', expiryDate: inDays(-3) } // gone off: not in the house
};

describe('what is in the house', () => {
  it('counts packages across live cards and drops the expired', () => {
    const tally = houseTally(timers, NOW);
    expect(tally['cheddar cheese']).toMatchObject({ packages: 2, daysLeft: 20 });
    expect(tally.mozzarella.packages).toBe(1);
    expect(tally.ricotta).toBeUndefined();
  });
  it('turns a recipe amount into packages; no package size means one whole package', () => {
    expect(mealNeeds(meals.shellsMeal, catalog).map(({ name, packages }) => [name, packages])).toEqual([['Shells', 1], ['Cheddar Cheese', 1.5]]);
  });
});

describe('the runway', () => {
  it('counts the dinners the house can make, spending each package once', () => {
    const out = runway({ meals, catalog, timers, now: NOW });
    // Pizza takes 3 of the 4 cups of mozzarella; ziti is short of ricotta anyway.
    expect(out.dinners.map((d) => d.name)).toEqual(['Homemade Pizza', 'Shells and Cheese']);
    expect(out.coversThrough).toBe('2026-12-17');
    expect(out.shopBy).toBe('2026-12-18');
    expect(out.because).toBe('dinners');
    expect(out.daysLeft).toBe(2);
  });
  it('says which meals are one food away', () => {
    const out = runway({ meals: { ziti: meals.ziti }, catalog, timers, now: NOW });
    expect(out.dinners).toEqual([]);
    expect(out.short).toEqual([{ mealId: 'ziti', name: 'Baked ziti', missing: 'Ricotta', inPool: false }]);
    expect(out.because).toBe('now');
    expect(runwayWords(out)).toEqual({ headline: 'No full dinners in the house.', shop: 'Shop today.', sooner: '' });
  });
  it('counts the meals already drawn first, so a shared food goes to them', () => {
    // One bag of mozzarella: without a plan pizza gets it (it sorts first); drawn, ziti does.
    const stocked = { ...timers, f: { title: 'Ricotta', expiryDate: inDays(5) } };
    const drawn = { r: { mealId: 'ziti', assignedDate: '2026-12-18' } };
    const out = runway({ meals, catalog, timers: stocked, drawn, now: NOW });
    expect(out.dinners[0]).toEqual({ mealId: 'ziti', name: 'Baked ziti', inPool: true });
    expect(out.dinners.map((d) => d.name)).not.toContain('Homemade Pizza');
    expect(out.short.find((s) => s.name === 'Homemade Pizza').missing).toBe('Mozzarella');
  });
  it('lists a regular that runs out before the dinners do, without moving the shop day', () => {
    // Two counts a week apart: 4 then 2, so about half a week is left.
    const usageLog = { milk: { '2026-12-08': { count: 4 }, '2026-12-15': { count: 2 } } };
    const out = runway({ meals, catalog, timers, usageLog, now: NOW });
    expect(out.runningOut[0].name).toBe('Milk');
    expect(out.shopBy).toBe('2026-12-18');
    expect(out.because).toBe('dinners');
    const words = runwayWords(out);
    expect(words.headline).toBe('2 dinners in the house, through tomorrow.');
    expect(words.shop).toBe('Shop by Friday.');
    if (out.firstRegular) expect(words.sooner).toMatch(/^Milk runs out /);
  });
  it('believes the fridge over the arithmetic: a regular "out already" that is in the house is not listed', () => {
    const usageLog = { milk: { '2026-11-01': { count: 4 }, '2026-11-08': { count: 1 } } };
    const without = runway({ meals, catalog, timers, usageLog, now: NOW });
    const withMilk = runway({ meals, catalog, timers: { ...timers, m: { title: 'Milk', expiryDate: inDays(5) } }, usageLog, now: NOW });
    expect(withMilk.runningOut.find((r) => r.name === 'Milk')).toBeUndefined();
    expect(without.runningOut.length).toBeGreaterThanOrEqual(withMilk.runningOut.length);
  });
  it('spends a package by the cup, not whole: one bag of mozzarella covers two meals that share it', () => {
    const two = {
      a: { id: 'a', name: 'A', ingredients: [{ groceryItemId: 'mozz', quantity: 2 }] },
      b: { id: 'b', name: 'B', ingredients: [{ groceryItemId: 'mozz', quantity: 2 }] },
      c: { id: 'c', name: 'C', ingredients: [{ groceryItemId: 'mozz', quantity: 2 }] }
    };
    const out = runway({ meals: two, catalog, timers: { c: timers.c }, now: NOW });
    expect(out.dinners.map((d) => d.name)).toEqual(['A', 'B']);
    expect(out.short).toEqual([{ mealId: 'c', name: 'C', missing: 'Mozzarella', inPool: false }]);
  });
  it('never counts a meal with no ingredients', () => {
    expect(runway({ meals: { order: meals.order }, catalog, timers, now: NOW }).dinners).toEqual([]);
  });
});
