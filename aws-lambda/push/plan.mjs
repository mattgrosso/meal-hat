// What Meal Hat tells people, and when. Pure: the Lambda (index.mjs) reads
// the hat, asks this what is due, sends it and records that it was said.
//
// Matt, 2026-12-16: "we should be able to have notifications that prompt me
// to shop and her to cook", and "a prompt to tell me to do a read through of
// the food in the house."
//
// Three notices, each a thing a person turns on for themselves:
//   cook   once a day, late afternoon: what the house can make tonight
//   shop   when the dinners in the house run down to two: news, not state,
//          so it is said once and not again until the house has been
//          restocked past four
//   check  when nobody has read out the kitchen for a week: the menu is
//          working from old information. Once per lapse.
import { menuNow } from '../../src/store/menu.js';

export const ZONE = 'America/New_York';
export const COOK_AT = 16 * 60 + 30;      // 4:30 pm
export const COOK_UNTIL = 19 * 60 + 30;   // not after 7:30: dinner is decided by then
export const DAY_FROM = 9 * 60;           // the other two keep to daytime
export const DAY_UNTIL = 20 * 60;
export const SHOP_AT = 2;                 // dinners left that mean "shop soon"
export const SHOP_REARM = 4;              // restocked past this, it may be said again
export const CHECK_AFTER_DAYS = 7;

const DAY = 86400000;
const list = (node) => (Array.isArray(node) ? node : Object.values(node || {})).filter(Boolean);

/** The day ("2026-12-16") and minute of the day in the household's zone. */
export function localTime (now = new Date(), zone = ZONE) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

const clip = (text, max) => (String(text).length <= max ? String(text) : `${String(text).slice(0, max - 1).replace(/\s+\S*$/, '')}…`);

/**
 * The notices due now: [{ kind, title, body, path, badge }] and the `state`
 * to save once they are sent. `state` is what was said before
 * ({ cookDay, shopTold, checkToldFor }); `lastCheckAt` is when the kitchen
 * was last read out (ms), `listCount` how many rows wait on the shopping list.
 */
export function dueNotices ({ menu, timers = {}, log = {}, lastCheckAt = 0, listCount = 0, state = {}, now = new Date() } = {}) {
  const { day, minute } = localTime(now);
  const next = { ...state };
  const out = [];
  const view = menu ? menuNow(menu, timers, now) : null;
  const makeable = view ? view.dinners.filter((dinner) => dinner.canMake) : [];

  // cook: once a day, in its window, unless dinner is already made.
  if (minute >= COOK_AT && minute < COOK_UNTIL && state.cookDay !== day) {
    const cookedToday = list(log).some((entry) => entry.date === day);
    next.cookDay = day; // the day is spent either way: no second look at 6pm
    if (!cookedToday && view) {
      const quick = makeable.filter((dinner) => dinner.minutes <= 35);
      const first = quick[0] || makeable[0];
      if (first) {
        const others = makeable.length - 1;
        out.push({ kind: 'cook', title: 'Dinner tonight', body: clip(`${first.name}, ${first.minutes} min.${others > 0 ? ` Or ${others} other${others === 1 ? '' : 's'}.` : ''}`, 90), path: '/', badge: 1 });
      } else {
        out.push({ kind: 'cook', title: 'Dinner tonight', body: 'Nothing on the menu can be made from the house.', path: '/', badge: 1 });
      }
    }
  }

  const daytime = minute >= DAY_FROM && minute < DAY_UNTIL;

  // shop: said when the house runs down, once, until it has been restocked.
  if (view) {
    if (view.together >= SHOP_REARM && state.shopTold) next.shopTold = null;
    if (daytime && view.together <= SHOP_AT && !next.shopTold) {
      next.shopTold = { at: now.getTime(), left: view.together };
      const left = view.together === 0 ? 'No full dinners' : `${view.together} dinner${view.together === 1 ? '' : 's'}`;
      out.push({ kind: 'shop', title: 'Time to shop', body: clip(`${left} left in the house.${listCount ? ` ${listCount} on the list.` : ''}`, 90), path: '/shopping-list', badge: 1 });
    }
  }

  // check: once per lapse.
  if (daytime && lastCheckAt) {
    const days = Math.floor((now.getTime() - lastCheckAt) / DAY);
    const lapse = localTime(new Date(lastCheckAt)).day;
    if (days >= CHECK_AFTER_DAYS && state.checkToldFor !== lapse) {
      next.checkToldFor = lapse;
      out.push({ kind: 'check', title: 'Read out the kitchen', body: `It has been ${days} days. The menu is working from old news.`, path: '/fridge', badge: 1 });
    }
  }

  return { notices: out, state: next };
}

/** Who gets a notice: every member who turned that kind on and has a device. */
export function recipients (push = {}, kind) {
  return Object.entries(push || {})
    .filter(([uid, person]) => uid !== 'state' && person?.wants?.[kind] && person.subscriptions && Object.keys(person.subscriptions).length)
    .map(([uid, person]) => ({ uid, subscriptions: person.subscriptions }));
}
