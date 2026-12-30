import { describe, it, expect } from 'vitest';
import { creameryWeek, openOrder, boughtAt, movePatch, creameryItemUrl, creameryPhotoUrl, orderMessage, smsLink, nextOpenDelivery, packagesFor, orderPlan, turns, changeSummary, readAgo, houseName, deliveriesToTakeIn, takeInLines } from '@/store/creamery.js';
import { menuRequest, buyListWrites, storedMenu, shopPlanDue, shopPlanWrites } from '@/store/menu.js';
import { dueNotices } from '../../aws-lambda/push/plan.mjs';
import menuLambda from '../../aws-lambda/menu.js';
import creameryLambda from '../../aws-lambda/creamery.js';

// 2026-12-21: the real order, read from the creamery's own page.

// Matt, 2026-12-17: the planner should suggest things from the creamery, "but
// we need to update our order by a certain date", "Carrie will eat meat from
// the creamery", and "the app should keep track of where it told me to buy
// things."
const { checkMenu, buildMenuPrompt } = menuLambda;
const { creameryItems, creamerySection } = creameryLambda;
const thursday = new Date('2026-12-17T15:00:00');
const later = '2027-06-01T00:00:00.000Z';

describe('the creamery order', () => {
  it('closes Monday and arrives Thursday; on a Monday it closes today', () => {
    expect(creameryWeek(thursday)).toEqual({ orderBy: '2026-12-21', arrives: '2026-12-24' });
    expect(creameryWeek(new Date('2026-12-21T09:00:00'))).toEqual({ orderBy: '2026-12-21', arrives: '2026-12-24' });
    expect(creameryLambda.creameryWeek('2026-12-22')).toEqual({ orderBy: '2026-12-28', arrives: '2026-12-31' });
  });

  it('a row whose order closed rolls to the next one', () => {
    expect(openOrder([{ orderBy: '2026-12-14' }], thursday)).toEqual({ orderBy: '2026-12-21', arrives: '2026-12-24' });
    expect(openOrder([{ orderBy: '2026-12-21' }], thursday).orderBy).toBe('2026-12-21');
  });

  it('a tick records where it was bought; a row can move by hand', () => {
    expect(boughtAt({ shop: 'creamery' }, '2026-12-17')).toEqual({ shop: 'creamery', on: '2026-12-17' });
    expect(boughtAt({}, '2026-12-17')).toEqual({ shop: 'store', on: '2026-12-17' });
    expect(movePatch({}, true, thursday)).toEqual({ shop: 'creamery', orderBy: '2026-12-21', arrives: '2026-12-24' });
    expect(movePatch({ shop: 'creamery' }, false)).toEqual({ shop: null, orderBy: null, arrives: null, creameryId: null });
    expect(creameryItemUrl('123', 'Chicken - Thighs')).toBe('https://store.southmountaincreamery.com/p/shop/item/123/chicken-thighs');
  });
});

describe('the order as a message for Carrie', () => {
  it('names the deadline, then each item with how many and its page', () => {
    const text = orderMessage({
      orderBy: '2026-12-21',
      items: [
        { name: 'Chicken Thighs', amount: '2 lb', url: 'https://store.southmountaincreamery.com/p/shop/item/11/chicken-thighs' },
        { name: 'Salmon', amount: '', url: '' },
        { name: '' }
      ]
    });
    expect(text).toBe([
      'Creamery order, closes Monday, December 21:',
      '',
      '- Chicken Thighs (2 lb)',
      '  https://store.southmountaincreamery.com/p/shop/item/11/chicken-thighs',
      '- Salmon'
    ].join('\n'));
    expect(smsLink('a & b')).toBe('sms:&body=a%20%26%20b');
  });
});

