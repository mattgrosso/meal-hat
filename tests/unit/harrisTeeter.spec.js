import { describe, it, expect } from 'vitest';
import { sectionOf, spotOf, placeKey, placeStoreName, placeName, orderAfter, groupOf, walkPlaces, walkOrder, walkSide, priceOf, estimate, storeRequest, storeWrites, chosenProduct, outOfStock, STALE_MS, photoOf } from '@/store/harrisTeeter.js';
import kroger from '../../aws-lambda/kroger.js';

const { pickProduct, shapeProduct, searchTerm } = kroger;
const now = Date.parse('2026-12-17T20:00:00Z');
const eggs = { id: '0001111060933', name: 'Harris Teeter Large White Eggs', size: '12 ct', aisle: { number: 63, label: 'Dairy', side: 'R', bay: 1 }, price: 2.69, promo: 0, stock: 'HIGH', categories: ['Dairy'], at: now };
const coconut = { id: '0001111085000', name: 'HT Traders Coconut Milk', size: '13.5 fl oz', aisle: { number: 1, label: '', side: 'L', bay: 12 }, price: 2.19, promo: 2, stock: 'HIGH', categories: ['International'], at: now };
const bananas = { id: '0000000004011', name: 'Fresh Bunch of Bananas', size: '1 lb', aisle: null, price: 0.59, promo: 0, stock: 'HIGH', categories: ['Produce'], at: now };
const catalog = {
  eggs: { id: 'eggs', name: 'Eggs', ht: eggs },
  cm: { id: 'cm', name: 'Coconut milk', ht: coconut },
  ban: { id: 'ban', name: 'Banana', ht: bananas },
  newfood: { id: 'newfood', name: 'Gochujang' },
  gone: { id: 'gone', name: 'Pea Shoots', ht: { missing: true, at: now } }
};

