import { describe, expect, it, vi } from 'vitest';
import { askContext, timersForAsk } from '@/kitchen/ask.js';
import { createTimer } from '@/kitchen/timers.js';

vi.mock('@/kitchen/db.js', () => ({ authToken: async () => null, dbPost: async () => null }));

// The report: "the timer went off, do I turn off the heat or what" reached the
// helper with no timer in sight, because starting step 2's timer had already
// moved the screen to step 3. The helper is now told what each timer is doing.
describe('timersForAsk', () => {
  const start = 1_000_000;
  const simmer = createTimer({ label: 'Simmer', seconds: 600, stepIndex: 1 }, start);

  it('says a running timer, its step and what is left', () => {
    expect(timersForAsk([simmer], start + 4 * 60000)).toEqual(['Simmer, for step 2: running, 6 min left']);
  });

  it('says a finished timer is ringing', () => {
    expect(timersForAsk([simmer], start + 11 * 60000)).toEqual(['Simmer, for step 2: finished 1 min ago and is ringing until dismissed']);
  });

  it('leaves out a dismissed timer', () => {
    expect(timersForAsk([{ ...simmer, dismissed: true }], start)).toEqual([]);
  });

  it('rides along in the ask context', () => {
    const dinner = { name: 'Grilled Cheese and Tomato Soup', steps: [{ title: 'A', text: 'a' }, { title: 'B', text: 'b', timer: { minutes: 10, label: 'Simmer' } }, { title: 'C', text: 'c' }], gather: [] };
    const context = askContext(dinner, 'steps', 2, [simmer], start + 10 * 60000 + 5000);
    expect(context.stepIndex).toBe(2);
    expect(context.timers).toEqual(['Simmer, for step 2: finished under a minute ago and is ringing until dismissed']);
  });
});