describe('the menu and the creamery', () => {
  const items = creameryItems([
    { ID: 11, Name: 'Chicken - Thighs - Boneless', Price: 8.26, Measurement: '1.00 lb', Categories: [{ parent: { name: 'Meat & Seafood' } }] },
    { ID: 12, Name: 'Whole Milk', Price: 4, Measurement: '0.50 gal', Categories: [{ parent: { name: 'Dairy' } }] },
    { ID: 13, Name: 'Kale', Price: 3, Measurement: '1.00 bunch', Categories: [{ parent: { name: 'Produce' } }] }
  ]);

  it('sees the creamery\'s meat and produce, with when the order closes', () => {
    expect(items.map((i) => i.name)).toEqual(['Chicken - Thighs - Boneless', 'Kale']);
    const section = creamerySection(items, '2026-12-17');
    expect(section).toContain('closes Monday, December 21 and arrives Thursday, December 24');
    expect(section).toContain('Chicken - Thighs - Boneless (1 lb, $8.26)');
    expect(buildMenuPrompt({ inventory: [{ id: 'a', title: 'Chicken thighs', quantity: 1, creamery: true }], creamery: section, today: '2026-12-17' }))
      .toContain('[a] Chicken thighs (count 1; from the creamery)');
  });

  // Carrie, 2026-12-30, the day the delivery came: be "particularly aggressive
  // about using the meat before it goes bad".
  it('tells the planner how long fresh food has been in the house, and to cook the meat first', () => {
    const now = new Date('2026-12-30T18:00:00Z');
    const { pantry: { inventory } } = menuRequest({
      timers: {
        a: { title: 'Chicken thighs', quantity: 1, createdAt: '2026-12-28T15:00:00Z' },
        b: { title: 'Rice', quantity: 1, shelfStable: true, createdAt: '2026-11-01T15:00:00Z' },
        c: { title: 'Ground beef', quantity: 1, createdAt: '2026-12-30T16:00:00Z' },
        d: { title: 'Kale', quantity: 1 }
      },
      now
    });
    expect(inventory.map((card) => card.days)).toEqual([2, undefined, 0, undefined]);
    const prompt = buildMenuPrompt({ inventory: inventory.map((card) => ({ ...card, creamery: card.id !== 'b' })), today: '2026-12-30' });
    expect(prompt).toContain('[a] Chicken thighs (count 1; from the creamery; in the house 2 days)');
    expect(prompt).toContain('[c] Ground beef (count 1; from the creamery; came into the house today)');
    expect(prompt).toContain('[b] Rice (count 1; keeps for months)');
    expect(prompt).toContain('MEAT FIRST');
    expect(prompt).toContain('the first sentence names it and says which to cook first');
  });

  it('a creamery buy must be on its list; everything else is Harris Teeter', () => {
    const { menu } = checkMenu({
      note: '',
      dinners: [],
      tryNext: [],
      buy: [
        { name: 'Chicken - Thighs - Boneless', amount: '2 lb', why: 'stir fry', shop: 'creamery' },
        { name: 'Pork belly', amount: '1 lb', why: 'x', shop: 'creamery' },
        { name: 'Soy sauce', amount: '1 bottle', why: 'out', shop: 'store' }
      ]
    }, [], items);
    expect(menu.buy.map((b) => [b.name, b.shop, b.creameryId])).toEqual([
      ['Chicken - Thighs - Boneless', 'creamery', '11'], ['Pork belly', 'store', undefined], ['Soy sauce', 'store', undefined]
    ]);
  });

  it('the list row remembers the creamery and its order; the house card says where its food came from', () => {
    let n = 0;
    const menu = storedMenu({ menu: { dinners: [], buy: [{ name: 'Chicken - Thighs - Boneless', amount: '2 lb', why: 'stir fry', shop: 'creamery', creameryId: '11' }], tryNext: [], creamery: { orderBy: '2026-12-21', arrives: '2026-12-24' } } }, { now: 9 });
    const { writes } = buyListWrites(menu, { catalog: {}, shoppingList: {}, newId: () => `n${++n}` });
    const row = Object.values(writes).find((w) => w && w.groceryId);
    expect(row).toMatchObject({ shop: 'creamery', creameryId: '11', orderBy: '2026-12-21', arrives: '2026-12-24' });

    const catalog = { th: { id: 'th', name: 'Chicken thighs', boughtAt: { shop: 'creamery', on: '2026-12-21' } }, hd: { id: 'hd', name: 'Hot dogs', boughtAt: { shop: 'store', on: '2026-12-10' } } };
    const timers = Object.fromEntries(['Chicken thighs', 'Hot dogs', 'A', 'B', 'C'].map((title, i) => [`t${i}`, { title, quantity: 1, expiryDate: later }]));
    const { pantry } = menuRequest({ timers, catalog, now: thursday });
    expect(pantry.inventory.find((c) => c.title === 'Chicken thighs').creamery).toBe(true);
    expect(pantry.inventory.find((c) => c.title === 'Hot dogs').creamery).toBeUndefined();
  });
});

