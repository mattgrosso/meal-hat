import { describe, it, expect } from 'vitest';
import { foodKey } from '../../../src/store/fridge/foodName';
import { isPerishable, PANTRY_THRESHOLD_DAYS, DEFAULT_PANTRY_DAYS } from '../../../src/store/fridge/perishable';
import {
  buildTalkItem,
  buildTalkReview,
  talkReviewReady,
  talkPayload,
  restoredTimer,
  asCatalogName
} from '../../../src/store/fridge/talkReview';

const NOW = new Date('2026-09-20T12:00:00Z');
const inDays = (n) => new Date(NOW.getTime() + n * 24 * 60 * 60 * 1000).toISOString();

const said = (over = {}) => ({
  heard: 'there\'s some cheddar',
  name: 'Cheddar',
  knownFoodMatch: '',
  quantity: 1,
  perishable: true,
  estimatedShelfLifeDays: 30,
  ...over
});

const timer = (id, title, days, over = {}) => ({
  id,
  title,
  expiryDate: inDays(days),
  createdAt: inDays(-3),
  ...over
});

const templates = [
  { title: 'Cheddar Cheese', days: 74 },
  { title: 'Frozen Spinach', days: 240 }
];

describe('isPerishable', () => {
  it('trusts the household\'s own template over anything else', () => {
    // Frozen spinach at 240 days is well past a lazy six-month cutoff, and it
    // is on Matt's wall today because he put it there.
    expect(isPerishable({ perishable: false, estimatedShelfLifeDays: 900 }, { title: 'Frozen Spinach', days: 240 })).toBe(true);
  });

  it('takes the model at its word when it says shelf-stable', () => {
    expect(isPerishable(said({ perishable: false, estimatedShelfLifeDays: 1000 }), null)).toBe(false);
  });

  it('files a multi-year shelf life as pantry even if nothing said so', () => {
    expect(isPerishable({ estimatedShelfLifeDays: PANTRY_THRESHOLD_DAYS + 1 }, null)).toBe(false);
    expect(isPerishable({ estimatedShelfLifeDays: PANTRY_THRESHOLD_DAYS }, null)).toBe(true);
  });

  it('errs toward perishable when nothing is known', () => {
    // A countdown on a tin is a row on a screen. No countdown on a chicken is
    // a bad dinner.
    expect(isPerishable({}, null)).toBe(true);
    expect(isPerishable({ estimatedShelfLifeDays: 0 }, null)).toBe(true);
  });
});

describe('buildTalkItem', () => {
  it('answers in the household\'s vocabulary and arrives ready', () => {
    const row = buildTalkItem(said({ knownFoodMatch: 'Cheddar Cheese' }), templates, NOW);
    expect(row.name).toBe('Cheddar Cheese');
    expect(row.fromTemplate).toBe(true);
    // The household's 74-day cheddar is the runaway drift; the spoken estimate
    // is 30. Capped at twice the estimate — the house is believed, but not
    // past the point of absurdity. See shelfLife.js.
    expect(row.days).toBe(60);
  });

  it('SAYS SO when a template renamed what was heard', () => {
    // The sourdough trap from the receipt flow: a rename that carries another
    // food's shelf life has to be visible or it is uncatchable.
    const row = buildTalkItem(said({ name: 'Cheddar', knownFoodMatch: 'Cheddar Cheese' }), templates, NOW);
    expect(row.readAs).toBe('Cheddar');
  });

  it('does not cry rename when the name is effectively the same', () => {
    const row = buildTalkItem(said({ name: 'Cheddar Cheese', knownFoodMatch: 'Cheddar Cheese' }), templates, NOW);
    expect(row.readAs).toBe('');
  });

  it('gives a new food the estimate rather than blocking on it', () => {
    const row = buildTalkItem(said({ name: 'Rhubarb', estimatedShelfLifeDays: 12 }), templates, NOW);
    expect(row.fromTemplate).toBe(false);
    expect(row.days).toBe(12);
    expect(row.estimateDays).toBe(12);
  });

  it('keeps the spoken phrase, untouched', () => {
    const row = buildTalkItem(said({ heard: 'uh, half a block of cheddar I think' }), templates, NOW);
    expect(row.heard).toBe('uh, half a block of cheddar I think');
  });

  it('marks a pantry store, and gives it a long life rather than none', () => {
    const row = buildTalkItem(said({ name: 'Black Beans', perishable: false, estimatedShelfLifeDays: 0 }), templates, NOW);
    expect(row.shelfStable).toBe(true);
    expect(row.days).toBe(DEFAULT_PANTRY_DAYS);
  });

  it('reads a spoken count', () => {
    expect(buildTalkItem(said({ quantity: 3 }), templates, NOW).quantity).toBe(3);
    expect(buildTalkItem(said({ quantity: 0 }), templates, NOW).quantity).toBeNull();
  });
});

