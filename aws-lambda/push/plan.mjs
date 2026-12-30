// What Meal Hat tells people, and when. Pure: the Lambda (index.mjs) reads
// the hat, asks this what is due, sends it and records that it was said.
//
// Matt, 2026-12-16: "we should be able to have notifications that prompt me
// to shop and her to cook", and "a prompt to tell me to do a read through of
// the food in the house."
//
// The notices, each a thing a person turns on for themselves:
//   cook   once a day, late afternoon: what the house can make tonight
//   shop   when the dinners in the house run down to two: news, not state,
//          so it is said once and not again until the house has been
//          restocked past four
//   check  when nobody has read out the kitchen for a week: the menu is
//          working from old information. Once per lapse.
//   prep   now and then, at a time each person picks (9 am unless they
//          change it): "ten minutes of prep, any time before 2 pm, makes
//          the longer dinner quick tonight" (Matt, 2026-12-17: early enough
//          "that she could find a time to fit it into her day", and "Carrie
//          should get to pick the time"). Only for a dinner the menu says
//          has early work (dinner.ahead) whose deadline leaves room. At most
//          twice a week, never two days running, and not the same dinner
//          twice in ten days. On the iOS app it carries "Remind me in 30
//          min" and "Add to calendar" (data.category / data.calendar).
//   delivery  the creamery delivery has come (on unless turned off)
//   receipt  rides on "shop": three quiet hours after the last tick, if no
//          receipt has been read since the first one, "Did you get a
//          receipt?" once per shop (store/shopTrip.js). Tapping it opens
//          Shopping on "Add them to the house" / "No, I'll scan it".
//   ate    its own switch, on unless turned off (2026-12-22, Matt: "a notification after a certain
//          amount of time has passed after someone stepped through most/all
//          of the steps of a recipe. Infer when we ate something and ask us
//          how it was"): an hour after the last step of a dinner nobody
//          tapped Finished on, "How was the grilled cheese?", once per cook,
//          9 am to 10 pm. Tapping it opens Tonight on "We ate it" /
//          "We didn't make it" (store/cookingNow.js). Nothing leaves the
//          house until someone taps.
import { menuNow } from '../../src/store/menu.js';
import { tripWaiting, tripCountText } from '../../src/store/shopTrip.js';
import { askDue, reviewAskDue } from '../../src/store/cookingNow.js';

export const ZONE = 'America/New_York';
export const COOK_AT = 16 * 60 + 30; // 4:30 pm
export const COOK_UNTIL = 19 * 60 + 30; // not after 7:30: dinner is decided by then
export const DAY_FROM = 9 * 60; // the other two keep to daytime
export const DAY_UNTIL = 20 * 60;
export const ATE_UNTIL = 23 * 60 + 30; // "how was dinner?" may come later than the rest (a dinner at 9 is asked about at 10)
export const SHOP_AT = 2; // dinners left that mean "shop soon"
export const SHOP_REARM = 4; // restocked past this, it may be said again
export const CHECK_AFTER_DAYS = 7;
export const DINNER_AT = 18 * 60; // the prep deadline is counted back from 6 pm
export const PREP_AT = 9 * 60; // when the heads-up goes unless the person picked a time
export const PREP_ROOM = 90; // a deadline sooner than this after the choice leaves no choice of when: skip
export const PREP_SNOOZE = 30; // "Remind me in 30 min"
export const PREP_PER_WEEK = 2;
export const PREP_SAME_DINNER_DAYS = 10;

const dayNumber = (day) => Math.round(Date.parse(`${day}T12:00:00Z`) / DAY);

/** The latest the early work can be done: minutes of the day. */
export function prepDeadline (ahead) {
  return DINNER_AT - Math.max(60, Math.round(Number(ahead?.hoursBefore || 0) * 60));
}