describe('the list knows Harris Teeter', () => {
  it('walks the store: produce, the numbered aisles, then dairy and frozen', () => {
    const order = [bananas, coconut, { aisle: { number: 5 } }, eggs, { aisle: { number: 51 } }, { categories: ['Meat & Seafood'] }].map((ht) => sectionOf(ht));
    expect(order.map((s) => s.label)).toEqual(['Produce', 'Aisle 1', 'Aisle 5', 'Dairy', 'Frozen', 'Meat & seafood']);
    const sorted = [...order].sort((a, b) => a.order - b.order).map((s) => s.label);
    expect(sorted).toEqual(['Produce', 'Aisle 1', 'Aisle 5', 'Meat & seafood', 'Dairy', 'Frozen']);
    expect(sectionOf({ missing: true }).label).toBe('Not at Harris Teeter');
  });

  it('puts what to ask about before everything else', () => {
    const produce = sectionOf(bananas).order;
    expect(sectionOf(null).order).toBeLessThan(produce);
    expect(sectionOf({ categories: ['Mystery'] }).order).toBeLessThan(produce);
    expect(sectionOf({ missing: true }).order).toBeLessThan(produce);
  });

  it('snakes: odd aisles from the high bay down, even aisles from bay 1 up', () => {
    const at = (number, bay, side = 'L') => ({ aisle: { number, side, bay } });
    const odd = [at(1, 3), at(1, 20, 'R'), at(1, 12)].sort((a, b) => walkOrder(a) - walkOrder(b)).map((ht) => ht.aisle.bay);
    expect(odd).toEqual([20, 12, 3]);
    const even = [at(2, 9, 'R'), at(2, 1), at(2, 14)].sort((a, b) => walkOrder(a) - walkOrder(b)).map((ht) => ht.aisle.bay);
    expect(even).toEqual([1, 9, 14]);
    // The cold cases aren't part of the snake.
    expect(walkOrder(at(63, 1))).toBeLessThan(walkOrder(at(63, 4)));
    expect(walkOrder({ aisle: null })).toBeGreaterThan(walkOrder(at(63, 4)));
  });

  it('left and right are as he meets them: swapped on an aisle walked down', () => {
    expect(walkSide({ aisle: { number: 1, side: 'L', bay: 12 } })).toBe('R');
    expect(walkSide({ aisle: { number: 2, side: 'L', bay: 12 } })).toBe('L');
    expect(walkSide(eggs)).toBe('R');
    expect(walkSide(bananas)).toBe('');
  });

  it('says where on the shelf, and the sale price', () => {
    expect(spotOf(coconut)).toBe('Right side, bay 12');
    expect(spotOf(eggs)).toBe('Case 63, right side, bay 1');
    expect(spotOf(bananas)).toBe('');
    expect(priceOf(coconut)).toEqual({ now: '$2.00', was: '$2.19', sale: true });
    expect(priceOf(eggs)).toEqual({ now: '$2.69', was: '', sale: false });
  });

  it('a place he has named says his words, not the store\'s case number', () => {
    const peas = { id: '9', name: 'Peas', aisle: { number: 51, side: 'R', bay: 9 }, categories: ['Frozen'] };
    expect(placeKey(peas)).toBe('case-51');
    expect(placeKey(coconut)).toBe('aisle-1');
    expect(placeKey(bananas)).toBe('produce');
    expect(placeKey({ missing: true })).toBeNull();
    expect(placeStoreName('case-51')).toBe('Case 51');
    expect(placeStoreName('produce')).toBe('Produce');
    expect(spotOf(peas)).toBe('Case 51, right side, bay 9');
    expect(spotOf(peas, { 'case-51': 'freezer doors on the back wall' })).toBe('Freezer doors on the back wall, right side, bay 9');
    // A department with no bays says nothing until he names it.
    expect(spotOf(bananas, { produce: 'On the left as you come in' })).toBe('On the left as you come in');
    // A numbered aisle names itself.
    expect(spotOf(coconut, { 'aisle-1': 'ignored' })).toBe('Right side, bay 12');
  });

  it('what he says about a place moves it to its point on the walk', () => {
    const peas = { id: 'p', name: 'Peas', ht: { id: '9', name: 'Peas', aisle: { number: 51, side: 'R', bay: 9 }, categories: ['Frozen'] } };
    const eggsFood = { id: 'e', name: 'Eggs', ht: eggs };
    const shoots = { id: 's', name: 'Pea shoots', ht: { missing: true }, where: { name: 'By the herbs', after: 'produce' } };
    const places = { 'case-51': { name: 'End of aisle 7, freezer case', after: 'aisle-7', said: 'it is in the case at the end of aisle seven' }, 'case-63': 'Back wall' };
    // "At the end of aisle 7" sits between aisle 7 and aisle 8.
    expect(orderAfter('aisle-7')).toBeGreaterThan(sectionOf({ aisle: { number: 7 } }).order);
    expect(orderAfter('aisle-7')).toBeLessThan(sectionOf({ aisle: { number: 8 } }).order);
    expect(orderAfter('START')).toBeLessThan(sectionOf(bananas).order);
    // A place described relative to a place he described follows it.
    expect(orderAfter('case-51', places)).toBeGreaterThan(orderAfter('aisle-7', places));
    expect(orderAfter('case-51', places)).toBeLessThan(sectionOf({ aisle: { number: 8 } }).order);
    expect(groupOf(peas, places)).toMatchObject({ key: 'case-51', label: 'End of aisle 7, freezer case' });
    // A name with no position leaves the food in the store's own section.
    expect(groupOf(eggsFood, places)).toMatchObject({ key: 'dairy', label: 'Dairy' });
    expect(placeName(places, 'case-63')).toBe('Back wall');
    expect(placeName(places, 'case-51')).toBe('End of aisle 7, freezer case');
    // One food the store can't place, described on its own.
    expect(groupOf(shoots, places)).toMatchObject({ label: 'By the herbs' });
    expect(groupOf(shoots, places).order).toBeGreaterThan(sectionOf(bananas).order);
    expect(groupOf(shoots, places).order).toBeLessThan(1);
    const walk = walkPlaces({ peas, eggsFood }, places).map((p) => p.key);
    expect(walk.indexOf('case-51')).toBe(walk.indexOf('aisle-7') + 1);
    expect(walk.indexOf('aisle-8')).toBe(walk.indexOf('case-51') + 1);
    expect(walkPlaces({ peas }, places).find((p) => p.key === 'case-51').yours).toBe('End of aisle 7, freezer case');
    expect(spotOf(peas.ht, places)).toBe('End of aisle 7, freezer case, right side, bay 9');
    expect(spotOf(peas.ht, places, { underItsName: true })).toBe('Right side, bay 9');
  });

  it('adds up the trip at sale prices, and counts what it could not price', () => {
    const rows = [{ groceryId: 'eggs', quantity: 2 }, { groceryId: 'cm', quantity: 1 }, { groceryId: 'newfood', quantity: 1 }];
    expect(estimate(rows, catalog)).toEqual({ total: 7.38, unknown: 1 });
  });

  it('asks only about new foods and stale prices', () => {
    const stale = { ...catalog, cm: { ...catalog.cm, ht: { ...coconut, at: now - STALE_MS - 1 } } };
    const rows = ['eggs', 'cm', 'newfood', 'gone'].map((groceryId) => ({ groceryId }));
    expect(storeRequest(rows, stale, now)).toEqual({ match: ['Gochujang'], matchIds: ['newfood'], fresh: [coconut.id] });
    expect(storeRequest([{ groceryId: 'eggs' }], catalog, now)).toBeNull();
  });

  it('writes a new food\'s product, and only prices onto one already matched', () => {
    const stale = { ...catalog, cm: { ...catalog.cm, ht: { ...coconut, chosen: true, at: 1 } } };
    const request = { match: ['Gochujang'], matchIds: ['newfood'], fresh: [coconut.id, eggs.id] };
    const result = {
      matched: { Gochujang: { best: { id: '1', name: 'bibigo Gochujang', size: '12 oz', aisle: { number: 1, side: 'L', bay: 3 }, price: 7.19, promo: 6.49, stock: 'HIGH' }, others: [] } },
      fresh: { [coconut.id]: { ...coconut, promo: 0, stock: 'LOW' } }
    };
    const writes = storeWrites(result, request, stale, now);
    expect(writes['newfood/ht']).toMatchObject({ name: 'bibigo Gochujang', promo: 6.49, at: now });
    expect(writes['cm/ht/promo']).toBe(0);
    expect(writes['cm/ht/stock']).toBe('LOW');
    expect(writes['cm/ht/chosen']).toBeUndefined();
    // Eggs weren't returned: the store may not carry them now.
    expect(writes['eggs/ht/stock']).toBe('NOT_CARRIED');
    expect(outOfStock({ stock: 'NOT_CARRIED' })).toBe(true);
    expect(chosenProduct(coconut, now)).toMatchObject({ id: coconut.id, chosen: true, at: now });
  });
});