describe('buildTalkReview', () => {
  const timers = [
    timer('t1', 'Cheddar Cheese', 60),
    timer('t2', 'Mustard', 170),
    timer('t3', 'Eggs', 19)
  ];

  it('shows what it got right, without restarting those timers', () => {
    // A weekly talk-through must not keep a dying carton of milk alive
    // forever. Seeing food again says nothing about how fresh it is.
    const review = buildTalkReview(
      { items: [said({ knownFoodMatch: 'Cheddar Cheese' })] },
      timers, templates, NOW
    );
    expect(review.confirmed.map((r) => r.title)).toEqual(['Cheddar Cheese']);
    expect(review.confirmed[0].timeLeft.days).toBe(60);
  });

  it('CHECKS everything he did not mention — his call, and the inversion', () => {
    const review = buildTalkReview(
      { items: [said({ knownFoodMatch: 'Cheddar Cheese' })] },
      timers, templates, NOW
    );
    expect(review.notHeard.map((r) => r.title).sort()).toEqual(['Eggs', 'Mustard']);
    expect(review.notHeard.every((r) => r.remove)).toBe(true);
  });

  it('carries context on a removal, so a fresh one gets a second look', () => {
    const review = buildTalkReview({ items: [] }, [timer('t1', 'Eggs', 19)], templates, NOW);
    expect(review.notHeard[0].addedDaysAgo).toBe(3);
    expect(review.notHeard[0].timeLeft.days).toBe(19);
  });

  // THE ONE THAT MUST NOT INVERT. "We're out of milk" is not a milk sighting.
  it('never turns an "out of" into a timer', () => {
    const review = buildTalkReview(
      { items: [], outOf: [{ heard: 'we\'re out of milk', name: 'Milk', knownFoodMatch: '' }] },
      [], templates, NOW
    );
    expect(review.newItems).toEqual([]);
  });

  it('removes a tracked food he says they have finished, and says why', () => {
    const review = buildTalkReview(
      { items: [], outOf: [{ heard: 'the eggs are gone', name: 'Eggs', knownFoodMatch: '' }] },
      timers, templates, NOW
    );
    const eggs = review.notHeard.find((r) => r.title === 'Eggs');
    expect(eggs.remove).toBe(true);
    expect(eggs.saidOutOf).toBe(true);
    // Not mentioning the mustard is a weaker statement than saying it is gone.
    expect(review.notHeard.find((r) => r.title === 'Mustard').saidOutOf).toBe(false);
  });

  it('lets "out of" beat a passing mention of the same food', () => {
    // Dictated speech, not drafted prose: "there's eggs... no, we finished
    // those". The last word has to win.
    const review = buildTalkReview(
      {
        items: [said({ name: 'Eggs', knownFoodMatch: '' })],
        outOf: [{ heard: 'no we finished those', name: 'Eggs', knownFoodMatch: '' }]
      },
      timers, templates, NOW
    );
    expect(review.confirmed.map((r) => r.title)).not.toContain('Eggs');
    expect(review.newItems.map((r) => r.name)).not.toContain('Eggs');
    expect(review.notHeard.find((r) => r.title === 'Eggs').remove).toBe(true);
  });

  it('counts one food said twice as two packages, not two rows', () => {
    const review = buildTalkReview(
      {
        items: [
          said({ name: 'Peppers', heard: 'couple of peppers', knownFoodMatch: '' }),
          said({ name: 'Peppers', heard: 'oh and another pepper in the drawer', knownFoodMatch: '' })
        ]
      },
      [], templates, NOW
    );
    expect(review.newItems.length).toBe(1);
    expect(review.newItems[0].quantity).toBe(2);
    expect(review.newItems[0].heard).toContain('another pepper');
  });

  it('surfaces what it could not make sense of rather than guessing', () => {
    const review = buildTalkReview(
      { items: [], unclear: [{ heard: 'some kind of sauce, no idea', why: 'no specific food named' }] },
      [], templates, NOW
    );
    expect(review.unclear).toEqual([{ heard: 'some kind of sauce, no idea', why: 'no specific food named' }]);
  });

  it('survives an empty result and an empty fridge', () => {
    const review = buildTalkReview({}, [], [], NOW);
    expect(review).toEqual({ confirmed: [], newItems: [], notHeard: [], counts: {}, unclear: [] });
  });

  // Matt, 2026-09-28: "I told her we had two packages of mozzarella" — and
  // the one-package timer stayed at one, so the list asked for more.
  it('takes a spoken COUNT for food already tracked, without restarting it', () => {
    const review = buildTalkReview(
      { items: [said({ knownFoodMatch: 'Cheddar Cheese', quantity: 2 })] },
      timers, templates, NOW
    );
    expect(review.confirmed[0]).toMatchObject({ id: 't1', had: 1, quantity: 2 });
    expect(review.confirmed[0].timeLeft.days).toBe(60);
  });

  it('lowers a count too, and leaves it alone when no number was said or it matches', () => {
    const held = [timer('t1', 'Cheddar Cheese', 60, { quantity: 3 })];
    const fewer = buildTalkReview({ items: [said({ knownFoodMatch: 'Cheddar Cheese', quantity: 1 })] }, held, templates, NOW);
    expect(fewer.confirmed[0]).toMatchObject({ had: 3, quantity: 1 });

    const vague = buildTalkReview({ items: [said({ knownFoodMatch: 'Cheddar Cheese', quantity: null })] }, held, templates, NOW);
    expect(vague.confirmed[0].quantity).toBeUndefined();

    const same = buildTalkReview({ items: [said({ knownFoodMatch: 'Cheddar Cheese', quantity: 3 })] }, held, templates, NOW);
    expect(same.confirmed[0].quantity).toBeUndefined();
  });

  it('folds a food split across several cards onto the soonest, with the count said', () => {
    // 2026-10-11: "I want the app to always know ... how much we have."
    const split = [timer('t1', 'Cheddar Cheese', 60), timer('t9', 'Cheddar Cheese', 30)];
    const review = buildTalkReview({ items: [said({ knownFoodMatch: 'Cheddar Cheese', quantity: 4 })] }, split, templates, NOW);
    expect(review.confirmed.find((r) => r.id === 't9')).toMatchObject({ had: 2, quantity: 4 });
    expect(review.confirmed.find((r) => r.id === 't1').mergedAway).toBe(true);
    const payload = talkPayload(review, NOW);
    expect(payload.remove).toEqual(['t1']);
    expect(payload.recount).toEqual([{ id: 't9', title: 'Cheddar Cheese', had: 2, quantity: 4 }]);
  });

  it('folds several cards even when the count said equals the total', () => {
    const split = [timer('t1', 'Cheddar Cheese', 60), timer('t9', 'Cheddar Cheese', 30)];
    const review = buildTalkReview({ items: [said({ knownFoodMatch: 'Cheddar Cheese', quantity: 2 })] }, split, templates, NOW);
    expect(talkPayload(review, NOW).recount).toEqual([{ id: 't9', title: 'Cheddar Cheese', had: 2, quantity: 2 }]);
  });

  it('leaves several cards alone when no count was said', () => {
    const split = [timer('t1', 'Cheddar Cheese', 60), timer('t9', 'Cheddar Cheese', 30)];
    const review = buildTalkReview({ items: [said({ knownFoodMatch: 'Cheddar Cheese', quantity: null })] }, split, templates, NOW);
    expect(review.confirmed.every((r) => r.quantity === undefined && !r.mergedAway)).toBe(true);
  });

  it('keeps a regular he did not mention, and logs no count for it', () => {
    // "sometimes I won't read every staple if it's like some flour or some sugar"
    const held = [timer('f', 'Flour', 300), timer('e', 'Eggs', 10)];
    const review = buildTalkReview({ items: [] }, held, templates, NOW, { keepUnmentioned: new Set(['flour']) });
    expect(review.notHeard.map((r) => r.title)).toEqual(['Eggs']);
    expect(review.counts).toEqual({ egg: 0 });
  });

  it('still removes a regular he says they are out of', () => {
    const held = [timer('f', 'Flour', 300)];
    const review = buildTalkReview({ items: [], outOf: [{ name: 'Flour' }] }, held, templates, NOW, { keepUnmentioned: new Set(['flour']) });
    expect(review.notHeard.map((r) => r.title)).toEqual(['Flour']);
    expect(review.counts).toEqual({ flour: 0 });
  });

  it('never loses a tracked timer — every one is confirmed or going', () => {
    const review = buildTalkReview(
      { items: [said({ knownFoodMatch: 'Cheddar Cheese' })] },
      timers, templates, NOW
    );
    const accounted = [...review.confirmed, ...review.notHeard].map((r) => r.id).sort();
    expect(accounted).toEqual(['t1', 't2', 't3']);
  });
});

