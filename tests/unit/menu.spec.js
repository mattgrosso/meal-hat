import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { buyListWrites, mirrorMenuFeed, sameMirrorFeed, cardCounts, cardIsHere, cookedPatch, dinnerStatus, hasSettled, jobIsLive, menuIsStale, menuNow, menuRequest, storedMenu } from '../../src/store/menu.js';

const require = createRequire(import.meta.url);
const { buildMenuPrompt, checkMenu, menuRequestError } = require('../../aws-lambda/menu.js');
const { pantryRequestError } = require('../../aws-lambda/pantry.js');

// Matt, 2026-12-16: "None of our recipes should be seen as locked. I want to
// hand total control of our meals over to Claude and have you derive meals
// based on what we have."

const NOW = new Date(2026, 11, 16, 17, 0);
const inDays = (n) => new Date(NOW.getTime() + n * 86400000).toISOString();
const timers = {
  pasta: { title: 'Rotini or Farfalle', expiryDate: inDays(300), shelfStable: true },
  pesto: { title: 'Pesto', expiryDate: inDays(3), seenAt: inDays(0) },
  mozz: { title: 'Mozzarella', expiryDate: inDays(6), quantity: 1 },
  dogs: { title: 'Hot Dogs', expiryDate: inDays(9), quantity: 2 },
  seen: { title: 'Cheddar Cheese', expiryDate: inDays(-2), seenAt: inDays(-1) }
};
const catalog = { m: { id: 'm', name: 'Mozzarella', packageSize: 4, defaultUnits: 'cups' }, p: { id: 'p', name: 'Pesto', defaultUnits: 'jar' }, r: { id: 'r', name: 'Rotini or Farfalle' } };
const dinner = (name, uses, extra = {}) => ({ id: name, name, kind: 'standby', minutes: 20, uses, steps: [{ title: 'a', text: 'b' }], ...extra });

describe('what is in the house', () => {
  it('every card is in the house until it is taken off; a guessed date decides nothing', () => {
    expect(cardIsHere(timers.mozz, NOW)).toBe(true);
    expect(cardIsHere({ title: 'Ricotta', expiryDate: inDays(-40) }, NOW)).toBe(true);
    expect(cardIsHere(timers.seen, NOW)).toBe(true);
    expect(cardIsHere({ expiryDate: inDays(4) }, NOW)).toBe(false);
    expect(cardIsHere(null, NOW)).toBe(false);
    expect(cardCounts(timers, NOW)).toEqual({ pasta: 1, pesto: 1, mozz: 1, dogs: 2, seen: 1 });
  });
});

