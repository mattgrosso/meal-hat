import { describe, it, expect } from 'vitest';
import { dueNotices, localTime, recipients, clockText, prepTimeOf, zonedIso } from '../../aws-lambda/push/plan.mjs';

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
    expect(first.notices).toEqual([{ kind: 'shop', title: 'Time to shop', body: '2 dinners left in the house. Time to plan the shop.', path: '/shopping-list', badge: 1 }]);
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
  it('the delivery and "how was it?" reach everyone with a device until they turn them off', () => {
    const push = {
      matt: { wants: { shop: true }, subscriptions: { a: { endpoint: 'e' } } },
      carrie: { wants: { cook: true, ate: false }, subscriptions: { b: { apns: 't' } } },
      nobody: { wants: {} }
    };
    expect(recipients(push, 'delivery').map((r) => r.uid)).toEqual(['matt', 'carrie']);
    expect(recipients(push, 'ate').map((r) => r.uid)).toEqual(['matt']);
  });
});

// Matt, 2026-12-17: "if you spend 10 minutes right now doing some prep, then
// we could have this meal at dinner time"; early enough "that she could find
// a time to fit it into her day"; and "Carrie should get to pick the time".
describe('prep ahead', () => {
  const ahead = { minutes: 10, what: 'put the tofu in the marinade.', hoursBefore: 4, thenMinutes: 20 };
  const prepMenu = { madeAt: 1, dinners: [{ ...d('d1', 'Teriyaki Tofu', 55, 'tofu'), ahead }, d('d2', 'Hot Dogs', 15, 'dogs')] };
  const timers = { tofu: card('Tofu'), dogs: card('Dogs') };
  const carrie = { carrie: 9 * 60 };
  const prepOf = (out) => out.notices.filter((n) => n.kind === 'prep');
  const go = (over) => dueNotices({ menu: prepMenu, timers, prepTimes: carrie, ...over });

  it('comes at the time she picked, with a time to have it done by, a snooze and a calendar entry', () => {
    expect(prepOf(go({ now: at(8, 45) }))).toEqual([]);
    const [notice] = prepOf(go({ now: at(9, 5) }));
    expect(notice).toEqual({
      kind: 'prep',
      to: ['carrie'],
      title: '10 minutes of prep, any time before 2 pm',
      body: 'Put the tofu in the marinade, and Teriyaki Tofu is a 20 minute dinner tonight.',
      path: '/dinner/d1',
      badge: 1,
      data: { category: 'house.snooze.calendar', snoozeMinutes: 30, calendar: { title: 'Prep for Teriyaki Tofu', notes: 'Put the tofu in the marinade. Done by 2 pm, and Teriyaki Tofu is a 20 minute dinner.', start: '2026-12-16T17:50:00Z', minutes: 10 } }
    });
  });
  it('keeps to each person\'s own time, and says nothing once it is too late to do', () => {
    const both = { carrie: 9 * 60, matt: 11 * 60 };
    const first = dueNotices({ menu: prepMenu, timers, prepTimes: both, now: at(9, 5) });
    expect(prepOf(first).map((n) => n.to)).toEqual([['carrie']]);
    expect(prepOf(dueNotices({ menu: prepMenu, timers, prepTimes: both, state: first.state, now: at(10, 0) }))).toEqual([]);
    expect(prepOf(dueNotices({ menu: prepMenu, timers, prepTimes: both, state: first.state, now: at(11, 0) })).map((n) => n.to)).toEqual([['matt']]);
    expect(prepOf(go({ prepTimes: { carrie: 13 * 60 + 45 }, now: at(13, 45) }))).toEqual([]); // 2 pm deadline: too late
    expect(prepOf(go({ prepTimes: {}, now: at(9, 5) }))).toEqual([]); // nobody wants it
  });
  it('then leads the cook notice with that dinner', () => {
    const { state } = go({ now: at(9, 5) });
    expect(go({ state, now: at(16, 45) }).notices).toEqual([{ kind: 'cook', title: 'Dinner tonight', body: 'Teriyaki Tofu, 20 min if the prep is done. Or 1 other.', path: '/dinner/d1', badge: 1 }]);
  });
  it('skips early work due too soon to leave any choice of when', () => {
    const overnight = { madeAt: 1, dinners: [{ ...d('d1', 'Pot Roast', 240, 'tofu'), ahead: { ...ahead, hoursBefore: 8.5 } }] };
    expect(prepOf(go({ menu: overnight, now: at(9, 5) }))).toEqual([]);
    expect(clockText(14 * 60 + 30)).toBe('2:30 pm');
    expect(clockText(12 * 60)).toBe('12 pm');
  });
  it('is only now and then: once a day, never two days running, twice a week, not the same dinner within ten days', () => {
    const first = go({ now: at(9, 5) });
    expect(prepOf(go({ state: first.state, now: at(9, 30) }))).toEqual([]);
    const other = { madeAt: 2, dinners: [{ ...d('d1', 'Bean Chili', 60, 'tofu'), ahead }, { ...d('d2', 'Baked Ziti', 60, 'dogs'), ahead }, { ...d('d3', 'Curry', 60, 'tofu'), ahead }] };
    expect(prepOf(go({ menu: other, state: first.state, now: at(9, 5, 17) }))).toEqual([]); // the next day
    const second = go({ menu: other, state: first.state, now: at(9, 5, 18) });
    expect(prepOf(second)[0].body).toMatch(/Bean Chili/);
    expect(prepOf(go({ menu: other, state: second.state, now: at(9, 5, 20) }))).toEqual([]); // two this week
    expect(prepOf(go({ state: second.state, now: at(9, 5, 24) }))).toEqual([]); // tofu again within ten days
    expect(prepOf(go({ menu: other, state: second.state, now: at(9, 5, 24) }))[0].body).toMatch(/Baked Ziti/);
  });
  it('says nothing when dinner is made, or the dinner cannot be', () => {
    expect(prepOf(go({ log: { a: { date: '2026-12-16' } }, now: at(9, 5) }))).toEqual([]);
    expect(prepOf(go({ timers: { dogs: card('Dogs') }, now: at(9, 5) }))).toEqual([]);
  });
  it('reads each person\'s time, 6 am to 2 pm, else 9 am; a summer day keeps its own clock', () => {
    expect(prepTimeOf({ prepAt: 420 })).toBe(420);
    expect(prepTimeOf({ prepAt: 'x' })).toBe(540);
    expect(prepTimeOf({ prepAt: 1200 })).toBe(540);
    expect(prepTimeOf({})).toBe(540);
    expect(zonedIso('2026-07-01', 13 * 60)).toBe('2026-07-01T17:00:00Z');
    expect(zonedIso('2026-12-16', 13 * 60)).toBe('2026-12-16T18:00:00Z');
  });
  it('goes only to people who turned it on', () => {
    expect(recipients({ a: { wants: { prep: true }, subscriptions: { x: {} } }, b: { wants: { cook: true }, subscriptions: { y: {} } } }, 'prep').map((r) => r.uid)).toEqual(['a']);
  });
});