describe('talkPayload', () => {
  // Matt's first real read-through put 41 extra cards on the wall: "I see four
  // entries for hot dogs... five for hot dog buns." A wall you glance at
  // cannot show the same food six times.
  it('writes ONE timer per food, carrying how many', () => {
    const review = { newItems: [{ name: 'Peppers', included: true, days: 10, quantity: 3, startsAt: NOW }] };
    const { timers } = talkPayload(review, NOW);
    expect(timers.length).toBe(1);
    expect(timers[0].quantity).toBe(3);
  });

  it('leaves quantity off entirely at one', () => {
    // A bare timer has always meant one, so writing quantity: 1 everywhere
    // would say nothing and would make every old record look different.
    const review = { newItems: [{ name: 'Milk', included: true, days: 7, quantity: 1, startsAt: NOW }] };
    expect(talkPayload(review, NOW).timers[0].quantity).toBeUndefined();
    const noQty = { newItems: [{ name: 'Milk', included: true, days: 7, startsAt: NOW }] };
    expect(talkPayload(noQty, NOW).timers[0].quantity).toBeUndefined();
  });

  it('passes recounts through, and only those', () => {
    const review = { confirmed: [{ id: 't1', title: 'Mozzarella', had: 1, quantity: 2 }, { id: 't2', title: 'Eggs' }] };
    expect(talkPayload(review, NOW).recount).toEqual([{ id: 't1', title: 'Mozzarella', had: 1, quantity: 2 }]);
  });

  it('counts the days from today, landing on the right date', () => {
    const review = { newItems: [{ name: 'Milk', included: true, days: 7, startsAt: NOW }] };
    const [written] = talkPayload(review, NOW).timers;
    expect(written.expiryDate).toBe(inDays(7));
  });

  it('skips a row that was unticked', () => {
    const review = {
      newItems: [
        { name: 'Milk', included: false, days: 7, startsAt: NOW },
        { name: 'Eggs', included: true, days: 19, startsAt: NOW }
      ]
    };
    expect(talkPayload(review, NOW).timers.map((t) => t.title)).toEqual(['Eggs']);
  });

  it('marks a pantry store so the wall never shows it', () => {
    const review = { newItems: [{ name: 'Black Beans', included: true, days: 730, shelfStable: true, startsAt: NOW }] };
    expect(talkPayload(review, NOW).timers[0].shelfStable).toBe(true);
  });

  it('does NOT teach a template from a pantry store', () => {
    // Otherwise the next hand-typed tin of beans arrives on the wall with a
    // two-year countdown, and the wall is for food that goes off.
    const review = {
      newItems: [
        { name: 'Black Beans', included: true, days: 730, shelfStable: true, learn: true, startsAt: NOW },
        { name: 'Rhubarb', included: true, days: 12, learn: true, estimateDays: 14, startsAt: NOW }
      ]
    };
    // An OBSERVATION, not a verdict — the store folds it into a running mean.
    expect(talkPayload(review, NOW).templates).toEqual([
      { title: 'Rhubarb', observed: 12, anchor: 14 }
    ]);
  });

  it('teaches nothing from a row with no real signal behind it', () => {
    const review = { newItems: [{ name: 'Rhubarb', included: true, days: 12, learn: false, startsAt: NOW }] };
    expect(talkPayload(review, NOW).templates).toEqual([]);
  });

  it('only removes the rows still ticked when it was confirmed', () => {
    const review = {
      newItems: [],
      notHeard: [
        { id: 't1', title: 'Mustard', remove: true },
        { id: 't2', title: 'Eggs', remove: false }
      ]
    };
    expect(talkPayload(review, NOW).remove).toEqual(['t1']);
  });

  it('is safe on nothing at all', () => {
    expect(talkPayload(null, NOW)).toEqual({ timers: [], templates: [], recount: [], seen: [], remove: [] });
  });
});