describe('what Claude is sent', () => {
  const meals = { a: { id: 'a', name: 'Pesto Pasta', lastDrawn: '2026-12-07', ingredients: [{ groceryItemId: 'r', quantity: 1 }, { groceryItemId: 'p', quantity: 1 }] } };
  const { pantry } = menuRequest({
    timers,
    catalog,
    meals,
    recipes: { a: { minutes: 20 } },
    log: { x: { mealId: 'a', name: 'Pesto Pasta', date: '2026-12-10', tookMinutes: 24 }, old: { name: 'Old', date: '2026-10-01' } },
    tried: { t1: { name: 'Baked cavatappi', verdict: 'again' }, t2: { name: 'Fritters', verdict: 'no' } },
    passes: { p1: { name: 'Lasagna', date: '2026-12-14' }, p2: { name: 'Lasagna', date: '2026-12-15' }, p3: { name: 'Tacos', date: '2026-12-15' } },
    missing: { m1: { food: 'Ham', dinner: 'Grilled Cheese', date: '2026-12-15' } },
    now: NOW
  });
  it('is every card in the house, with what a package holds', () => {
    expect(pantry.kind).toBe('menu');
    expect(pantry.inventory.map((c) => c.id)).toEqual(['pasta', 'pesto', 'mozz', 'dogs', 'seen']);
    expect(pantry.inventory.find((c) => c.id === 'mozz')).toEqual({ id: 'mozz', title: 'Mozzarella', quantity: 1, unit: '4 cups' });
    expect(pantry.inventory.find((c) => c.id === 'pasta').pantry).toBe(true);
    expect(JSON.stringify(pantry.inventory)).not.toMatch(/daysLeft|"seen":/);
  });

  // Carrie, 2026-12-29: "anytime we make something you should ask if and how
  // we modify the recipe". The menu hears how, in their words.
  it('tells the menu how a dinner was changed from the recipe', () => {
    const log = {
      a: { name: 'Grilled Cheese and Soup', date: '2026-12-14', tookMinutes: 18, changed: { said: 'Swiss instead of cheddar,\n no soup' } },
      b: { name: 'Pizza Toast', date: '2026-12-13', offMenu: true, said: 'pizza toast, no olives', instead: { name: 'Pesto Pasta' } },
      c: { name: 'Leftovers', date: '2026-12-12', offMenu: true, said: 'leftovers' }
    };
    expect(menuRequest({ timers, log, now: NOW }).pantry.recent).toEqual([
      '2026-12-14: Grilled Cheese and Soup (took 18 minutes), changed from the recipe: "Swiss instead of cheddar, no soup"',
      '2026-12-13: Pizza Toast, made instead of the menu\'s Pesto Pasta: "pizza toast, no olives"',
      '2026-12-12: Leftovers'
    ]);
  });

  it('names the foods the house keeps in, and the plan is told to restock them', () => {
    const cat = { ...catalog, c: { id: 'c', name: 'Coffee', staple: true }, e: { id: 'e', name: 'Eggs', staple: true, notShopped: true }, o: { id: 'o', name: 'Oat milk', staple: true } };
    const sent = menuRequest({ timers, catalog: cat, now: NOW }).pantry;
    expect(sent.stocked).toEqual(['Coffee', 'Oat milk']);
    expect(menuRequest({ timers, catalog, now: NOW }).pantry.stocked).toBeUndefined();
  });
  it('is their meals as taste, what they ate, and what they said', () => {
    expect(pantry.meals).toEqual([{ name: 'Pesto Pasta', ingredients: [{ name: 'Rotini or Farfalle', quantity: 1, units: '' }, { name: 'Pesto', quantity: 1, units: 'jar' }], minutes: 20, lastHad: '2026-12-10' }]);
    expect(pantry.recent).toEqual(['2026-12-10: Pesto Pasta (took 24 minutes)']);
    expect(pantry.keepers).toEqual(['Baked cavatappi']);
    expect(pantry.declined).toEqual(['Fritters: tried it, not for them', 'Lasagna: passed on 2 times lately']);
    expect(pantry.missing).toEqual(['2026-12-15: no Ham (for Grilled Cheese)']);
    expect(pantry.today).toBe('2026-12-16');
  });
  it('passes the service\'s own check, and the prompt says recipes are not locked', () => {
    expect(pantryRequestError({ ...pantry, inventory: [...pantry.inventory, ...pantry.inventory.map((c) => ({ ...c, id: `${c.id}2` }))] })).toBeNull();
    expect(menuRequestError({ ...pantry, inventory: pantry.inventory.slice(0, 2) }).error).toMatch(/fridge check/);
    const prompt = buildMenuPrompt(pantry);
    expect(prompt).toMatch(/not as fixed recipes/);
    expect(prompt).toMatch(/\[mozz\] Mozzarella \(count 1; one package is 4 cups\)/);
    expect(prompt).not.toMatch(/days left|past its date/);
    expect(prompt).toMatch(/\[pesto\] Pesto \(count 1\)/); // a placeholder date is not a use-by date
    expect(prompt).toMatch(/Carrie is vegetarian/);
    expect(prompt).toMatch(/a large 43-year-old man/); // who eats, so it can size dinners
  });
  it('carries what the cook said about how much there was', () => {
    const { pantry: said } = menuRequest({
      timers,
      catalog,
      meals,
      log: {
        a: { name: 'Pesto Pasta', date: '2026-12-14', amount: 'little', used: [{ title: 'Cavatappi', amount: '1 lb' }, { title: 'Pesto', amount: 'half the jar' }] },
        b: { name: 'Tacos', date: '2026-12-15', amount: 'much' },
        c: { name: 'Soup', date: '2026-12-15' },
        d: { name: 'Stew', date: '2026-09-01', amount: 'much' }
      },
      now: NOW
    });
    expect(said.amounts).toEqual(['2026-12-15: Tacos: too much', '2026-12-14: Pesto Pasta: too little (drew on 1 lb Cavatappi, half the jar Pesto)']);
    expect(menuRequestError(said)).toBeNull();
    expect(buildMenuPrompt(said)).toMatch(/HOW MUCH THERE WAS[^\n]*\n- 2026-12-15: Tacos: too much/);
    expect(pantry.amounts).toBeUndefined(); // nothing said, nothing sent
  });

  // Matt, 2026-12-22: "we can say whether we liked it or not, and leave a comment".
  it('sends what each person said after dinner', () => {
    const { pantry: said } = menuRequest({
      timers,
      catalog,
      meals,
      log: {
        a: { name: 'Tortellini Soup', date: '2026-12-15', reviews: { matt: { liked: 'yes', comment: 'More  garlic next time', at: 1 }, carrie: { liked: 'no', at: 2 }, nat: { skipped: true, at: 3 } } },
        b: { name: 'Tacos', date: '2026-12-14', reviews: { matt: { skipped: true, at: 1 } } }
      },
      now: NOW
    });
    expect(said.reviews).toEqual(['2026-12-15: Tortellini Soup: one liked it: "More garlic next time"; one did not like it']);
    expect(menuRequestError(said)).toBeNull();
    expect(buildMenuPrompt(said)).toMatch(/WHAT THEY SAID AFTER DINNER[^\n]*\n- 2026-12-15: Tortellini Soup/);
    expect(pantry.reviews).toBeUndefined();
  });
});

