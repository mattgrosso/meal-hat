import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { PLACES, placeFor } from '../../src/utils/places.js';

// The four places (the revamp, 2026-12-16): the phone's tab bar and the Duo's
// side column are both drawn from this one list.
describe('the four places', () => {
  it('are tonight, shopping, the house and what we like, in that order', () => {
    expect(PLACES.map((p) => [p.id, p.to])).toEqual([['tonight', '/'], ['shopping', '/shopping-list'], ['house', '/fridge'], ['likes', '/likes']]);
  });
  it('know which place a screen belongs to', () => {
    expect(placeFor('/')).toBe('tonight');
    expect(placeFor('/dinner/d3')).toBe('tonight');
    expect(placeFor('/shopping-list')).toBe('shopping');
    expect(placeFor('/fridge')).toBe('house');
    expect(placeFor('/likes')).toBe('likes');
    expect(placeFor('/add-meal/abc')).toBe('likes');
    expect(placeFor('/meal-hats')).toBeNull();
    expect(placeFor('/login')).toBeNull();
  });
  it('every place has a band colour in the Duo column, and the old draw screens are gone from the router', () => {
    const shell = readFileSync(new URL('../../src/assets/scss/shell.css', import.meta.url), 'utf8');
    for (const place of PLACES) expect(shell).toContain(`.shell-band--${place.id} {`);
    const router = readFileSync(new URL('../../src/router/index.js', import.meta.url), 'utf8');
    expect(router).not.toMatch(/DrawMeals|ShowMeals|Home\.vue/);
    expect(router).toMatch(/path: '\/draw-meals', redirect: '\/'/);
  });
});