/** A moment on a household day, for the calendar: "2026-12-18T18:00:00Z". */
export function zonedIso (day, minuteOfDay, zone = ZONE) {
  const [y, m, d] = day.split('-').map(Number);
  let guess = Date.UTC(y, m - 1, d, 0, minuteOfDay) + 5 * 3600000;
  for (let i = 0; i < 2; i += 1) {
    const seen = localTime(new Date(guess), zone);
    const off = (dayNumber(seen.day) - dayNumber(day)) * 1440 + seen.minute - minuteOfDay;
    guess -= off * 60000;
  }
  return new Date(guess).toISOString().replace(/\.\d{3}Z$/, 'Z');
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

/**
 * Is tonight's dinner decided? Something logged today, or a dinner started
 * today on the kitchen screens (from 3 pm: not a lunch).
 */
export function cookedOn (log = {}, cookingNow = null, day = localTime().day) {
  const started = cookingNow?.startedAt ? localTime(new Date(Number(cookingNow.startedAt))) : null;
  const cookingToday = Boolean(started) && started.day === day && started.minute >= 15 * 60;
  return list(log).some((entry) => entry.date === day) || cookingToday;
}

/** When the household's day ends: ms of its next midnight. */
export function dayEndsAt (now = new Date(), zone = ZONE) {
  return Date.parse(zonedIso(localTime(now, zone).day, 1440, zone));
}

const clip = (text, max) => (String(text).length <= max ? String(text) : `${String(text).slice(0, max - 1).replace(/\s+\S*$/, '')}…`);

/**
 * The notices due now: [{ kind, title, body, path, badge }] and the `state`
 * to save once they are sent. `state` is what was said before
 * ({ cookDay, shopTold, checkToldFor }); `lastCheckAt` is when the kitchen
 * was last read out (ms), `listCount` how many rows wait on the shopping list.
 */
export function dueNotices ({ menu, timers = {}, log = {}, lastCheckAt = 0, listCount = 0, creameryCount = 0, creameryCloses = null, creameryArrived = null, shopPlan = null, trip = null, cookingNow = null, state = {}, prepTimes = {}, now = new Date() } = {}) {
  const { day, minute } = localTime(now);
  const next = { ...state };
  const out = [];
  const view = menu ? menuNow(menu, timers, now) : null;
  const makeable = view ? view.dinners.filter((dinner) => dinner.canMake) : [];

  const cookedToday = cookedOn(log, cookingNow, day);

  // prep: a few minutes of early work for a longer dinner tonight, now and
  // then. The household's dinner for the day is chosen at the earliest time
  // anyone asked for; each person is told at their own time (`prepTimes`,
  // uid -> minute of the day), while there is still time to do it.
  const people = Object.entries(prepTimes || {}).filter(([, at]) => Number.isFinite(at));
  if (view && !cookedToday && people.length) {
    const today = dayNumber(day);
    let chosen = state.prepFor?.day === day ? state.prepFor : null;
    const earliest = Math.min(...people.map(([, at]) => at));
    if (!chosen && state.prepDay !== day && minute >= earliest && minute < COOK_AT) {
      const recentDays = list(state.prepDays).filter((d) => today - dayNumber(d) < 7);
      const yesterday = recentDays.some((d) => today - dayNumber(d) === 1);
      const lately = (name) => {
        const told = state.prepNames?.[name.toLowerCase()];
        return told && today - dayNumber(told) < PREP_SAME_DINNER_DAYS;
      };
      const pick = recentDays.length < PREP_PER_WEEK && !yesterday &&
        makeable.find((dinner) => dinner.ahead && !lately(dinner.name) && prepDeadline(dinner.ahead) >= minute + PREP_ROOM);
      if (pick) {
        chosen = { day, id: pick.id, name: pick.name, thenMinutes: pick.ahead.thenMinutes };
        next.prepDay = day;
        next.prepDays = [...recentDays, day];
        next.prepNames = { ...Object.fromEntries(Object.entries(state.prepNames || {}).filter(([, told]) => today - dayNumber(told) < PREP_SAME_DINNER_DAYS)), [pick.name.toLowerCase()]: day };
        next.prepFor = chosen;
        next.prepTold = {};
      }
    }
    // The menu may have been rewritten since: find the dinner again by name.
    const dinner = chosen && makeable.find((d) => d.name === chosen.name && d.ahead);
    if (dinner) {
      const { ahead } = dinner;
      const deadline = prepDeadline(ahead);
      const due = people.filter(([uid, at]) => minute >= at && minute <= deadline - 30 && next.prepTold?.[uid] !== day).map(([uid]) => uid);
      if (due.length) {
        next.prepTold = { ...(next.prepTold || {}), ...Object.fromEntries(due.map((uid) => [uid, day])) };
        const what = ahead.what.replace(/[.\s]+$/, '');
        const What = `${what.charAt(0).toUpperCase()}${what.slice(1)}`;
        // The calendar's suggestion: an hour before the deadline, never in the past. She can move it in the sheet.
        const suggest = Math.max(Math.ceil((minute + 15) / 15) * 15, deadline - 60 - ahead.minutes);
        out.push({
          kind: 'prep',
          to: due,
          title: `${ahead.minutes} minutes of prep, any time before ${clockText(deadline)}`,
          body: clip(`${What}, and ${dinner.name} is a ${ahead.thenMinutes} minute dinner tonight.`, 150),
          path: `/dinner/${dinner.id}`,
          badge: 1,
          data: {
            category: 'house.snooze.calendar',
            snoozeMinutes: PREP_SNOOZE,
            calendar: { title: `Prep for ${dinner.name}`, notes: `${What}. Done by ${clockText(deadline)}, and ${dinner.name} is a ${ahead.thenMinutes} minute dinner.`, start: zonedIso(day, Math.min(suggest, deadline - ahead.minutes)), minutes: ahead.minutes }
          }
        });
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

  // ate: a dinner was cooked most of the way and nobody tapped Finished.
  // Its own switch since 2026-12-22 (it rode on "cook").
  const asking = minute >= DAY_FROM && minute < ATE_UNTIL;
  if (asking && askDue(cookingNow, log, now.getTime()) && state.ateAskedFor !== cookingNow.startedAt) {
    next.ateAskedFor = cookingNow.startedAt;
    out.push({ kind: 'ate', tag: 'ate', title: clip(`How was ${String(cookingNow.name || 'dinner')}?`, 60), body: 'Nobody tapped Finished. Tap to say you ate it and whether you liked it.', path: '/?ate=1', badge: 1 });
  } else if (asking) {
    // ...or it was finished, and everyone else gets asked how it was
    // (Matt, 2026-12-22: "if we had each gotten a notification that asked us
    // how it went"). Not those who have already had their say.
    const done = reviewAskDue(log, now.getTime());
    if (done && state.ateAskedFor !== done.startedAt && state.ateAskedFor !== done.finishedAt) {
      next.ateAskedFor = done.startedAt || done.finishedAt;
      out.push({ kind: 'ate', tag: 'ate', title: clip(`How was ${String(done.name)}?`, 60), body: 'Did you like it? Tap to say, and leave a note for next time.', path: '/?ate=1', badge: 1, notTo: Object.keys(done.reviews || {}) });
    }
  }

  // shop: said when the house runs down, once, until it has been restocked.
  if (view) {
    if (view.together >= SHOP_REARM && state.shopTold) next.shopTold = null;
    if (daytime && view.together <= SHOP_AT && !next.shopTold) {
      next.shopTold = { at: now.getTime(), left: view.together };
      const left = view.together === 0 ? 'No full dinners' : `${view.together} dinner${view.together === 1 ? '' : 's'}`;
      out.push({ kind: 'shop', title: 'Time to shop', body: clip(`${left} left in the house. Time to plan the shop.`, 90), path: '/shopping-list', badge: 1 });
    }
  }

  // creamery: the farm order closes on Mondays (2026-12-17, Matt: "we need to
  // update our order by a certain date"). Said once that morning. Planning
  // the shop is by hand now, so when it hasn't been done this week the
  // notice asks for it; when it has, it says what to add. Rides on "shop".
  // Since 2026-12-21 the real order is read (creameryOrder.js): `creameryCloses`
  // is the days the open orders close, and a holiday week's Saturday cutoff is
  // told on the Saturday. Without it (not linked, or not read yet): Mondays.
  const monday = Array.isArray(creameryCloses) ? creameryCloses.includes(day) : new Date(`${day}T12:00:00Z`).getUTCDay() === 1;
  const plannedLately = Number(shopPlan?.appliedAt) > 0 && now.getTime() - Number(shopPlan.appliedAt) < 6 * DAY;
  if (daytime && monday && state.creameryToldFor !== day && (creameryCount > 0 || !plannedLately)) {
    next.creameryToldFor = day;
    const body = creameryCount > 0
      ? `${creameryCount} thing${creameryCount === 1 ? '' : 's'} on the list to add to the South Mountain order.`
      : 'Plan the shop to see what to get from the creamery this week.';
    out.push({ kind: 'shop', title: 'Creamery order closes today', body, path: '/shopping-list', badge: 1 });
  }

  // creamery delivery: it has come and isn't in the house yet (2026-12-21;
  // store/creamery.js deliveriesToTakeIn). Once per delivery, mid-morning on
  // the day or the first daytime sweep after. `creameryArrived` is
  // { date, count }. Its own switch since 2026-12-22 (it rode on "shop").
  if (daytime && minute >= 10 * 60 && creameryArrived?.date && creameryArrived.date <= day && state.creameryArrivedToldFor !== creameryArrived.date) {
    next.creameryArrivedToldFor = creameryArrived.date;
    const count = Number(creameryArrived.count) || 0;
    out.push({ kind: 'delivery', title: 'The creamery delivery', body: `${count ? `${count} thing${count === 1 ? '' : 's'} came` : 'It came'}. Tap to put ${count === 1 ? 'it' : 'them'} in the house.`, path: '/shopping-list', badge: 1 });
  }

  // receipt: the shop is over and no receipt came in (store/shopTrip.js).
  // Daytime only; one that falls in the night waits for the morning.
  if (daytime && tripWaiting(trip, now.getTime()) && state.receiptAskedFor !== trip.firstTickAt) {
    next.receiptAskedFor = trip.firstTickAt;
    out.push({ kind: 'shop', title: 'Did you get a receipt?', body: `You ticked ${tripCountText(trip)}. Scan the receipt, or tap to put them in the house.`, path: '/shopping-list?trip=1', badge: 1 });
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

/** When a person wants the prep heads-up: `prepAt` minutes of the day, 6 am to 2 pm, else 9 am. */
export function prepTimeOf (person) {
  const at = Number(person?.prepAt);
  return Number.isInteger(at) && at >= 6 * 60 && at <= 14 * 60 ? at : PREP_AT;
}

// The two added on 2026-12-22 are on for anyone with notifications on until
// they turn them off (Matt: "we had each gotten a notification"), so only an
// explicit false stops them. The first four are off until turned on.
export const ON_UNLESS_OFF = ['ate', 'delivery'];
export const KIND_IDS = ['cook', 'shop', 'check', 'prep', ...ON_UNLESS_OFF];

/** Does this person want this kind? */
export function wants (person, kind) {
  const said = person?.wants?.[kind];
  return ON_UNLESS_OFF.includes(kind) ? said !== false : Boolean(said);
}

/** Who gets a notice: every member who wants that kind and has a device. */
export function recipients (push = {}, kind) {
  return Object.entries(push || {})
    .filter(([uid, person]) => uid !== 'state' && person && wants(person, kind) && person.subscriptions && Object.keys(person.subscriptions).length)
    .map(([uid, person]) => ({ uid, subscriptions: person.subscriptions }));
}

/**
 * Is the day's one read of the creamery's order due? Once a day, from six in
 * the morning the household's time; never soon after a refused sign-in.
 * `record` is fridge/<key>/creameryOrder.
 */
export function creameryReadDue (record, now = new Date()) {
  const { day, minute } = localTime(now);
  if (minute < 6 * 60) return false;
  if (record?.error?.refused && now.getTime() - record.error.at < 3 * DAY) return false;
  const last = Math.max(Number(record?.readAt) || 0, Number(record?.error?.at) || 0);
  return !last || localTime(new Date(last)).day !== day;
}
