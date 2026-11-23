import { describe, it, expect } from 'vitest';
import {
  nextMealId,
  toISODate,
  fromISODate,
  isUpcoming,
  compareByDate,
  withDrawnDate,
  drawnTooRecently,
  datesInRange,
  isoDaysAgo,
  DRAWN_DATES_KEPT,
  swapScheduleRows,
  cookedDateFor,
  cookedUpdates
} from '../../src/store/schedule.js';

describe('toISODate', () => {
  it('reads the toDateString() format years of records are stored in', () => {
    expect(toISODate('Wed Aug 19 2026')).toBe('2026-08-19');
    expect(toISODate('Sat Aug 15 2026')).toBe('2026-08-15');
  });

  it('reads epoch numbers, which is what drawnDates held', () => {
    expect(toISODate(new Date(2026, 7, 19).getTime())).toBe('2026-08-19');
  });

  it('passes ISO through untouched', () => {
    // Not a no-op worth skipping: round-tripping through Date would parse this
    // as UTC midnight and hand back the 18th anywhere west of Greenwich.
    expect(toISODate('2026-08-19')).toBe('2026-08-19');
  });

  it('reads Date objects', () => {
    expect(toISODate(new Date(2026, 0, 5))).toBe('2026-01-05');
  });

  it('returns null for things that are not dates', () => {
    expect(toISODate(null)).toBeNull();
    expect(toISODate('')).toBeNull();
    expect(toISODate('not a date')).toBeNull();
  });
});

describe('fromISODate', () => {
  it('lands on LOCAL midnight, not UTC', () => {
    const date = fromISODate('2026-08-19');

    // The bug this guards: new Date('2026-08-19') is UTC midnight, which is
    // Aug 18 in every negative-offset timezone.
    expect(date.getFullYear()).toBe(2026);
    expect(date.getMonth()).toBe(7);
    expect(date.getDate()).toBe(19);
    expect(date.getHours()).toBe(0);
  });

  it('round-trips with toISODate, leap day included', () => {
    expect(toISODate(fromISODate('2028-02-29'))).toBe('2028-02-29');
    expect(toISODate(fromISODate('2026-12-31'))).toBe('2026-12-31');
  });
});

describe('isUpcoming', () => {
  const now = new Date(2026, 7, 19);

  it('counts today, because tonight is not eaten yet', () => {
    expect(isUpcoming('2026-08-19', now)).toBe(true);
  });

  it('counts the future and excludes the past', () => {
    expect(isUpcoming('2026-08-20', now)).toBe(true);
    expect(isUpcoming('2026-08-18', now)).toBe(false);
  });

  it('works on the old stored format too', () => {
    expect(isUpcoming('Thu Aug 20 2026', now)).toBe(true);
    expect(isUpcoming('Tue Aug 18 2026', now)).toBe(false);
  });
});

describe('compareByDate', () => {
  it('sorts chronologically across mixed formats', () => {
    const rows = [
      { assignedDate: '2026-08-21' },
      { assignedDate: 'Wed Aug 19 2026' },
      { assignedDate: '2026-08-20' }
    ];

    expect(rows.sort(compareByDate).map((r) => toISODate(r.assignedDate)))
      .toEqual(['2026-08-19', '2026-08-20', '2026-08-21']);
  });

  it('puts undated entries last instead of throwing', () => {
    const rows = [{ assignedDate: null }, { assignedDate: '2026-08-19' }];

    expect(rows.sort(compareByDate)[0].assignedDate).toBe('2026-08-19');
  });
});