describe('talkReviewReady', () => {
  it('refuses a ticked row with no duration — a timer without a length is not a timer', () => {
    expect(talkReviewReady([{ included: true, days: null }])).toBe(false);
    expect(talkReviewReady([{ included: true, days: 7 }])).toBe(true);
  });

  it('ignores the duration of a row that is not going in', () => {
    expect(talkReviewReady([{ included: false, days: null }])).toBe(true);
  });

  it('allows a talk-through that only removes things', () => {
    // Saying the fridge is emptier than the app thinks is a legitimate and
    // complete outcome. The photo flow learned the same lesson.
    expect(talkReviewReady([])).toBe(true);
  });
});

describe('pieces and packages (2026-10-11)', () => {
  // "Six hot dog buns" used to arrive as six BAGS of buns, so a cupboard with
  // six loose buns covered any meal and buns never reached the list.
  const sizes = new Map([[foodKey('Hot Dog Buns'), 8]]);

  it('turns counted pieces into packages through packageSize', () => {
    const row = buildTalkItem(said({ name: 'Hot Dog Buns', quantity: 6, counted: 'pieces' }), [], NOW, sizes);
    expect(row.quantity).toBe(0.75);
  });

  it('leaves counted packages alone', () => {
    const row = buildTalkItem(said({ name: 'Hot Dog Buns', quantity: 2, counted: 'packages' }), [], NOW, sizes);
    expect(row.quantity).toBe(2);
  });

  it('leaves pieces alone when the food has no packageSize', () => {
    const row = buildTalkItem(said({ name: 'Eggs', quantity: 9, counted: 'pieces' }), [], NOW, sizes);
    expect(row.quantity).toBe(9);
  });

  it('writes a part-package count onto the new card', () => {
    const review = buildTalkReview({ items: [said({ name: 'Hot Dog Buns', quantity: 6, counted: 'pieces' })] }, [], [], NOW, { packageSizes: sizes });
    expect(talkPayload({ ...review, newItems: review.newItems.map((i) => ({ ...i, included: true, days: 5 })) }, NOW).timers[0].quantity).toBe(0.75);
  });
});

