import { describe, it, expect } from 'vitest';
import { shopsFor, foodNamed, talkRequest, applyTalk, lessonLines, SKIP_DAYS, howAdded, inTheHouse } from '@/store/listTalk.js';
import { buyListWrites } from '@/store/menu.js';

// 2026-12-21, Matt: "I'm really surprised you think we need eggs. I counted
// two cartons" and, of a hand-added cheddar, "I really doubt someone did."

const now = new Date('2026-12-17T15:00:00');
const catalog = {
  eggs: { id: 'eggs', name: 'Eggs', staple: true },
  milk: { id: 'milk', name: 'Milk' },
  feta: { id: 'feta', name: 'Feta' },
  cheez: { id: 'cheez', name: 'Cheezits' }
};
const shoppingList = {
  'stock-eggs': { id: 'stock-eggs', groceryId: 'eggs', quantity: 1, source: 'stock', runningLow: '2026-12-19', purchased: false },
  m1: { id: 'm1', groceryId: 'feta', quantity: 1, source: 'manual', menuStamp: 99, purchased: false },
  h1: { id: 'h1', groceryId: 'cheez', quantity: 1, source: 'manual', purchased: false },
  done: { id: 'done', groceryId: 'milk', quantity: 1, source: 'manual', purchased: true }
};
let n = 0;
const newId = () => `new${++n}`;