describe('the menu against the house as it stands', () => {
  const menu = {
    madeFor: 5,
    dinners: [
      dinner('Pesto Pasta', [{ cardId: 'pasta', amount: '1 lb', packages: 1 }, { cardId: 'pesto', amount: 'half the jar', packages: 0.5 }]),
      dinner('Pizza', [{ cardId: 'mozz', amount: '3 cups', packages: 0.75 }]),
      dinner('Caprese pasta', [{ cardId: 'pasta', amount: '1 lb', packages: 1 }, { cardId: 'mozz', amount: '2 cups', packages: 0.5 }]),
      dinner('Hot Dogs', [{ cardId: 'dogs', amount: '1 pack', packages: 1 }]),
      dinner('Lasagna', [{ cardId: 'gone', amount: '15 oz', packages: 1 }])
    ]
  };
  it('says which dinners can be made tonight, and how many together', () => {
    const now = menuNow(menu, timers, NOW);
    expect(now.dinners.map((d) => [d.name, d.canMake])).toEqual([['Pesto Pasta', true], ['Pizza', true], ['Caprese pasta', true], ['Hot Dogs', true], ['Lasagna', false]]);
    // The pasta and the mozzarella are each spent once: caprese pasta cannot follow the other two.
    expect(now.together).toBe(3);
    expect(now.inOrder).toEqual(['Pesto Pasta', 'Pizza', 'Hot Dogs']);
  });
  it('"about half a bag" is not a measurement: within 15% counts', () => {
    expect(dinnerStatus(dinner('x', [{ cardId: 'mozz', packages: 1.1 }]), { mozz: 1 }).canMake).toBe(true);
    expect(dinnerStatus(dinner('x', [{ cardId: 'mozz', packages: 1.5 }]), { mozz: 1 })).toEqual({ canMake: false, lacking: ['mozz'] });
    expect(dinnerStatus(dinner('x', []), {}).canMake).toBe(false);
  });
  it('cooking takes the food out: part of a card, or the whole card', () => {
    const { patch, used } = cookedPatch(menu.dinners[0], timers, NOW);
    expect(patch).toEqual({ pasta: null, 'pesto/quantity': 0.5 });
    expect(used).toEqual([{ title: 'Rotini or Farfalle', amount: '1 lb', left: 0 }, { title: 'Pesto', amount: 'half the jar', left: 0.5 }]);
    expect(cookedPatch(menu.dinners[4], timers, NOW).patch).toEqual({}); // a card already gone is skipped
    expect(cookedPatch(menu.dinners[3], timers, NOW).patch).toEqual({ 'dogs/quantity': 1 });
  });
  it('is stale when the house changed after it was made, and one asker is enough', () => {
    expect(menuIsStale(null, 0)).toBe(true);
    expect(menuIsStale(menu, 5)).toBe(false);
    expect(menuIsStale(menu, 6)).toBe(true);
    expect(hasSettled(1000, 1000 + 30000)).toBe(false); // a receipt is still going in
    expect(hasSettled(1000, 1000 + 91000)).toBe(true);
    expect(jobIsLive({ startedAt: 1000 }, 1000 + 60000)).toBe(true);
    expect(jobIsLive({ startedAt: 1000 }, 1000 + 7 * 60000)).toBe(false);
    expect(storedMenu({ menu: { note: 'n', dinners: [1], buy: [2] } }, { wanted: 9, now: 10 })).toEqual({ madeAt: 10, madeFor: 9, note: 'n', dinners: [1], buy: [2], tryNext: [] });
  });
});