describe('the Monday reminder', () => {
  // 9:30 am Eastern on Monday 21 December 2026.
  const monday = new Date(Date.UTC(2026, 11, 21, 14, 30));
  const planned = { appliedAt: Date.UTC(2026, 11, 20, 15) };
  it('says what to add when the list holds creamery things, once that morning', () => {
    const first = dueNotices({ creameryCount: 2, shopPlan: planned, now: monday });
    expect(first.notices).toEqual([{ kind: 'shop', title: 'Creamery order closes today', body: '2 things on the list to add to the South Mountain order.', path: '/shopping-list', badge: 1 }]);
    expect(dueNotices({ creameryCount: 2, shopPlan: planned, state: first.state, now: monday }).notices).toEqual([]);
    expect(dueNotices({ creameryCount: 2, now: new Date(Date.UTC(2026, 11, 22, 14, 30)) }).notices).toEqual([]);
  });
  it('asks for the shop to be planned when it hasn\'t been this week', () => {
    expect(dueNotices({ creameryCount: 0, now: monday }).notices[0].body).toBe('Plan the shop to see what to get from the creamery this week.');
    expect(dueNotices({ creameryCount: 0, shopPlan: { appliedAt: Date.UTC(2026, 11, 10) }, now: monday }).notices).toHaveLength(1);
    expect(dueNotices({ creameryCount: 0, shopPlan: planned, now: monday }).notices).toEqual([]);
  });
});

describe('planning the shop is asked for', () => {
  const menu = { madeAt: 200, buy: [{ name: 'Milk', amount: '1 gal', why: 'out', shop: 'store' }], tryNext: [] };
  it('a menu changes the list only when the shop was asked for before it was made, and once', () => {
    expect(shopPlanDue(null, menu)).toBe(false);
    expect(shopPlanDue({ wanted: 100 }, menu)).toBe(true);
    expect(shopPlanDue({ wanted: 300 }, menu)).toBe(false);
    expect(shopPlanDue({ wanted: 100, appliedFor: 200 }, menu)).toBe(false);
    let n = 0;
    const { writes } = shopPlanWrites(menu, { catalog: {}, shoppingList: {}, newId: () => `id${++n}`, now: 999 });
    expect(writes['shopPlan/wanted']).toBeNull();
    expect(writes['shopPlan/appliedFor']).toBe(200);
    expect(writes['shopPlan/appliedAt']).toBe(999);
    expect(Object.values(writes).some((w) => w && w.groceryId)).toBe(true);
  });
});

describe('creameryPhotoUrl', () => {
  it('serves the catalog image path from the creamery CDN', () => {
    expect(creameryPhotoUrl(['/Home/Images/Items/_formatted/chickenthigh_Desktop_20240807120805.jpg']))
      .toBe('https://cdn.southmountaincreamery.com/Home/Images/Items/_formatted/chickenthigh_Desktop_20240807120805.jpg');
  });
  it('gives nothing for a missing or odd path', () => {
    expect(creameryPhotoUrl([])).toBe(null);
    expect(creameryPhotoUrl(undefined)).toBe(null);
    expect(creameryPhotoUrl(['https://evil.example/x.jpg'])).toBe(null);
    expect(creameryPhotoUrl(['/a/../b.jpg'])).toBe(null);
  });
});