describe('past its date but said to be here (2026-10-11)', () => {
  it('gets a short fresh countdown instead of staying expired', () => {
    const held = [timer('m', 'Milk', -11)];
    const review = buildTalkReview({ items: [said({ name: 'Milk', knownFoodMatch: 'Milk' })] }, held, [], NOW);
    const seen = talkPayload(review, NOW).seen;
    expect(seen).toEqual([{ id: 'm', title: 'Milk', expiryDate: inDays(3) }]);
  });
});

// Report 2026-10-11: "I definitely said that I had a full package of shredded
// cheddar" — it was saved as "Shredded Cheddar Cheese", the meals ask for
// "Cheddar Cheese", and the shopping list asked him to buy cheddar.
describe('the form is not the food (2026-10-11)', () => {
  const catalog = ['Cheddar Cheese', 'Sliced Cheddar', 'Parmesan Cheese'];

  it('lands shredded or grated X on the catalog\'s X', () => {
    expect(asCatalogName('Shredded Cheddar Cheese', catalog)).toBe('Cheddar Cheese');
    expect(asCatalogName('grated parmesan cheese', catalog)).toBe('Parmesan Cheese');
  });

  it('leaves a name the catalog already holds, and any other word, alone', () => {
    expect(asCatalogName('Sliced Cheddar', catalog)).toBe('Sliced Cheddar');
    expect(asCatalogName('Shredded Mozzarella', catalog)).toBe('Shredded Mozzarella');
    expect(asCatalogName('Shredded Cheddar Cheese', [...catalog, 'Shredded Cheddar Cheese'])).toBe('Shredded Cheddar Cheese');
    expect(asCatalogName('Shredded Cheddar Cheese', [])).toBe('Shredded Cheddar Cheese');
  });

  it('confirms the existing cheddar timer instead of starting a second food', () => {
    const held = [timer('c', 'Cheddar Cheese', 5)];
    const review = buildTalkReview(
      { items: [said({ heard: 'a full package of shredded cheddar', name: 'Shredded Cheddar Cheese', knownFoodMatch: '' })] },
      held, templates, NOW, { catalogNames: catalog }
    );
    expect(review.newItems).toEqual([]);
    expect(review.notHeard).toEqual([]);
    expect(review.confirmed.map((row) => row.title)).toEqual(['Cheddar Cheese']);
    expect(review.counts['cheddar cheese']).toBe(1);
  });

  it('says what it was read as, and "out of shredded cheddar" removes the cheddar', () => {
    const row = buildTalkItem(said({ name: 'Shredded Cheddar Cheese' }), [], NOW, new Map(), catalog);
    expect(row.name).toBe('Cheddar Cheese');
    expect(row.readAs).toBe('Shredded Cheddar Cheese');
    const review = buildTalkReview(
      { items: [], outOf: [{ name: 'Shredded Cheddar Cheese' }] },
      [timer('c', 'Cheddar Cheese', 5)], [], NOW, { catalogNames: catalog }
    );
    expect(review.notHeard[0]).toMatchObject({ id: 'c', saidOutOf: true });
  });
});