describe('what comes back is checked, not trusted', () => {
  const inventory = [{ id: 'a', title: 'Pasta', quantity: 1 }, { id: 'b', title: 'Pesto', quantity: 0.5 }];
  const step = { title: 'Boil the water', text: 'Big pot, salted.', timerLabel: '', timerMinutes: 0 };
  const timed = { title: 'Drop the pasta', text: 'Stir once.', timerLabel: 'Pasta', timerMinutes: 9 };
  const good = { name: 'Pesto Pasta', kind: 'standby', basedOn: 'Pesto Pasta', minutes: 20, line: 'Any shape.', uses: [{ cardId: 'a', amount: '1 lb', packages: 1 }, { cardId: 'b', amount: 'the rest', packages: 0.55 }], basics: ['salt'], forCarrie: '', steps: [step, timed], finish: 'Bowls.' };
  it('keeps a dinner that draws on real cards, with its timers', () => {
    const { menu, dropped } = checkMenu({ note: 'ok', dinners: [good], buy: [{ name: 'Milk', amount: '1 gal', why: 'out of it' }, { name: '', amount: '', why: '' }] }, inventory);
    expect(dropped).toEqual([]);
    expect(menu.dinners[0]).toMatchObject({ id: 'd1', name: 'Pesto Pasta', minutes: 20, uses: [{ cardId: 'a', title: 'Pasta', packages: 1 }, { cardId: 'b', title: 'Pesto', packages: 0.5 }] });
    expect(menu.dinners[0].steps).toEqual([{ title: 'Boil the water', text: 'Big pot, salted.' }, { title: 'Drop the pasta', text: 'Stir once.', timer: { label: 'Pasta', minutes: 9 } }]);
    expect(menu.buy).toEqual([{ name: 'Milk', amount: '1 gal', why: 'out of it', shop: 'store' }]);
  });
  it('drops a dinner that names a card that is not there, wants too much, or repeats', () => {
    const { menu, dropped } = checkMenu({
      dinners: [
        { ...good, name: 'Ghost', uses: [{ cardId: 'zz', amount: '1', packages: 1 }] },
        { ...good, name: 'Greedy', uses: [{ cardId: 'a', amount: '3 lb', packages: 3 }] },
        { ...good, name: 'Empty', uses: [] },
        good,
        { ...good }
      ],
      buy: []
    }, inventory);
    expect(menu.dinners.map((d) => d.name)).toEqual(['Pesto Pasta']);
    expect(dropped).toHaveLength(4);
  });
  it('keeps early work only when it is a few minutes that make dinner quicker', () => {
    const ahead = { minutes: 10, what: 'Marinate the tofu.', hoursBefore: 4, thenMinutes: 15 };
    const keep = checkMenu({ dinners: [{ ...good, ahead }] }, inventory).menu.dinners[0];
    expect(keep.ahead).toEqual(ahead);
    for (const bad of [{ ...ahead, minutes: 0 }, { ...ahead, minutes: 40 }, { ...ahead, thenMinutes: 25 }, { ...ahead, what: '' }, { ...ahead, hoursBefore: 30 }]) {
      expect(checkMenu({ dinners: [{ ...good, ahead: bad }] }, inventory).menu.dinners[0].ahead).toBeUndefined();
    }
  });
});