describe('picking the product a food means (aws-lambda/kroger.js)', () => {
  const p = (name, extra = {}) => ({ id: name, name, brand: '', size: '', aisle: null, price: 1, promo: 0, stock: 'HIGH', categories: [], ...extra });

  it('a short fresh name beats a long one that mentions the food', () => {
    const results = [p('Simple Truth Freeze-Dried Bananas', { categories: ['Produce'] }), p('Fresh Bunch of Bananas', { categories: ['Produce'] })];
    expect(pickProduct('Banana', results).name).toBe('Fresh Bunch of Bananas');
  });

  it('never picks baby food or pet food for a person\'s food', () => {
    const results = [p('HAPPY TOT Baby Food Pouches Spinach', { categories: ['Baby'] }), p('Fresh Express Baby Spinach', { categories: ['Produce'] })];
    expect(pickProduct('Baby spinach', results).name).toBe('Fresh Express Baby Spinach');
  });

  it('"Cheezits" is Cheez-It', () => {
    expect(pickProduct('Cheezits', [p('Cheez-It Crackers Original')]).name).toBe('Cheez-It Crackers Original');
  });

  it('nothing that names the food is no match', () => {
    expect(pickProduct('Pea Shoots', [p('Microgreens Mix')])).toBeNull();
  });

  it('searches the first of "A or B", and shapes Kroger\'s product', () => {
    expect(searchTerm('Penne or Ziti')).toBe('Penne');
    const shaped = shapeProduct({ productId: '0001', description: 'HT Traders™ Coconut Milk', brand: 'HT Traders', categories: ['International'], aisleLocations: [{ number: '1', description: 'AISLE 1', side: 'L', bayNumber: '12' }], items: [{ size: '13.5 fl oz', price: { regular: 2.19, promo: 2 }, inventory: { stockLevel: 'HIGH' } }] });
    expect(shaped).toMatchObject({ id: '0001', name: 'HT Traders Coconut Milk', aisle: { number: 1, label: '', side: 'L', bay: 12 }, price: 2.19, promo: 2, stock: 'HIGH' });
  });
});

describe('photoOf', () => {
  it('builds the store photo address from the product id', () => {
    expect(photoOf({ id: '0000000004515', name: 'Fennel' })).toBe('https://www.kroger.com/product/images/large/front/0000000004515')
    expect(photoOf({ id: '0000000004515' }, 'thumbnail')).toBe('https://www.kroger.com/product/images/thumbnail/front/0000000004515')
  })
  it('has no photo for a food the store does not know', () => {
    expect(photoOf(null)).toBe(null)
    expect(photoOf({ missing: true, at: 1 })).toBe(null)
    expect(photoOf({ id: '../x' })).toBe(null)
  })
})
