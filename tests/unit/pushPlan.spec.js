import { describe, it, expect } from 'vitest';
import { dueNotices, localTime, recipients, clockText } from '../../aws-lambda/push/plan.mjs';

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

// Matt, 2026-12-17: "if you spend 10 minutes right now doing some prep, then
// we could have this meal at dinner time".
describe('prep ahead', () => {
  const ahead = { minutes: 10, what: 'Put the tofu in the marinade.', hoursBefore: 4, thenMinutes: 20 };
  const prepMenu = { madeAt: 1, dinners: [{ ...d('d1', 'Teriyaki Tofu', 55, 'tofu'), ahead }, d('d2', 'Hot Dogs', 15, 'dogs')] };
  const timers = { tofu: card('Tofu'), dogs: card('Dogs') };
  const prepOf = (out) => out.notices.filter((n) => n.kind === 'prep');

  it('tells her in the morning, with a time to have it done by, so she can fit it in', () => {
    expect(prepOf(dueNotices({ menu: prepMenu, timers, now: at(8, 45) }))).toEqual([]);
    const out = dueNotices({ menu: prepMenu, timers, now: at(9, 5) });
    expect(prepOf(out)).toEqual([{ kind: 'prep', title: '10 minutes of prep, any time before 2 pm', body: 'Put the tofu in the marinade, and Teriyaki Tofu is a 20 minute dinner tonight.', path: '/dinner/d1', badge: 1 }]);
    expect(prepOf(dueNotices({ menu: prepMenu, timers, now: at(13, 20) }))).toEqual([]);
  });
  it('skips early work due too soon after the morning to leave any choice', () => {
    const overnight = { madeAt: 1, dinners: [{ ...d('d1', 'Pot Roast', 240, 'tofu'), ahead: { ...ahead, hoursBefore: 8.5 } }] };
    expect(prepOf(dueNotices({ menu: overnight, timers, now: at(9, 5) }))).toEqual([]);
    expect(clockText(14 * 60 + 30)).toBe('2:30 pm');
    expect(clockText(12 * 60)).toBe('12 pm');
  });
  it('then leads the cook notice with that dinner', () => {
    const { state } = dueNotices({ menu: prepMenu, timers, now: at(9, 5) });
    const cook = dueNotices({ menu: prepMenu, timers, state, now: at(16, 45) }).notices;
    expect(cook).toEqual([{ kind: 'cook', title: 'Dinner tonight', body: 'Teriyaki Tofu, 20 min if the prep is done. Or 1 other.', path: '/dinner/d1', badge: 1 }]);
  });
  it('is only now and then: once a day, never two days running, twice a week, not the same dinner within ten days', () => {
    const first = dueNotices({ menu: prepMenu, timers, now: at(9, 5) });
    expect(prepOf(dueNotices({ menu: prepMenu, timers, state: first.state, now: at(9, 30) }))).toEqual([]);
    const other = { madeAt: 2, dinners: [{ ...d('d1', 'Bean Chili', 60, 'tofu'), ahead }, { ...d('d2', 'Baked Ziti', 60, 'dogs'), ahead }, { ...d('d3', 'Curry', 60, 'tofu'), ahead }] };
    expect(prepOf(dueNotices({ menu: other, timers, state: first.state, now: at(9, 5, 17) }))).toEqual([]); // the next day
    const second = dueNotices({ menu: other, timers, state: first.state, now: at(9, 5, 18) });
    expect(prepOf(second)[0].body).toMatch(/Bean Chili/);
    expect(prepOf(dueNotices({ menu: other, timers, state: second.state, now: at(9, 5, 20) }))).toEqual([]); // two this week
    expect(prepOf(dueNotices({ menu: prepMenu, timers, state: second.state, now: at(9, 5, 24) }))).toEqual([]); // tofu again within ten days
    expect(prepOf(dueNotices({ menu: other, timers, state: second.state, now: at(9, 5, 24) }))[0].body).toMatch(/Baked Ziti/);
  });
  it('says nothing when dinner is made, or the dinner cannot be', () => {
    expect(prepOf(dueNotices({ menu: prepMenu, timers, log: { a: { date: '2026-12-16' } }, now: at(9, 5) }))).toEqual([]);
    expect(prepOf(dueNotices({ menu: prepMenu, timers: { dogs: card('Dogs') }, now: at(9, 5) }))).toEqual([]);
  });
  it('goes only to people who turned it on', () => {
    expect(recipients({ a: { wants: { prep: true }, subscriptions: { x: {} } }, b: { wants: { cook: true }, subscriptions: { y: {} } } }, 'prep').map((r) => r.uid)).toEqual(['a']);
  });
});