describe('the shopping list follows the menu', () => {
  let n = 0;
  const newId = () => `id${++n}`;
  const catalog = { g: { id: 'g', name: 'Garlic', defaultAisle: 4, defaultUnits: 'head' }, a: { id: 'a', name: 'Avocado' } };
  const menu = { madeAt: 200, buy: [{ name: 'Garlic', amount: '1 head', why: 'aglio e olio' }, { name: 'Avocados', amount: '2', why: 'burgers' }, { name: 'Potato gnocchi', amount: '1 package', why: 'a new one' }] };
  it('puts each food on the list once, adds a new food to the catalog, and clears the last menu\'s unbought rows', () => {
    n = 0;
    const shoppingList = {
      mine: { id: 'mine', groceryId: 'a', source: 'manual', purchased: false }, // his own row for avocados: left, and not doubled
      old: { id: 'old', groceryId: 'x', source: 'manual', purchased: false, menuStamp: 100 }, // last menu's, unbought: goes
      bought: { id: 'bought', groceryId: 'y', source: 'manual', purchased: true, menuStamp: 100 } // last menu's, bought: stays
    };
    const { writes, added, removed } = buyListWrites(menu, { catalog, shoppingList, newId });
    expect(removed).toBe(1);
    expect(writes['shopping-list/old']).toBeNull();
    expect(writes['shopping-list/bought']).toBeUndefined();
    expect(added).toBe(2);
    const rows = Object.values(writes).filter((w) => w && w.groceryId);
    const gnocchi = Object.values(writes).find((w) => w && w.name === 'Potato gnocchi');
    expect(rows.map((r) => r.groceryId).sort()).toEqual(['g', gnocchi.id].sort());
    expect(rows.find((r) => r.groceryId === 'g')).toMatchObject({ aisle: 4, units: 'head', source: 'manual', purchased: false, menuStamp: 200, fromMenu: '1 head: aglio e olio' });
    expect(writes[`grocery-catalog/${gnocchi.id}`]).toBe(gnocchi);
  });
  it('is safe to run twice: the same menu adds nothing more', () => {
    n = 0;
    const first = buyListWrites(menu, { catalog, shoppingList: {}, newId });
    const list = {}; const cat = { ...catalog };
    for (const [path, value] of Object.entries(first.writes)) (path.startsWith('shopping-list/') ? list : cat)[path.split('/')[1]] = value;
    const second = buyListWrites(menu, { catalog: cat, shoppingList: list, newId });
    expect(second.added).toBe(0);
    expect(second.removed).toBe(0);
    expect(second.writes).toEqual({});
  });
});

describe('the Magic Mirror', () => {
  it('shows how many dinners the house holds and a few that can be made, quick ones first', () => {
    const later = new Date(Date.now() + 30 * 86400000).toISOString();
    const timers = { a: { title: 'A', expiryDate: later }, b: { title: 'B', expiryDate: later } };
    const step = { title: 's', text: 't' };
    const menu = {
      dinners: [
        { id: 'd1', name: 'Pizza', minutes: 70, uses: [{ cardId: 'a', packages: 0.2 }], steps: [step] },
        { id: 'd2', name: 'Hot Dogs', minutes: 15, uses: [{ cardId: 'b', packages: 0.5 }], steps: [step] },
        { id: 'd3', name: 'Lasagna', minutes: 75, uses: [{ cardId: 'gone', packages: 1 }], steps: [step] }
      ]
    };
    const feed = mirrorMenuFeed(menu, timers);
    expect(feed).toEqual({ upcoming: [], tonight: { count: 2, dinners: [{ id: 'd2', name: 'Hot Dogs', minutes: 15 }, { id: 'd1', name: 'Pizza', minutes: 70 }] } });
    expect(sameMirrorFeed({ ...feed, updatedAt: 5 }, feed)).toBe(true);
    expect(sameMirrorFeed(null, feed)).toBe(false);
  });
});
