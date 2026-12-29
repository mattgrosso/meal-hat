import { describe, it, expect } from 'vitest';
import { askDue, cookingRightNow, differentlySaid, dinnerOf, nightOf, nowRecord, progressOf, progressText, reviewAskDue, reviewOf, reviewWaiting, unfinished } from '../../src/store/cookingNow.js';

// Matt, 2026-12-22: his daughter cooked from the kitchen screens and nobody
// tapped Finished, "and I don't see an easy way to do it".
const H = 60 * 60 * 1000;
const dinner = { mealId: 'menu-1-d1', name: 'Grilled Cheese and Soup', minutes: 20, kind: 'standby', steps: [{}, {}, {}, {}], uses: [{ cardId: 'bread', amount: '4 slices', packages: 0.2, extra: 'x' }] };

describe('the dinner in progress', () => {
  it('keeps what is needed to log it later, even after the menu changes', () => {
    const record = nowRecord({ dinner, startedAt: 1000, phase: 'steps', step: 2, at: 5000 });
    expect(record).toMatchObject({ mealId: 'menu-1-d1', name: 'Grilled Cheese and Soup', steps: 4, step: 2, phase: 'steps', startedAt: 1000, at: 5000 });
    expect(record.uses).toEqual([{ cardId: 'bread', amount: '4 slices', packages: 0.2 }]);
    expect(dinnerOf(record)).toMatchObject({ mealId: 'menu-1-d1', uses: record.uses });
  });
  it('knows how far it got', () => {
    expect(progressOf(nowRecord({ dinner, startedAt: 1, phase: 'gather' }))).toBe(0);
    expect(progressOf(nowRecord({ dinner, startedAt: 1, phase: 'steps', step: 2 }))).toBe(0.75);
    expect(progressOf(nowRecord({ dinner, startedAt: 1, phase: 'done', step: 3 }))).toBe(1);
    expect(progressText(nowRecord({ dinner, startedAt: 1, phase: 'steps', step: 1 }))).toBe('got to step 2 of 4');
    expect(progressText(nowRecord({ dinner, startedAt: 1, phase: 'done', step: 3 }))).toBe('went through every step');
  });
  it('is waiting until something is logged after it started, and for three days at most', () => {
    const record = nowRecord({ dinner, startedAt: 10 * H, phase: 'steps', step: 3, at: 10.5 * H });
    expect(unfinished(record, {}, 12 * H)).toBe(record);
    expect(unfinished(record, { a: { finishedAt: 11 * H } }, 12 * H)).toBeNull();
    expect(unfinished(record, { a: { finishedAt: 9 * H } }, 12 * H)).toBe(record);
    expect(unfinished(record, {}, 90 * H)).toBeNull();
    expect(unfinished(null)).toBeNull();
  });
  it('is being cooked right now only with a recent step', () => {
    const record = nowRecord({ dinner, startedAt: 0, phase: 'steps', step: 1, at: H });
    expect(cookingRightNow(record, H + 5 * 60000)).toBe(true);
    expect(cookingRightNow(record, 2 * H)).toBe(false);
    expect(cookingRightNow({ ...record, phase: 'done' }, H + 1000)).toBe(false);
  });
  it('asks how it was an hour after most of the steps', () => {
    const record = nowRecord({ dinner, startedAt: 0, phase: 'steps', step: 2, at: H });
    expect(askDue(record, {}, 1.5 * H)).toBe(false);
    expect(askDue(record, {}, 2.1 * H)).toBe(true);
    expect(askDue({ ...record, step: 0 }, {}, 2.1 * H)).toBe(false);
    expect(askDue(record, {}, 30 * H)).toBe(false);
  });
});

describe('how was it, after a dinner was finished', () => {
  const H = 3600000;
  const now = 100 * H;
  const log = {
    old: { menu: true, name: 'Pesto Pasta', finishedAt: now - 30 * H },
    soup: { menu: true, name: 'Tortellini Soup', startedAt: now - 3 * H, finishedAt: now - 2 * H, reviews: { wall: { liked: 'yes', at: 1 } } },
    pizza: { offMenu: true, name: 'Pizza', finishedAt: now - H }
  };
  it('keeps only a like or a note', () => {
    expect(reviewOf({ liked: 'yes', comment: '  more garlic ' }, 5)).toEqual({ liked: 'yes', comment: 'more garlic', at: 5 });
    expect(reviewOf({ liked: 'maybe' })).toBeNull();
    expect(reviewOf({ comment: 'x'.repeat(900) }, 1).comment).toHaveLength(500);
  });
  it('offers the newest finished dinner to whoever has not had their say', () => {
    expect(reviewWaiting(log, 'matt', now)).toMatchObject({ id: 'soup', name: 'Tortellini Soup' });
    expect(reviewWaiting(log, 'wall', now)).toBeNull(); // the older one is past 20 hours
    expect(reviewAskDue(log, now)).toMatchObject({ id: 'soup' });
    expect(reviewAskDue(log, now - 1.5 * H)).toBeNull(); // not an hour yet
  });
});

// Carrie, 2026-12-29: the menu's grilled cheese and soup, made with Swiss and
// ham and no soup. "We made it differently" tells the reader both.
describe('we made it differently', () => {
  const record = { mealId: 'm1', name: 'Grilled Cheese and Tomato Soup', startedAt: 1000, at: 5000, uses: [{ cardId: 'c1', amount: '4 slices' }, { cardId: 'c2', amount: '1 can' }, { cardId: 'gone' }] };
  const timers = { c1: { title: 'Sourdough' }, c2: { title: 'Tomato soup' } };
  it('sends the dinner they started, what it meant to use, and their words', () => {
    const said = differentlySaid(record, timers, 'Swiss on the sourdough, ham in one, no soup');
    expect(said).toContain('"Grilled Cheese and Tomato Soup"');
    expect(said).toContain('Sourdough (4 slices), Tomato soup (1 can)');
    expect(said.endsWith('What they made: Swiss on the sourdough, ham in one, no soup')).toBe(true);
  });
  it('keeps their words whole and fits the reader', () => {
    const many = { ...record, uses: Array.from({ length: 60 }, (_, i) => ({ cardId: `k${i}`, amount: 'some' })) };
    const lots = Object.fromEntries(many.uses.map((u) => [u.cardId, { title: `A long food name ${u.cardId}` }]));
    const words = 'x'.repeat(300);
    const said = differentlySaid(many, lots, words);
    expect(said.length).toBeLessThanOrEqual(600);
    expect(said.endsWith(words)).toBe(true);
  });
  it('dates it to the night of the last step', () => {
    const day = (d) => d.toISOString().slice(0, 10);
    expect(nightOf({ startedAt: Date.UTC(2026, 11, 28, 22), at: Date.UTC(2026, 11, 28, 23) }, day)).toBe('2026-12-28');
  });
});