describe('the real creamery order on the list', () => {
  const order = {
    readAt: 1,
    deliveries: [
      { date: '2026-12-22', closes: null, open: false, items: [{ id: '6644', name: 'Butter', qty: 2 }] },
      { date: '2026-12-30', closes: '2026-12-26', open: true, total: 50.06, items: [{ id: '6715', name: 'Beef - Hamburger Patties', qty: 1 }, { id: '6753', name: 'Chicken - Breasts', qty: 1 }] },
      { date: '2027-01-07', closes: '2027-01-04', open: true, items: [] }
    ]
  };

  it('uses the real cutoff and delivery day, and moves on once an order has closed', () => {
    expect(nextOpenDelivery(order, new Date(2026, 11, 21, 15)).date).toBe('2026-12-30');
    expect(openOrder([], new Date(2026, 11, 21, 15), order)).toEqual({ orderBy: '2026-12-26', arrives: '2026-12-30', real: true });
    expect(nextOpenDelivery(order, new Date(2026, 11, 27, 9)).date).toBe('2027-01-07');
    // No sign-in at the creamery: the old Monday-to-Thursday guess.
    expect(openOrder([], new Date(2026, 11, 21, 15), null)).toEqual(creameryWeek(new Date(2026, 11, 21, 15)));
  });

  it('turns what a row means into the creamery’s packages', () => {
    expect(packagesFor('2 lb', '1 lb')).toBe(2);
    expect(packagesFor('1 lb', '1.5 lb')).toBe(1);
    expect(packagesFor('2.5 lbs', '1 lb')).toBe(3);
    expect(packagesFor('3', '6 count')).toBe(3);
    expect(packagesFor('', '1 lb')).toBe(1);
    expect(packagesFor('2 bunches', '1 lb')).toBe(1);
    expect(packagesFor('40 lb', '1 lb')).toBe(6);
  });

  it('plans a tap: only what the order still lacks, and nothing for a row with no creamery item', () => {
    const plan = orderPlan([
      { key: 'a', name: 'Chicken breasts', creameryId: '6753', amount: '2 lb', size: '1 lb' },
      { key: 'b', name: 'Burger patties', creameryId: 6715, amount: '', size: '1.5 lb' },
      { key: 'c', name: 'Bacon', creameryId: '6800', amount: '1 lb', size: '1 lb' },
      { key: 'd', name: 'Something by hand', creameryId: null, amount: '2', size: '' }
    ], order.deliveries[1]);
    expect(plan.map((p) => [p.key, p.want, p.have, p.add])).toEqual([['a', 2, 1, 1], ['b', 1, 1, 0], ['c', 1, 0, 1], ['d', 2, 0, 0]]);
  });

  it('sends a long list in turns of six units', () => {
    expect(turns([{ id: '1', qty: 4 }, { id: '2', qty: 5 }, { id: '3', qty: 1 }])).toEqual([[{ id: '1', qty: 4 }, { id: '2', qty: 2 }], [{ id: '2', qty: 3 }, { id: '3', qty: 1 }]]);
    expect(turns([])).toEqual([]);
  });

  it('says what happened in plain words', () => {
    const names = { 6753: 'Chicken breasts', 6800: 'Bacon', 6715: 'Burger patties' };
    expect(changeSummary([{ id: '6753', mode: 'add', asked: 1, done: 1 }, { id: '6800', mode: 'add', asked: 2, done: 0, why: 'it isn’t offered for this delivery' }], names))
      .toBe('Added to the order: Chicken breasts. Couldn’t add Bacon: it isn’t offered for this delivery.');
    expect(changeSummary([{ id: '6715', mode: 'remove', asked: 1, done: 1 }], names)).toBe('Taken out: Burger patties.');
    expect(changeSummary([])).toBe('Nothing changed.');
    expect(readAgo(Date.now() - 20 * 60000)).toBe('20 minutes ago');
  });
});

describe('a creamery delivery goes into the house', () => {
  it('starts each item from a plain name', () => {
    expect(houseName('Butter - Unsalted - 1 lbs - 4 sticks')).toBe('Unsalted butter');
    expect(houseName('Chicken - Breasts')).toBe('Chicken breasts');
    expect(houseName('Beef - Hamburger Patties')).toBe('Beef hamburger patties');
    expect(houseName('Yogurt - Plain - 32oz')).toBe('Plain yogurt');
    expect(houseName('Eggnog (Seasonal) - HG')).toBe('Eggnog');
    expect(houseName('Heavy Whipping Cream - pint')).toBe('Heavy whipping cream');
    expect(houseName('Whole Homogenized - HG')).toBe('Whole milk');
    expect(houseName('Eggs - Large Brown - 1 dozen')).toBe('Large brown eggs');
  });

  it('offers a delivery once it has come, until it is taken in, for six days', () => {
    const delivered = {
      '2026-12-10': { date: '2026-12-10', items: [{ name: 'Old', qty: 1 }] },
      '2026-12-17': { date: '2026-12-17', items: [{ name: 'In already', qty: 1 }], takenAt: 5 },
      '2026-12-22': { date: '2026-12-22', items: [{ name: 'Butter', qty: 2 }] },
      '2026-12-30': { date: '2026-12-30', items: [{ name: 'Not here yet', qty: 1 }] }
    };
    expect(deliveriesToTakeIn(delivered, new Date(2026, 11, 21, 12)).map((d) => d.date)).toEqual([]);
    expect(deliveriesToTakeIn(delivered, new Date(2026, 11, 22, 7)).map((d) => d.date)).toEqual(['2026-12-22']);
    expect(deliveriesToTakeIn(delivered, new Date(2026, 11, 29, 7)).map((d) => d.date)).toEqual([]);
  });

  it('names each line: what he called it before, else the list row that asked for it, else a guess', () => {
    const lines = takeInLines({ items: [{ id: '6591', name: 'Whole Homogenized - HG', qty: 2 }, { id: '6753', name: 'Chicken - Breasts', qty: 1 }, { id: '6644', name: 'Butter - Unsalted - 1 lbs - 4 sticks', qty: 2 }, { name: 'Mystery', qty: 0 }] },
      { remembered: { 6591: 'Milk' }, rows: [{ id: 'cb', creameryId: '6753', name: 'Chicken breast' }] });
    expect(lines.map((l) => [l.name, l.qty, l.rowId])).toEqual([['Milk', 2, null], ['Chicken breast', 1, 'cb'], ['Unsalted butter', 2, null], ['Mystery', 1, null]]);
  });
});