describe('restoredTimer — "We have it" on the Removed list', () => {
  it('writes back the stored record exactly, minus the id it is keyed by', () => {
    const timer = {
      id: 'abc',
      title: 'Rice',
      expiryDate: '2027-01-01T00:00:00.000Z',
      createdAt: '2026-10-01T00:00:00.000Z',
      quantity: 2,
      shelfStable: true
    };
    expect(restoredTimer(timer)).toEqual({
      title: 'Rice',
      expiryDate: '2027-01-01T00:00:00.000Z',
      createdAt: '2026-10-01T00:00:00.000Z',
      quantity: 2,
      shelfStable: true
    });
  });

  it('does not restart the date or mark it seen', () => {
    const record = restoredTimer({ id: 'x', title: 'Milk', expiryDate: '2026-10-01T00:00:00.000Z' });
    expect(record.expiryDate).toBe('2026-10-01T00:00:00.000Z');
    expect(record.seenAt).toBeUndefined();
  });

  it('has nothing to restore for a timer it never saw', () => {
    expect(restoredTimer(undefined)).toBeNull();
    expect(restoredTimer({ id: 'x' })).toBeNull();
  });
});

// 2026-11-15, read-through -P6VZh-ns7jAoC6xxUoY. A receipt had made cards
// called "Baked Tofu (Teriyaki)", "Baked Tofu (Sriracha)", "Sliced Swiss
// Cheese" and "Celery Hearts". He read them out; the reader named them
// "Teriyaki Baked Tofu", "Sriracha Baked Tofu", "Swiss Cheese" and "Celery".
// Meal Hat added a second card for each and listed the first ones as going.
describe('same food, different words (the tofu read-through)', () => {
  const timers = {
    t1: timer('t1', 'Baked Tofu (Teriyaki)', 5),
    t2: timer('t2', 'Baked Tofu (Sriracha)', 5),
    t3: timer('t3', 'Sliced Swiss Cheese', 20),
    t4: timer('t4', 'Celery Hearts', 10)
  };
  const result = {
    items: [
      said({ heard: 'one package of teriyaki baked tofu', name: 'Teriyaki Baked Tofu' }),
      said({ heard: 'one package of three racha flavored baked tofu', name: 'Sriracha Baked Tofu' }),
      said({ heard: '12 slices of Swiss cheese', name: 'Swiss Cheese' }),
      said({ heard: 'a full bag of celery', name: 'Celery' })
    ],
    outOf: [],
    unclear: []
  };

  it('finds every one on the card it already has', () => {
    const review = buildTalkReview(result, Object.values(timers), templates, NOW);
    expect(review.newItems.map((row) => row.name)).toEqual([]);
    expect(review.notHeard.map((row) => row.title)).toEqual([]);
  });

  it('still keeps two flavours of tofu apart', () => {
    const one = { ...result, items: [result.items[0]] };
    const review = buildTalkReview(one, Object.values(timers), templates, NOW);
    expect(review.notHeard.map((row) => row.title)).toContain('Baked Tofu (Sriracha)');
    expect(review.notHeard.map((row) => row.title)).not.toContain('Baked Tofu (Teriyaki)');
  });
});

