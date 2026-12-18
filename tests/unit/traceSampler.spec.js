import { describe, it, expect } from 'vitest';
import { traceSampler, TRACE_RATE } from '../../src/utils/traceSampler.js';

// The kitchen wall's three-minute refresh reads several small nodes at once,
// which Sentry kept flagging as N+1. The kitchen sends no traces; everywhere
// else still does, so the detector keeps auditing the rest of the app.
describe('traceSampler', () => {
  it('never traces the kitchen, by route name or by the address', () => {
    expect(traceSampler({ name: '/kitchen' }, '')).toBe(0);
    expect(traceSampler({ name: '/' }, '#/kitchen?kd=abc')).toBe(0);
    expect(traceSampler({}, '#/kitchen')).toBe(0);
  });

  it('traces every other screen at the usual rate', () => {
    expect(traceSampler({ name: '/' }, '#/')).toBe(TRACE_RATE);
    expect(traceSampler({ name: '/shopping-list' }, '#/shopping-list')).toBe(TRACE_RATE);
    expect(traceSampler({ name: '/kitchenette' }, '#/kitchenette')).toBe(TRACE_RATE);
  });
});