describe('talking about the list', () => {
  it('sends the open rows with why each is there, the foods it knows and the lessons', () => {
    const request = talkRequest({ shoppingList, catalog, lessons: { l1: { id: 'l1', text: 'We buy the big tub of yogurt.' } }, message: 'We get eggs delivered', now });
    expect(request.pantry.kind).toBe('talk');
    expect(request.pantry.rows.map((r) => [r.name, r.source])).toEqual([['Cheezits', 'manual'], ['Feta', 'menu'], ['Eggs', 'stock']]);
    expect(request.rowKeys).toEqual(['h1', 'm1', 'stock-eggs']);
    expect(request.pantry.foods).toContain('Milk');
    expect(request.pantry.lessons).toEqual([{ id: 'l1', text: 'We buy the big tub of yogurt.' }]);
  });

  it('"we get eggs delivered": eggs come off now and never go back on', () => {
    const request = talkRequest({ shoppingList, catalog, message: 'We get eggs delivered', now });
    const result = {
      reply: "Got it, I've taken eggs off and won't add them again.",
      changes: [{ op: 'remove', row: 'r2', food: '', quantity: 0 }],
      lessons: [{ text: 'Eggs come from a delivery service; never put them on the list.', effect: 'never', foods: ['eggs'] }],
      forget: []
    };
    const { writes, done } = applyTalk(result, request, { shoppingList, catalog, lessons: {}, newId, now });
    expect(writes['shopping-list/stock-eggs']).toBeNull();
    expect(writes['grocery-catalog/eggs/notShopped']).toBe(true);
    const lesson = Object.entries(writes).find(([k]) => k.startsWith('list-lessons/'))[1];
    expect(lesson).toMatchObject({ effect: 'never', foods: ['eggs'] });
    expect(done).toEqual(['Took Eggs off', 'Will remember: Eggs come from a delivery service; never put them on the list.']);

    // And every place that adds food on its own now leaves eggs alone.
    const learned = { ...catalog, eggs: { ...catalog.eggs, notShopped: true } };
    expect(shopsFor(learned.eggs, now)).toBe(false);
    const menuWrites = buyListWrites({ madeAt: 5, buy: [{ name: 'Eggs', amount: '1 dozen' }] }, { catalog: learned, shoppingList: {}, newId });
    expect(Object.values(menuWrites).filter((w) => w && w.groceryId === 'eggs')).toHaveLength(0);
  });

  it('hands a request to change the app back for filing, and applies nothing for it', () => {
    const request = talkRequest({ shoppingList, catalog, message: 'the ask-about items should be at the top', now });
    const result = { reply: 'Passed on.', changes: [], lessons: [], forget: [], forTheApp: 'Put the things to ask about at the top of the shopping list.' };
    const out = applyTalk(result, request, { shoppingList, catalog, lessons: {}, newId, now });
    expect(out.writes).toEqual({});
    expect(out.forTheApp).toBe('Put the things to ask about at the top of the shopping list.');
    expect(applyTalk({ reply: 'ok', changes: [], lessons: [], forget: [] }, request, { shoppingList, catalog, lessons: {}, newId, now }).forTheApp).toBe('');
  });

  it('a one-off removal of a row the app added keeps it off for a week, not for good', () => {
    const request = talkRequest({ shoppingList, catalog, message: "we don't need feta this week", now });
    const { writes } = applyTalk({ reply: 'Done', changes: [{ op: 'remove', row: 'r1', food: '', quantity: 0 }], lessons: [], forget: [] }, request, { shoppingList, catalog, lessons: {}, newId, now });
    expect(writes['shopping-list/m1']).toBeNull();
    expect(writes['grocery-catalog/feta/skippedUntil']).toBe('2026-12-24');
    expect(shopsFor({ skippedUntil: '2026-12-24' }, now)).toBe(false);
    expect(shopsFor({ skippedUntil: '2026-12-24' }, new Date('2026-12-25T09:00:00'))).toBe(true);
    expect(SKIP_DAYS).toBe(7);
  });

  it('a row he added by hand just goes; adding a new food puts it in the catalog', () => {
    const request = talkRequest({ shoppingList, catalog, message: 'no cheezits, but add 2 oat milks', now });
    const { writes, done } = applyTalk({
      reply: 'Done',
      changes: [{ op: 'remove', row: 'r0', food: '', quantity: 0 }, { op: 'add', row: '', food: 'oat milk', quantity: 2 }],
      lessons: [],
      forget: []
    }, request, { shoppingList, catalog, lessons: {}, newId, now });
    expect(writes['shopping-list/h1']).toBeNull();
    expect(writes['grocery-catalog/cheez/skippedUntil']).toBeUndefined();
    const food = Object.entries(writes).find(([k, v]) => k.startsWith('grocery-catalog/') && v && v.name)[1];
    expect(food.name).toBe('Oat milk');
    const row = Object.entries(writes).find(([k, v]) => k.startsWith('shopping-list/') && v && v.groceryId === food.id)[1];
    expect(row).toMatchObject({ quantity: 2, source: 'manual', purchased: false });
    expect(done).toEqual(['Took Cheezits off', 'Added Oat milk']);
  });

  it('ignores rows and lessons it was never shown', () => {
    const request = talkRequest({ shoppingList, catalog, message: 'x', now });
    const { writes } = applyTalk({ reply: '', changes: [{ op: 'remove', row: 'r9', food: '', quantity: 0 }, { op: 'quantity', row: 'r0', food: '', quantity: 0 }], lessons: [], forget: ['nope'] }, request, { shoppingList, catalog, lessons: {}, newId, now });
    expect(writes).toEqual({});
  });

  it('forgetting a "never" lesson lets the food back on, unless another lesson still says never', () => {
    const lessons = {
      a: { id: 'a', text: 'Eggs are delivered.', effect: 'never', foods: ['eggs'] },
      b: { id: 'b', text: 'Never buy milk, we have a cow.', effect: 'never', foods: ['milk'] },
      c: { id: 'c', text: 'Milk comes from the farm stand.', effect: 'never', foods: ['milk'] }
    };
    const request = talkRequest({ shoppingList, catalog, lessons, message: 'we buy eggs and milk again now', now });
    const { writes } = applyTalk({ reply: 'OK', changes: [], lessons: [], forget: ['a', 'b'] }, request, { shoppingList, catalog, lessons, newId, now });
    expect(writes['list-lessons/a']).toBeNull();
    expect(writes['grocery-catalog/eggs/notShopped']).toBeNull();
    expect(writes['grocery-catalog/milk/notShopped']).toBeUndefined(); // lesson c still covers milk
    expect(lessonLines(lessons)).toHaveLength(3);
  });

  it('finds foods by meaning-ish names', () => {
    expect(foodNamed(catalog, 'eggs').id).toBe('eggs');
    expect(foodNamed(catalog, 'EGG').id).toBe('eggs');
    expect(foodNamed(catalog, 'cheezits').id).toBe('cheez');
    expect(foodNamed(catalog, 'butter')).toBeNull();
    expect(foodNamed(catalog, 'oat milk')).toBeNull();
    expect(foodNamed({ f: { id: 'f', name: 'Crumbled feta' } }, 'feta').id).toBe('f');
    expect(foodNamed({ a: { id: 'a', name: 'Chocolate Milk' }, b: { id: 'b', name: 'Oat Milk' } }, 'milk')).toBeNull();
  });
});

