import { describe, it, expect } from 'vitest';
import { askDue, cookingRightNow, dinnerOf, nowRecord, progressOf, progressText, unfinished } from '../../src/store/cookingNow.js';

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
