import { describe, it, expect } from 'vitest';
import { tickWrites, untickWrites, tripOpen, tripWaiting, tripFoods, tripCountText, packagesFor, ASK_AFTER, NEW_TRIP_AFTER, FORGET_AFTER } from '../../src/store/shopTrip.js';
import { dueNotices } from '../../aws-lambda/push/plan.mjs';

// Matt, 2026-12-21: "a notification that comes back ... a few hours after
// I've stopped checking items off the list that asks me if I did in fact get
// the receipt if it hasn't seen the receipt yet ... but if I scan the
// receipt, then it doesn't bother."

const HOUR = 3600000;
const T = Date.UTC(2026, 11, 19, 15, 0); // 10 am Eastern, a Saturday
const row = (id, extra = {}) => ({ id, groceryId: `g-${id}`, quantity: 1, units: '', ...extra });
// Apply update()-style writes the way Firebase does.
const apply = (trip, writes) => {
  if (!writes) return trip;
  const next = JSON.parse(JSON.stringify(trip || {}));
  for (const [path, value] of Object.entries(writes)) {
    const parts = path.split('/');
    let node = next;
    for (const part of parts.slice(0, -1)) node = node[part] = node[part] || {};
    if (value === null) delete node[parts.at(-1)]; else node[parts.at(-1)] = value;
  }
  return next;
};
const shop = (...names) => names.reduce((trip, name, i) => apply(trip, tickWrites(trip, row(name), name, T + i * 60000)), null);

describe('the trip a tick builds', () => {
  it('starts with the first tick and grows with the rest', () => {
    const trip = shop('Milk', 'Eggs', 'Bread');
    expect(trip.firstTickAt).toBe(T);
    expect(trip.lastTickAt).toBe(T + 2 * 60000);
    expect(tripFoods(trip).map((f) => f.name)).toEqual(['Milk', 'Eggs', 'Bread']);
    expect(tripCountText(trip)).toBe('3 things');
  });
  it('an untick takes the row back out', () => {
    const trip = apply(shop('Milk', 'Eggs'), untickWrites(shop('Milk', 'Eggs'), 'Eggs'));
    expect(tripFoods(trip).map((f) => f.name)).toEqual(['Milk']);
    expect(untickWrites(trip, 'Nope')).toBeNull();
  });
  it('leaves creamery rows out: they have no receipt', () => {
    expect(tickWrites(null, row('Steak', { shop: 'creamery' }), 'Steak', T)).toBeNull();
  });
  it('a tick half a day later is a new shop', () => {
    const old = shop('Milk');
    const next = apply(old, tickWrites(old, row('Eggs'), 'Eggs', T + NEW_TRIP_AFTER));
    expect(next.firstTickAt).toBe(T + NEW_TRIP_AFTER);
    expect(tripFoods(next).map((f) => f.name)).toEqual(['Eggs']);
  });
  it('a settled shop is not reopened by the next tick', () => {
    const done = { ...shop('Milk'), done: 'added' };
    const next = apply(done, tickWrites(done, row('Eggs'), 'Eggs', T + HOUR));
    expect(next.done).toBeUndefined();
    expect(tripFoods(next).map((f) => f.name)).toEqual(['Eggs']);
  });
  it('a late tick just after the receipt was read is covered by it', () => {
    const scanned = { ...shop('Milk'), receiptAt: T + HOUR };
    expect(tickWrites(scanned, row('Eggs'), 'Eggs', T + 2 * HOUR)).toBeNull();
  });
  it('counts packages, and a weighed row as one', () => {
    expect(packagesFor(row('a', { quantity: 3 }))).toBe(3);
    expect(packagesFor(row('a', { quantity: 2, units: 'lbs' }))).toBe(1);
    expect(packagesFor(row('a', { quantity: 0 }))).toBe(1);
    expect(packagesFor(row('a', { quantity: 2, units: 'Bottle' }))).toBe(2);
  });
  it('two rows for one food fold into one, counts summed', () => {
    const trip = apply(shop('Milk'), tickWrites(shop('Milk'), row('Milk2', { quantity: 2 }), 'milk', T + 60000));
    expect(tripFoods(trip)).toEqual([{ name: 'Milk', count: 3 }]);
  });
});

describe('when to ask', () => {
  const trip = shop('Milk', 'Eggs');
  const last = trip.lastTickAt;
  it('only after three quiet hours', () => {
    expect(tripWaiting(trip, last + ASK_AFTER - 1)).toBe(false);
    expect(tripWaiting(trip, last + ASK_AFTER)).toBe(true);
  });
  it('never once a receipt has been read since the first tick', () => {
    expect(tripOpen({ ...trip, receiptAt: T + HOUR })).toBe(false);
    expect(tripWaiting({ ...trip, receiptAt: T + HOUR }, last + 4 * HOUR)).toBe(false);
  });
  it('an older receipt does not count', () => {
    expect(tripWaiting({ ...trip, receiptAt: T - HOUR }, last + 4 * HOUR)).toBe(true);
  });
  it('not once he has answered, and not about a long-gone shop', () => {
    expect(tripWaiting({ ...trip, done: 'declined' }, last + 4 * HOUR)).toBe(false);
    expect(tripWaiting(trip, last + FORGET_AFTER)).toBe(false);
  });
});

describe('the notice', () => {
  const trip = shop('Milk', 'Eggs');
  const notices = (now, state = {}, t = trip) => dueNotices({ trip: t, state, now: new Date(now) });
  it('asks once, three hours after the last tick', () => {
    expect(notices(trip.lastTickAt + 2 * HOUR).notices).toEqual([]);
    const first = notices(trip.lastTickAt + 3 * HOUR);
    expect(first.notices).toEqual([{ kind: 'shop', title: 'Did you get a receipt?', body: 'You ticked 2 things. Scan the receipt, or tap to put them in the house.', path: '/shopping-list?trip=1', badge: 1 }]);
    expect(notices(trip.lastTickAt + 4 * HOUR, first.state).notices).toEqual([]);
  });
  it('stays quiet when the receipt came in', () => {
    expect(notices(trip.lastTickAt + 3 * HOUR, {}, { ...trip, receiptAt: T + HOUR }).notices).toEqual([]);
  });
  it('waits for the morning rather than ask in the night', () => {
    const evening = { ...trip, lastTickAt: Date.UTC(2026, 11, 20, 0, 30) }; // 7:30 pm Eastern
    expect(notices(evening.lastTickAt + 3 * HOUR, {}, evening).notices).toEqual([]); // 10:30 pm
    expect(notices(Date.UTC(2026, 11, 20, 14, 15), {}, evening).notices).toHaveLength(1); // 9:15 am
  });
});