// Matt, 2026-12-22: "a notification after a certain amount of time has passed
// after someone stepped through most/all of the steps of a recipe. Infer when
// we ate something and ask us how it was."
describe('how was dinner?', () => {
  const cooked = (over = {}) => ({ mealId: 'menu-1-d9', name: 'Grilled Cheese and Soup', uses: [], steps: 5, step: 4, phase: 'steps', startedAt: at(18, 0).getTime(), at: at(18, 30).getTime(), ...over });
  const ateOf = (result) => result.notices.filter((n) => n.tag === 'ate');
  it('asks an hour after the last step, once, under its own switch', () => {
    expect(ateOf(dueNotices({ cookingNow: cooked(), now: at(19, 15) }))).toEqual([]);
    const first = dueNotices({ cookingNow: cooked(), now: at(19, 31) });
    expect(ateOf(first)).toEqual([{ kind: 'ate', tag: 'ate', title: 'How was Grilled Cheese and Soup?', body: expect.stringContaining('Finished'), path: '/?ate=1', badge: 1 }]);
    expect(ateOf(dueNotices({ cookingNow: cooked(), state: first.state, now: at(19, 46) }))).toEqual([]);
  });
  it('says nothing once it was logged, or when only a step or two was done', () => {
    expect(ateOf(dueNotices({ cookingNow: cooked(), log: { a: { name: 'Grilled Cheese and Soup', finishedAt: at(18, 40).getTime(), date: '2026-12-16' } }, now: at(19, 31) }))).toEqual([]);
    expect(ateOf(dueNotices({ cookingNow: cooked({ step: 1 }), now: at(19, 31) }))).toEqual([]);
  });
  it('asks about a 9 pm dinner at 10:30, and waits for the morning after 11:30 pm', () => {
    const nine = cooked({ startedAt: at(21, 0).getTime(), at: at(21, 30).getTime() });
    expect(ateOf(dueNotices({ cookingNow: nine, now: at(22, 45) }))).toHaveLength(1);
    const late = cooked({ startedAt: at(22, 0).getTime(), at: at(22, 40).getTime() });
    expect(ateOf(dueNotices({ cookingNow: late, now: at(23, 45) }))).toEqual([]);
    expect(ateOf(dueNotices({ cookingNow: late, now: at(9, 0, 17) }))).toHaveLength(1);
  });
  // Matt, 2026-12-22: the tortellini soup was Finished on the tablet, and he
  // wanted each of them asked how it went anyway.
  it('asks about a dinner that was finished, once, not those who have had their say', () => {
    const log = { k1: { menu: true, name: 'Tortellini Soup', startedAt: at(18, 0).getTime(), finishedAt: at(19, 0).getTime(), date: '2026-12-16', reviews: { wall: { liked: 'yes', at: 1 } } } };
    expect(ateOf(dueNotices({ log, now: at(19, 30) }))).toEqual([]);
    const first = dueNotices({ log, now: at(20, 1) });
    expect(ateOf(first)).toEqual([{ kind: 'ate', tag: 'ate', title: 'How was Tortellini Soup?', body: expect.stringContaining('like'), path: '/?ate=1', badge: 1, notTo: ['wall'] }]);
    expect(ateOf(dueNotices({ log, state: first.state, now: at(20, 16) }))).toEqual([]);
    expect(ateOf(dueNotices({ log: { x: { ...log.k1, menu: false, offMenu: true } }, now: at(20, 1) })), 'something else they made is not asked about').toEqual([]);
  });
  it('a dinner already under way means no dinner suggestion', () => {
    const now = at(16, 45);
    const started = cooked({ startedAt: at(16, 30).getTime(), at: at(16, 40).getTime() });
    expect(dueNotices({ menu, timers: full, cookingNow: started, now }).notices.filter((n) => n.kind === 'cook')).toEqual([]);
  });
});
