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
//   prep   now and then, in the MORNING: "some time before 2 pm, ten
//          minutes of prep makes the longer dinner quick tonight" (Matt,
//          2026-12-17: early enough "that she could find a time to fit it
//          into her day"). Only for a dinner the menu says has early work
//          (dinner.ahead) whose deadline leaves room after the morning. At
//          most twice a week, never two days running, and not the same
//          dinner twice in ten days.
import { menuNow } from '../../src/store/menu.js';

export const ZONE = 'America/New_York';
export const COOK_AT = 16 * 60 + 30;      // 4:30 pm
export const COOK_UNTIL = 19 * 60 + 30;   // not after 7:30: dinner is decided by then
export const DAY_FROM = 9 * 60;           // the other two keep to daytime
export const DAY_UNTIL = 20 * 60;
export const SHOP_AT = 2;                 // dinners left that mean "shop soon"
export const SHOP_REARM = 4;              // restocked past this, it may be said again
export const CHECK_AFTER_DAYS = 7;
export const DINNER_AT = 18 * 60;         // the prep deadline is counted back from 6 pm
export const PREP_AT = 9 * 60;            // the heads-up goes at 9 am
export const PREP_WINDOW = 75;            // (or the first sweep after, until 10:15)
export const PREP_ROOM = 90;              // a deadline sooner than this after it leaves no choice of when: skip
export const PREP_PER_WEEK = 2;
export const PREP_SAME_DINNER_DAYS = 10;

const dayNumber = (day) => Math.round(Date.parse(`${day}T12:00:00Z`) / DAY);

/** The latest the early work can be done: minutes of the day. */
export function prepDeadline (ahead) {
  return DINNER_AT - Math.max(60, Math.round(Number(ahead?.hoursBefore || 0) * 60));
}

/** 840 -> "2 pm", 870 -> "2:30 pm". */
export function clockText (minuteOfDay) {
  const h = Math.floor(minuteOfDay / 60);
  const m = minuteOfDay % 60;
  return `${((h + 11) % 12) + 1}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;
}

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

  const cookedToday = list(log).some((entry) => entry.date === day);

  // prep: a few minutes now for a longer dinner tonight, now and then.
  if (view && !cookedToday && state.prepDay !== day) {
    const today = dayNumber(day);
    const recentDays = list(state.prepDays).filter((d) => today - dayNumber(d) < 7);
    const yesterday = recentDays.some((d) => today - dayNumber(d) === 1);
    const lately = (name) => {
      const told = state.prepNames?.[name.toLowerCase()];
      return told && today - dayNumber(told) < PREP_SAME_DINNER_DAYS;
    };
    if (recentDays.length < PREP_PER_WEEK && !yesterday) {
      const inWindow = minute >= PREP_AT && minute < PREP_AT + PREP_WINDOW;
      const pick = inWindow && makeable.find((dinner) => dinner.ahead && !lately(dinner.name) &&
        prepDeadline(dinner.ahead) >= minute + PREP_ROOM);
      if (pick) {
        const { ahead } = pick;
        next.prepDay = day;
        next.prepDays = [...recentDays, day];
        next.prepNames = { ...Object.fromEntries(Object.entries(state.prepNames || {}).filter(([, told]) => today - dayNumber(told) < PREP_SAME_DINNER_DAYS)), [pick.name.toLowerCase()]: day };
        next.prepFor = { day, name: pick.name, thenMinutes: ahead.thenMinutes };
        const what = ahead.what.replace(/[.\s]+$/, '');
        out.push({ kind: 'prep', title: `${ahead.minutes} minutes of prep, any time before ${clockText(prepDeadline(ahead))}`, body: clip(`${what.charAt(0).toUpperCase()}${what.slice(1)}, and ${pick.name} is a ${ahead.thenMinutes} minute dinner tonight.`, 150), path: `/dinner/${pick.id}`, badge: 1 });
      }
    }
  }

  // cook: once a day, in its window, unless dinner is already made.
  if (minute >= COOK_AT && minute < COOK_UNTIL && state.cookDay !== day) {
    next.cookDay = day; // the day is spent either way: no second look at 6pm
    if (!cookedToday && view) {
      const quick = makeable.filter((dinner) => dinner.minutes <= 35);
      // On a prep day, lead with the dinner that was prepped for.
      const prepped = next.prepFor?.day === day && makeable.find((dinner) => dinner.name === next.prepFor.name);
      const first = quick[0] || makeable[0];
      if (prepped) {
        const others = makeable.length - 1;
        out.push({ kind: 'cook', title: 'Dinner tonight', body: clip(`${prepped.name}, ${next.prepFor.thenMinutes} min if the prep is done.${others > 0 ? ` Or ${others} other${others === 1 ? '' : 's'}.` : ''}`, 90), path: `/dinner/${prepped.id}`, badge: 1 });
      } else if (first) {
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