describe('withDrawnDate', () => {
  it('puts the new date first and keeps lastDrawn in step', () => {
    const meal = { id: 'm1', drawnDates: ['2026-08-01'] };
    const updated = withDrawnDate(meal, '2026-08-19');

    expect(updated.drawnDates).toEqual(['2026-08-19', '2026-08-01']);
    expect(updated.lastDrawn).toBe('2026-08-19');
  });

  it('does not record the same day twice', () => {
    const meal = { id: 'm1', drawnDates: ['2026-08-19', '2026-08-01'] };

    expect(withDrawnDate(meal, '2026-08-19').drawnDates).toEqual(['2026-08-19', '2026-08-01']);
  });

  it('caps the history instead of growing without limit', () => {
    // The reason this exists: only drawnDates[0] is ever read, but the array was
    // unbounded AND rewritten in full on every single draw.
    const drawnDates = Array.from({ length: 40 }, (_, i) => `2026-01-${String(i + 1).padStart(2, '0')}`);
    const updated = withDrawnDate({ id: 'm1', drawnDates }, '2026-08-19');

    expect(updated.drawnDates).toHaveLength(DRAWN_DATES_KEPT);
    expect(updated.drawnDates[0]).toBe('2026-08-19');
  });

  it('converts an existing epoch-number history to ISO', () => {
    const meal = { id: 'm1', drawnDates: [new Date(2026, 7, 1).getTime()] };

    expect(withDrawnDate(meal, '2026-08-19').drawnDates).toEqual(['2026-08-19', '2026-08-01']);
  });

  it('seeds from lastDrawn when a record predates drawnDates', () => {
    const meal = { id: 'm1', lastDrawn: new Date(2026, 7, 1).getTime() };

    expect(withDrawnDate(meal, '2026-08-19').drawnDates).toEqual(['2026-08-19', '2026-08-01']);
  });

  it('leaves the meal alone if the date is unusable', () => {
    const meal = { id: 'm1', drawnDates: [] };

    expect(withDrawnDate(meal, 'nonsense')).toBe(meal);
  });
});

describe('drawnTooRecently', () => {
  it('blocks a meal inside its own minDaysBetween', () => {
    const meal = { minDaysBetween: 14, drawnDates: ['2026-08-15'] };

    expect(drawnTooRecently(meal, '2026-08-19')).toBe(true);
  });

  it('allows it once enough days have passed', () => {
    const meal = { minDaysBetween: 14, drawnDates: ['2026-08-01'] };

    expect(drawnTooRecently(meal, '2026-08-19')).toBe(false);
  });

  it('treats the boundary day as allowed', () => {
    const meal = { minDaysBetween: 14, drawnDates: ['2026-08-05'] };

    expect(drawnTooRecently(meal, '2026-08-19')).toBe(false);
  });

  it('never blocks a meal that has not been drawn', () => {
    expect(drawnTooRecently({ minDaysBetween: 14 }, '2026-08-19')).toBe(false);
  });

  it('falls back to lastDrawn on older records', () => {
    const meal = { minDaysBetween: 14, lastDrawn: new Date(2026, 7, 15).getTime() };

    expect(drawnTooRecently(meal, '2026-08-19')).toBe(true);
  });
});

describe('isoDaysAgo', () => {
  it('counts back whole calendar days', () => {
    expect(isoDaysAgo(1, new Date(2026, 7, 19))).toBe('2026-08-18');
    expect(isoDaysAgo(19, new Date(2026, 7, 19))).toBe('2026-07-31');
  });

  it('crosses a year boundary', () => {
    expect(isoDaysAgo(1, new Date(2026, 0, 1))).toBe('2025-12-31');
  });

  it('is unmoved by a DST change inside the window', () => {
    // Subtracting days * 86400000 would land an hour off and, at the wrong
    // time of day, on the wrong date entirely.
    expect(isoDaysAgo(7, new Date(2026, 10, 4))).toBe('2026-10-28');
  });

  it('handles zero', () => {
    expect(isoDaysAgo(0, new Date(2026, 7, 19))).toBe('2026-08-19');
  });
});

