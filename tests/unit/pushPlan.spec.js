import { describe, it, expect } from 'vitest';
import { dueNotices, localTime, recipients } from '../../aws-lambda/push/plan.mjs';

// Matt, 2026-12-16: notifications "that prompt me to shop and her to cook",
// and "a prompt to tell me to do a read through of the food in the house."

// 4:45 pm Eastern on Wednesday 16 December 2026 (EST is UTC-5).
const at = (hour, minute = 0, dayOfMonth = 16) => new Date(Date.UTC(2026, 11, dayOfMonth, hour + 5, minute));
const later = new Date(Date.UTC(2027, 5, 1)).toISOString();
const card = (title, quantity = 1) => ({ title, expiryDate: later, quantity });
const d = (id, name, minutes, cardId) => ({ id, name, minutes, uses: [{ cardId, amount: 'some', packages: 1 }], steps: [] });
const menu = { madeAt: 1, dinners: [d('d1', 'Homemade Pizza', 70, 'flour'), d('d2', 'Stir Fry Night', 20, 'tofu'), d('d3', 'Hot Dogs', 15, 'dogs'), d('d4', 'Lemon Pasta', 20, 'pasta'), d('d5', 'Shells', 25, 'shells')] };
const full = { flour: card('Flour'), tofu: card('Tofu'), dogs: card('Dogs'), pasta: card('Pasta'), shells: card('Shells') };

describe('the household clock', () => {
  it('is Eastern, whatever the server thinks', () => {
    expect(localTime(at(16, 45))).toEqual({ day: '2026-12-16', minute: 16 * 60 + 45 });
    expect(localTime(new Date(Date.UTC(2026, 11, 17, 3, 0))).day).toBe('2026-12-16'); // 10 pm Eastern, the 16th
  });
});

describe('time to cook', () => {
  it('names a dinner that fits a weeknight, once, in the late afternoon', () => {
    const first = dueNotices({ menu, timers: full, now: at(16, 45) });
    expect(first.notices).toEqual([{ kind: 'cook', title: 'Dinner tonight', body: 'Stir Fry Night, 20 min. Or 4 others.', path: '/', badge: 1 }]);
    expect(first.state.cookDay).toBe('2026-12-16');
    expect(dueNotices({ menu, timers: full, state: first.state, now: at(17, 0) }).notices).toEqual([]);
    expect(dueNotices({ menu, timers: full, state: first.state, now: at(16, 45, 17) }).notices).toHaveLength(1);
  });
  it('keeps quiet outside its window, and when dinner is already made', () => {
    expect(dueNotices({ menu, timers: full, now: at(15, 0) }).notices).toEqual([]);
    expect(dueNotices({ menu, timers: full, now: at(20, 0) }).notices).toEqual([]);
    const made = dueNotices({ menu, timers: full, log: { a: { date: '2026-12-16', name: 'Hot Dogs' } }, now: at(16, 45) });
    expect(made.notices).toEqual([]);
    expect(made.state.cookDay).toBe('2026-12-16');
  });
  it('says so when the house can make nothing', () => {
    expect(dueNotices({ menu, timers: {}, state: { shopTold: { at: 1 } }, now: at(16, 45) }).notices[0].body).toBe('Nothing on the menu can be made from the house.');
  });
});

describe('time to shop', () => {
  const two = { tofu: full.tofu, dogs: full.dogs };
  it('is said once when the dinners run down to two, with what is on the list', () => {
    const first = dueNotices({ menu, timers: two, listCount: 14, now: at(10) });
    expect(first.notices).toEqual([{ kind: 'shop', title: 'Time to shop', body: '2 dinners left in the house. 14 on the list.', path: '/shopping-list', badge: 1 }]);
    expect(dueNotices({ menu, timers: two, listCount: 14, state: first.state, now: at(11) }).notices).toEqual([]);
    expect(dueNotices({ menu, timers: { tofu: full.tofu }, state: first.state, now: at(12) }).notices, 'running lower is the same news').toEqual([]);
  });
  it('can be said again only after the house was restocked', () => {
    const told = { shopTold: { at: 1, left: 2 } };
    const restocked = dueNotices({ menu, timers: full, state: told, now: at(10) });
    expect(restocked.notices).toEqual([]);
    expect(restocked.state.shopTold).toBeNull();
    expect(dueNotices({ menu, timers: two, state: restocked.state, now: at(10, 0, 20) }).notices.map((n) => n.kind)).toEqual(['shop']);
  });
  it('waits for daytime, and says nothing with plenty in the house or no menu at all', () => {
    expect(dueNotices({ menu, timers: two, now: at(7) }).notices).toEqual([]);
    expect(dueNotices({ menu, timers: full, now: at(10) }).notices).toEqual([]);
    expect(dueNotices({ menu: null, timers: two, now: at(10) }).notices).toEqual([]);
  });
});

describe('time to read out the kitchen', () => {
  const eightDaysAgo = at(10, 0, 8).getTime();
  it('is said once when a week has gone by, and again only after another check lapses', () => {
    const first = dueNotices({ menu, timers: full, lastCheckAt: eightDaysAgo, now: at(10) });
    expect(first.notices).toEqual([{ kind: 'check', title: 'Read out the kitchen', body: 'It has been 8 days. The menu is working from old news.', path: '/fridge', badge: 1 }]);
    expect(dueNotices({ menu, timers: full, lastCheckAt: eightDaysAgo, state: first.state, now: at(10, 0, 17) }).notices).toEqual([]);
    expect(dueNotices({ menu, timers: full, lastCheckAt: at(10, 0, 14).getTime(), state: first.state, now: at(10) }).notices).toEqual([]);
  });
});

describe('who is told', () => {
  it('is whoever turned that notice on and has a device', () => {
    const push = {
      state: { cookDay: 'x' },
      matt: { wants: { shop: true, check: true }, subscriptions: { a: { endpoint: 'e' } } },
      carrie: { wants: { cook: true }, subscriptions: { b: { apns: 't' } } },
      nobody: { wants: { cook: true } }
    };
    expect(recipients(push, 'cook').map((r) => r.uid)).toEqual(['carrie']);
    expect(recipients(push, 'shop').map((r) => r.uid)).toEqual(['matt']);
    expect(recipients(push, 'check').map((r) => r.uid)).toEqual(['matt']);
  });
});