// 2026-11-15, Matt: "it feels like you're already interpreting my text...
// this handoff maybe isn't necessary." The reader is shown the cards with
// their ids and says which card each mention is; Meal Hat takes its word.
describe('the reader says which card', () => {
  const cards = [
    timer('tofu', 'Baked Tofu (Teriyaki)', 5),
    timer('egg1', 'Eggs', 3),
    timer('egg2', 'Large Eggs', 9),
    timer('milk', 'Milk', 4)
  ];

  it('lands a mention on the card it names, however it was worded', () => {
    const result = {
      items: [said({ heard: 'the orange tofu', name: 'Orange Tofu', cardIds: ['tofu'] })],
      outOf: [],
      unclear: []
    };
    const review = buildTalkReview(result, cards, templates, NOW);
    expect(review.confirmed.map((row) => row.id)).toEqual(['tofu']);
    expect(review.confirmed[0].heard).toBe('the orange tofu');
    expect(review.newItems).toEqual([]);
  });

  it('keeps every card it named for one food, and folds a count onto the soonest', () => {
    const result = {
      items: [said({ heard: 'two dozen eggs', name: 'Eggs', quantity: 2, cardIds: ['egg1', 'egg2'] })],
      outOf: [],
      unclear: []
    };
    const review = buildTalkReview(result, cards, templates, NOW);
    expect(review.notHeard.map((row) => row.id)).toEqual(['tofu', 'milk']);
    const egg1 = review.confirmed.find((row) => row.id === 'egg1');
    const egg2 = review.confirmed.find((row) => row.id === 'egg2');
    expect(egg1.quantity).toBe(2);
    expect(egg2.mergedAway).toBe(true);
  });

  it('removes a card it says they are out of', () => {
    const result = { items: [], outOf: [{ heard: 'the moo juice is gone', name: 'Moo Juice', cardIds: ['milk'] }], unclear: [] };
    const review = buildTalkReview(result, cards, templates, NOW);
    expect(review.notHeard.find((row) => row.id === 'milk').saidOutOf).toBe(true);
  });

  it('ignores a card id it made up, and falls back to the name', () => {
    const result = { items: [said({ name: 'Milk', cardIds: ['nope'] })], outOf: [], unclear: [] };
    const review = buildTalkReview(result, cards, templates, NOW);
    expect(review.confirmed.map((row) => row.id)).toEqual(['milk']);
  });

  it('shows the reader ids and names only', async () => {
    const { cardsForReader } = await import('../../../src/store/fridge/talkReview');
    expect(cardsForReader([{ id: 'a', title: ' Milk ', expiryDate: 'x', quantity: 2 }, { id: 'b' }]))
      .toEqual([{ id: 'a', title: 'Milk' }]);
  });
});