describe('datesInRange', () => {
  it('is inclusive of both ends', () => {
    expect(datesInRange('2026-08-19', '2026-08-22'))
      .toEqual(['2026-08-19', '2026-08-20', '2026-08-21', '2026-08-22']);
  });

  it('handles a single day', () => {
    expect(datesInRange('2026-08-19', '2026-08-19')).toEqual(['2026-08-19']);
  });

  it('crosses a month boundary', () => {
    expect(datesInRange('2026-08-30', '2026-09-01')).toEqual(['2026-08-30', '2026-08-31', '2026-09-01']);
  });

  it('crosses a DST change without dropping or repeating a day', () => {
    // US DST ends Nov 1 2026. A naive cursor that adds 24h drifts to 23:00 and
    // can emit the same calendar day twice.
    const dates = datesInRange('2026-10-31', '2026-11-02');

    expect(dates).toEqual(['2026-10-31', '2026-11-01', '2026-11-02']);
  });

  it('returns nothing for a backwards range', () => {
    expect(datesInRange('2026-08-22', '2026-08-19')).toEqual([]);
  });
});

// Bug report (Natalie, 2026-08-24): "the highlighted green on the drawn meals
// page is always one day ahead so right now it's highlighting Tuesday instead
// of Monday."
//
// These run in a fixed local timezone via the TZ the suite is started with;
// what matters is that the meal dates and "now" are built the same way a real
// user's are — a bare ISO string for the meal, a real Date for now.
describe('nextMealId', () => {
  const meals = [
    { id: 'sun', assignedDate: '2026-08-23' },
    { id: 'mon', assignedDate: '2026-08-24' },
    { id: 'tue', assignedDate: '2026-08-25' },
  ];

  // The reported bug, exactly: a Monday afternoon must highlight Monday.
  it("highlights today's meal, not tomorrow's", () => {
    const mondayLunchtime = new Date(2026, 7, 24, 12, 30);
    expect(nextMealId(meals, mondayLunchtime)).toBe('mon');
  });

  // The trap that caused it. 'YYYY-MM-DD' through `new Date()` is UTC
  // midnight, which is the previous evening anywhere west of Greenwich — so
  // the failure only shows up in a negative-offset timezone, which is where
  // the users are.
  it('is not fooled early in the morning', () => {
    expect(nextMealId(meals, new Date(2026, 7, 24, 0, 5))).toBe('mon');
  });

  it('is not fooled late in the evening either', () => {
    expect(nextMealId(meals, new Date(2026, 7, 24, 23, 45))).toBe('mon');
  });

  // Matt, 2026-08-28: "it's telling me tomorrow but it should be telling me
  // today" - filed at 6:41pm, against a rule that moved the highlight on at
  // 18:00 sharp. Today's meal now holds it until midnight; see nextMealId's
  // own note for why the old rule went.
  it("keeps today's meal highlighted all evening", () => {
    expect(nextMealId(meals, new Date(2026, 7, 24, 17, 59))).toBe('mon');
    expect(nextMealId(meals, new Date(2026, 7, 24, 18, 0))).toBe('mon');
    expect(nextMealId(meals, new Date(2026, 7, 24, 18, 41))).toBe('mon');
    expect(nextMealId(meals, new Date(2026, 7, 24, 23, 59))).toBe('mon');
  });

  it('rolls over to the next meal at midnight, not before', () => {
    expect(nextMealId(meals, new Date(2026, 7, 25, 0, 0))).toBe('tue');
  });

  it('skips meals already in the past', () => {
    expect(nextMealId(meals, new Date(2026, 7, 25, 9, 0))).toBe('tue');
  });

  it('finds the earliest upcoming meal whatever order they arrive in', () => {
    const shuffled = [meals[2], meals[0], meals[1]];
    expect(nextMealId(shuffled, new Date(2026, 7, 24, 12, 0))).toBe('mon');
  });

  it('does not reorder the list it was given', () => {
    const original = [meals[2], meals[0], meals[1]];
    const copy = [...original];
    nextMealId(original, new Date(2026, 7, 24, 12, 0));
    expect(original).toEqual(copy);
  });

  it('has nothing to highlight once every meal is behind you', () => {
    expect(nextMealId(meals, new Date(2026, 8, 1, 12, 0))).toBe(null);
  });

  it('is safe on junk', () => {
    expect(nextMealId(null, new Date())).toBe(null);
    expect(nextMealId([{ id: 'x' }], new Date())).toBe(null);
  });
});

