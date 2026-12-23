import { describe, it, expect } from 'vitest';
import { keeperMeal, howFromSteps } from '@/store/keeperMeal.js';

const timers = { c1: { title: 'Cavatappi' }, c2: { title: 'Asparagus' }, c3: { title: 'Something odd' } };
const catalog = { g1: { name: 'cavatappi' }, g2: { name: 'Asparagus' } };
const dinner = { mealId: 'menu-1-d3', name: 'Pesto Pasta with Asparagus', kind: 'twist', uses: [{ cardId: 'c1' }, { cardId: 'c2' }, { cardId: 'c3' }], steps: [{ title: 'Boil', text: 'Boil the water.' }, { title: 'Toss', text: 'Toss with pesto.' }], finish: 'Parmesan on top.' };

describe('keeperMeal', () => {
  it('turns a "Yes, again" into one of their dinners, foods matched to the catalog and steps as how', () => {
    const meal = keeperMeal({ dinner, verdict: 'again', timers, catalog, meals: {}, now: 5 });
    expect(meal.name).toBe('Pesto Pasta with Asparagus');
    expect(meal.ingredients).toEqual([{ groceryItemId: 'g1', quantity: 1 }, { groceryItemId: 'g2', quantity: 1 }]);
    expect(meal.how).toBe('Boil the water. Toss with pesto. Parmesan on top.');
    expect(meal.fromMenu).toBe('menu-1-d3');
    expect(meal.id).toMatch(/^5-menu-1-d3$/);
  });
  it('adds nothing for "Not for us", for their own dinner as made, or for a name already there', () => {
    expect(keeperMeal({ dinner, verdict: 'no', timers, catalog })).toBeNull();
    expect(keeperMeal({ dinner: { ...dinner, kind: 'standby' }, verdict: 'again', timers, catalog })).toBeNull();
    expect(keeperMeal({ dinner, verdict: 'again', timers, catalog, meals: { a: { name: 'pesto pasta with asparagus ' } } })).toBeNull();
    expect(keeperMeal({ dinner, verdict: 'again', timers, catalog, meals: [{ name: 'Other', fromMenu: 'menu-1-d3' }] })).toBeNull();
  });
  it('has no how without steps', () => {
    expect(howFromSteps([])).toBeNull();
  });
});
