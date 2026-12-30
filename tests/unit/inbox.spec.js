import { describe, it, expect } from 'vitest';
import { inboxEntry, inboxPrune, liveEntries, noticePath, noticeWhat, actionLabel } from '../../src/store/inbox.js';
import { dueNotices, dayEndsAt, cookedOn } from '../../aws-lambda/push/plan.mjs';

// Matt, 2026-12-30: a red dot on the app, and once it was open nothing said
// what it had been for. Each notice is kept for the app's strip.
const NOW = Date.parse('2026-12-30T21:45:00Z'); // 4:45 pm in DC

describe('inbox', () => {
  it('keeps tonight\'s dinner until midnight, one entry per day', () => {
    const notice = { kind: 'cook', title: 'Dinner tonight', body: 'Stir Fry, 20 min.', path: '/', badge: 1 };
    const { key, entry } = inboxEntry(notice, { now: NOW, day: '2026-12-30', dayEndsAt: dayEndsAt(new Date(NOW)) });
    expect(key).toBe('dinner-2026-12-30');
    expect(entry).toMatchObject({ what: 'dinner', title: 'Dinner tonight', body: 'Stir Fry, 20 min.', path: '/', at: NOW });
    expect(new Date(entry.until).toISOString()).toBe('2026-12-31T05:00:00.000Z');
    expect(actionLabel(entry)).toBe("See tonight's dinners");
  });

  it('keeps the rest three days, and a receipt by its trip', () => {
    const { key, entry } = inboxEntry({ kind: 'shop', title: 'Did you get a receipt?', body: '', path: '/shopping-list?trip=1' }, { now: NOW, about: 1767100000000 });
    expect(key).toBe('receipt-1767100000000');
    expect(entry.until).toBe(NOW + 3 * 86400000);
    expect(noticeWhat({ kind: 'shop', title: 'Creamery order closes today', path: '/shopping-list' })).toBe('creamery');
    expect(noticeWhat({ kind: 'shop', title: 'Time to shop', path: '/shopping-list' })).toBe('shop');
  });

  it('puts its key on the notification\'s address', () => {
    expect(noticePath('/shopping-list', 'shop')).toBe('/shopping-list?n=shop');
    expect(noticePath('/?ate=1', 'ate-5')).toBe('/?ate=1&n=ate-5');
    expect(noticePath('/', '')).toBe('/');
  });

  it('goes once the thing is done, or it runs out', () => {
    const inbox = {
      'dinner-2026-12-30': { what: 'dinner', title: 'Dinner tonight', at: NOW, until: NOW + 3600000 },
      check: { what: 'check', title: 'Read out the kitchen', at: NOW, until: NOW + 86400000 },
      shop: { what: 'shop', title: 'Time to shop', at: NOW, until: NOW + 86400000 },
      'ate-7': { what: 'ate', title: 'How was it?', at: NOW, until: NOW + 3600000, about: 7 },
      old: { what: 'delivery', title: 'The creamery delivery', at: NOW - 4 * 86400000, until: NOW - 1, about: '2026-12-25' }
    };
    const facts = { cookedToday: true, lastCheckAt: NOW + 5, shopPlan: { wanted: 0 }, log: { a: { startedAt: 7, reviews: { me: { liked: 'yes' } } } } };
    expect(inboxPrune(inbox, facts, 'me', NOW + 10).sort()).toEqual(['ate-7', 'check', 'dinner-2026-12-30', 'old']);
    // Someone else's say on the dinner does not answer for this person.
    expect(inboxPrune(inbox, { ...facts, cookedToday: false, lastCheckAt: 0 }, 'other', NOW + 10)).toEqual(['old']);
  });

  it('shows what has not run out, newest first', () => {
    const live = liveEntries({
      a: { title: 'A', at: 1, until: NOW + 1 },
      b: { title: 'B', at: 2, until: NOW + 1 },
      c: { title: 'C', at: 3, until: NOW - 1 }
    }, NOW);
    expect(live.map((e) => e.key)).toEqual(['b', 'a']);
  });

  it('agrees with plan.mjs on what counts as dinner decided', () => {
    expect(cookedOn({ x: { date: '2026-12-30' } }, null, '2026-12-30')).toBe(true);
    expect(cookedOn({}, null, '2026-12-30')).toBe(false);
    const { notices } = dueNotices({ menu: null, now: new Date(NOW) });
    expect(notices).toEqual([]);
  });
});