describe('swapScheduleRows', () => {
  it('keeps each date and id where it was and trades everything else', () => {
    const drawn = { id: 'a', mealId: 'chili', assignedDate: '2026-10-02', meal: { id: 'chili' } };
    const lesson = { id: 'b', name: 'Mustard pork chops', manual: true, lesson: 'pan-sauce', ingredients: [{ groceryItemId: 'g1', quantity: 1 }], assignedDate: '2026-10-03' };
    const [first, second] = swapScheduleRows(drawn, lesson);
    expect(first).toEqual({ id: 'a', assignedDate: '2026-10-02', name: 'Mustard pork chops', manual: true, lesson: 'pan-sauce', ingredients: [{ groceryItemId: 'g1', quantity: 1 }] });
    expect(second).toEqual({ id: 'b', assignedDate: '2026-10-03', mealId: 'chili' });
  });

  it('normalizes older date shapes on the way out', () => {
    const [first] = swapScheduleRows({ id: 'a', assignedDate: 'Fri Oct 02 2026' }, { id: 'b', mealId: 'x', assignedDate: '2026-10-03' });
    expect(first).toEqual({ id: 'a', assignedDate: '2026-10-02', mealId: 'x' });
  });
});

describe('cookedDateFor', () => {
  const now = new Date(2026, 10, 23, 21, 0); // Mon 23 Nov 2026, 9pm local

  it("is the row's own night once that night has come", () => {
    // Ticking Thursday's dinner off on Monday records Thursday, not Monday.
    expect(cookedDateFor('2026-11-19', now)).toBe('2026-11-19');
    expect(cookedDateFor('2026-11-23', now)).toBe('2026-11-23');
  });

  it('is today for a night still ahead, or no row at all', () => {
    expect(cookedDateFor('2026-11-26', now)).toBe('2026-11-23');
    expect(cookedDateFor(undefined, now)).toBe('2026-11-23');
    expect(cookedDateFor('garbage', now)).toBe('2026-11-23');
  });
});

describe('cookedUpdates', () => {
  const row = { id: 'row-1', assignedDate: '2026-11-19' };

  it('stamps the row and the meal in one set of paths', () => {
    expect(cookedUpdates({ row, meal: { id: 'm1' }, date: '2026-11-19' })).toEqual({
      'drawnMeals/row-1/cookedOn': '2026-11-19',
      'meals/m1/lastCooked': '2026-11-19'
    });
  });

  it("never moves a meal's lastCooked backwards", () => {
    const meal = { id: 'm1', lastCooked: '2026-11-21' };
    expect(cookedUpdates({ row, meal, date: '2026-11-19' })).toEqual({
      'drawnMeals/row-1/cookedOn': '2026-11-19'
    });
    expect(cookedUpdates({ row, meal, date: '2026-11-22' })['meals/m1/lastCooked']).toBe('2026-11-22');
  });

  it('writes no meal for a one-off, whose stand-in id is the row id', () => {
    const oneOff = { id: 'row-1', name: 'Takeout', oneOff: true };
    expect(cookedUpdates({ row, meal: oneOff, date: '2026-11-19' })).toEqual({
      'drawnMeals/row-1/cookedOn': '2026-11-19'
    });
  });

  it('writes nothing without a date', () => {
    expect(cookedUpdates({ row, meal: { id: 'm1' }, date: '' })).toEqual({});
  });

  it('carries the stamp with the meal when rows are swapped', () => {
    const [a, b] = swapScheduleRows(
      { id: 'r1', assignedDate: '2026-11-19', mealId: 'm1', cookedOn: '2026-11-19' },
      { id: 'r2', assignedDate: '2026-11-20', mealId: 'm2' }
    );
    expect(a).toEqual({ id: 'r1', assignedDate: '2026-11-19', mealId: 'm2' });
    expect(b).toEqual({ id: 'r2', assignedDate: '2026-11-20', mealId: 'm1', cookedOn: '2026-11-19' });
  });
});