describe('Something new on the list', async () => {
  const { buyListWrites, menuRequest, storedMenu } = await import('@/store/menu.js');
  const menuLambda = await import('../../aws-lambda/menu.js');
  const checkMenu = menuLambda.checkMenu || menuLambda.default.checkMenu;
  const buildMenuPrompt = menuLambda.buildMenuPrompt || menuLambda.default.buildMenuPrompt;
  let k = 0;
  const id = () => `n${++k}`;
  const tryNext = [{ name: 'Coconut Chickpea Curry', line: 'Chickpeas and spinach in a mild coconut sauce over rice.', minutes: 30, buy: [{ name: 'Coconut milk', amount: '1 can' }, { name: 'Eggs', amount: '6' }, { name: 'Chickpeas', amount: '2 cans' }] }];

  it('keeps one or two dinners to try, each with something to buy, none already on the menu', () => {
    const parsed = { note: '', dinners: [], buy: [], tryNext: [...tryNext, { name: 'Nothing to buy', line: '', minutes: 20, buy: [] }, { name: 'Third', line: '', minutes: 20, buy: [{ name: 'x', amount: '1' }] }, { name: 'Fourth', line: '', minutes: 20, buy: [{ name: 'y', amount: '1' }] }] };
    const { menu } = checkMenu(parsed, []);
    expect(menu.tryNext.map((t) => t.name)).toEqual(['Coconut Chickpea Curry', 'Third']);
    expect(storedMenu({ menu }, { now: 1 }).tryNext).toHaveLength(2);
  });

  it('puts what each needs on the list under its name, skipping food they never buy', () => {
    const catalog = { eggs: { id: 'eggs', name: 'Eggs', notShopped: true }, cm: { id: 'cm', name: 'Coconut Milk', defaultAisle: 6 } };
    const { writes } = buyListWrites({ madeAt: 7, buy: [], tryNext }, { catalog, shoppingList: {}, newId: id });
    const rows = Object.values(writes).filter((w) => w && w.groceryId);
    expect(rows.map((r) => [catalog[r.groceryId]?.name || writes[`grocery-catalog/${r.groceryId}`]?.name, r.tryFor])).toEqual([
      ['Coconut Milk', 'Coconut Chickpea Curry'],
      ['Chickpeas', 'Coconut Chickpea Curry']
    ]);
    expect(rows[0]).toMatchObject({ aisle: 6, menuStamp: 7, tryLine: 'Chickpeas and spinach in a mild coconut sauce over rice.', fromMenu: '1 can: for Coconut Chickpea Curry' });
  });

  it('a dinner he said yes to keeps its food on the list through the next menu, in the aisles', () => {
    const shoppingList = { y: { id: 'y', groceryId: 'cm', quantity: 1, purchased: false, menuStamp: 3, tryFor: 'Coconut Chickpea Curry', tryConfirmed: true }, old: { id: 'old', groceryId: 'x', quantity: 1, purchased: false, menuStamp: 3 } };
    const catalog = { cm: { id: 'cm', name: 'Coconut Milk' }, cp: { id: 'cp', name: 'Chickpeas' } };
    const { writes } = buyListWrites({ madeAt: 9, buy: [], tryNext }, { catalog, shoppingList, newId: id });
    expect(writes['shopping-list/y']).toBeUndefined();
    expect(writes['shopping-list/old']).toBeNull();
    const chickpeas = Object.values(writes).find((w) => w && w.groceryId && w.tryFor);
    expect(chickpeas.tryConfirmed).toBe(true);
  });

  it('tells the next menu what it chose, and what they turned down', () => {
    const timers = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`t${i}`, { title: `Food ${i}`, quantity: 1, expiryDate: '2027-01-30' }]));
    const { pantry } = menuRequest({ timers, chosen: [...tryNext, { name: 'Fennel Gratin', line: 'x', buy: [] }], turnedDown: { a: { name: 'Fennel Gratin', date: '2026-12-17' } }, now: new Date('2026-12-17T12:00:00') });
    expect(pantry.chosen).toEqual(['Coconut Chickpea Curry: Chickpeas and spinach in a mild coconut sauce over rice. (needs Coconut milk, Eggs, Chickpeas)']);
    expect(pantry.declined).toContain('Fennel Gratin: offered as something new; they said no');
    const prompt = buildMenuPrompt({ ...pantry, inventory: pantry.inventory });
    expect(prompt).toContain('SOMETHING NEW YOU ALREADY CHOSE');
    expect(prompt).toContain('hate cilantro');
  });
});
describe('what the list conversation is told about a row', () => {
  it('says where and when a hand-added row came from, or that nothing was recorded', () => {
    expect(howAdded({ source: 'manual' })).toBe('nothing recorded about who put it on or when');
    expect(howAdded({ source: 'manual', addedOn: 'wall', addedAt: new Date(2026, 11, 21, 9).getTime() })).toBe('put on on the kitchen tablet on 2026-12-21');
    expect(howAdded({ source: 'manual', menuStamp: 5, fromMenu: '1 lb: brings back hamburgers' })).toBe('1 lb: brings back hamburgers');
  });
  it('says what the house holds of the food', () => {
    const timers = { a: { title: 'Eggs', quantity: 1.67 }, b: { title: 'Egg Salad' }, c: { title: 'Milk' } };
    expect(inTheHouse('Eggs', timers)).toBe('the house has Eggs x1.67, Egg Salad x1');
    expect(inTheHouse('Cheddar Cheese', timers)).toBe('no card for it in the house');
    const request = talkRequest({ shoppingList: { r: { groceryId: 'e', quantity: 1, source: 'manual', menuStamp: 9, fromMenu: '1 dozen: shakshuka' } }, catalog: { e: { id: 'e', name: 'Eggs' } }, message: 'why eggs?', timers });
    expect(request.pantry.rows[0].why).toBe('1 dozen: shakshuka; the house has Eggs x1.67, Egg Salad x1');
  });
});
