import { describe, it, expect } from 'vitest';
import { blockOf, blockLabel, storeShape, withDefaults, drawnBlocks, placeOf, rectForSpot, aisleRect, turned, moved, toSave, GRID } from '@/store/storeMap.js';

// A map of the store (Matt, 2026-12-20: "I don't know where cooler 51 is, so
// it'd be great if there was a map ... I can touch on the map where they are,
// and then you'll know how to map our trajectory through the store").
const at = (number, bay, side = 'L', categories = []) => ({ id: `${number}-${bay}`, name: 'x', aisle: { number, bay, side }, categories });
const catalog = {
  a: { id: 'a', name: 'Coconut milk', ht: at(1, 12) },
  b: { id: 'b', name: 'Pasta', ht: at(2, 3, 'R') },
  c: { id: 'c', name: 'Cereal', ht: at(3, 17) },
  d: { id: 'd', name: 'Frozen peas', ht: at(51, 19, 'R', ['Frozen']) },
  e: { id: 'e', name: 'Eggs', ht: at(63, 1, 'B', ['Dairy']) },
  f: { id: 'f', name: 'Bananas', ht: { id: 'f', name: 'Bananas', aisle: null, categories: ['Produce'] } },
  g: { id: 'g', name: 'Pea shoots', ht: { missing: true } },
  h: { id: 'h', name: 'Gochujang' }
};

describe('the store as blocks', () => {
  it('names the block each product is in', () => {
    expect(blockOf(catalog.a.ht)).toBe('aisle-1');
    expect(blockOf(catalog.d.ht)).toBe('case-51');
    expect(blockOf(catalog.f.ht)).toBe('produce');
    expect(blockOf(catalog.g.ht)).toBeNull();
    expect(blockOf(undefined)).toBeNull();
    expect(blockLabel('aisle-3')).toBe('Aisle 3');
    expect(blockLabel('case-51')).toBe('Frozen 51');
    expect(blockLabel('case-63')).toBe('Dairy 63');
  });

  it('learns the store\'s shape from the products it knows', () => {
    const shape = storeShape(catalog);
    expect(shape.aisles).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(shape.bays).toMatchObject({ 'aisle-1': 12, 'aisle-3': 17, 'case-51': 19 });
    expect(shape.cases).toEqual([51, 63]);
  });

  it('draws nine lanes and a block per department and numbered case, all on the grid', () => {
    const shape = storeShape(catalog);
    const map = withDefaults(null, shape);
    const blocks = drawnBlocks(map, shape);
    expect(blocks.filter((b) => b.kind === 'aisle')).toHaveLength(9);
    const ids = blocks.map((b) => b.id);
    expect(ids).toContain('case-51');
    expect(ids).toContain('case-63');
    // A numbered case stands in for its department's own block.
    expect(ids).not.toContain('frozen');
    expect(ids).toContain('produce');
    for (const b of blocks) {
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(GRID.w + 0.01);
      expect(b.y + b.h).toBeLessThanOrEqual(GRID.h + 0.01);
    }
  });

  it('keeps what he arranged over the guess', () => {
    const shape = storeShape(catalog);
    const saved = { arranged: true, entrance: { x: 90, y: 140 }, aisles: { x: 30, y: 30, w: 40, h: 80, turned: true }, blocks: { produce: { x: 70, y: 100, w: 20, h: 20 }, 'case-51': { x: 1, y: 1, w: 10, h: 40 } } };
    const map = withDefaults(saved, shape);
    expect(map.arranged).toBe(true);
    expect(map.blocks.produce).toMatchObject({ x: 70, y: 100 });
    expect(map.blocks['case-51']).toMatchObject({ x: 1, y: 1, w: 10, h: 40 });
    expect(map.aisles.turned).toBe(true);
    expect(toSave(map).blocks.produce).toEqual({ x: 70, y: 100, w: 20, h: 20 });
    expect(toSave(map).blocks.frozen).toBeUndefined();
  });
});

describe('where a food is', () => {
  const shape = storeShape(catalog);
  const map = withDefaults(null, shape);
  const blocks = drawnBlocks(map, shape);
  const lane = (n) => blocks.find((b) => b.id === `aisle-${n}`);

  it('puts a product along its aisle by bay, on its side', () => {
    const far = placeOf(catalog.a, map, shape, blocks); // aisle 1, bay 12 of 12
    const near = placeOf({ ht: at(1, 1) }, map, shape, blocks);
    expect(far.block).toBe('aisle-1');
    // Bay 1 is at the far (top) end by default, so the last bay is nearest the entrance.
    expect(far.y).toBeGreaterThan(near.y);
    expect(far.x).toBeGreaterThanOrEqual(lane(1).x);
    expect(far.x).toBeLessThanOrEqual(lane(1).x + lane(1).w);
    const left = placeOf({ ht: at(2, 3, 'L') }, map, shape, blocks);
    const right = placeOf(catalog.b, map, shape, blocks);
    expect(left.x).not.toBe(right.x);
    expect(left.y).toBe(right.y);
  });

  it('turns with the aisles, and flips with bay 1', () => {
    const flipped = withDefaults({ aisles: { bayOneNear: true } }, shape);
    const a = placeOf(catalog.a, flipped, shape);
    const b = placeOf({ ht: at(1, 1) }, flipped, shape);
    expect(a.y).toBeLessThan(b.y);
    const sideways = withDefaults({ aisles: { turned: true } }, shape);
    const c = placeOf(catalog.a, sideways, shape);
    const d = placeOf({ ht: at(1, 1) }, sideways, shape);
    expect(c.y).toBeCloseTo(d.y, 0);
    expect(c.x).not.toBeCloseTo(d.x, 0);
  });

  it('a department with no bays sits in its block; a tapped spot wins; the unknown has no place', () => {
    const bananas = placeOf(catalog.f, map, shape, blocks);
    const produce = blocks.find((b) => b.id === 'produce');
    expect(bananas).toMatchObject({ block: 'produce', x: produce.x + produce.w / 2 });
    expect(placeOf(catalog.h, map, shape, blocks)).toBeNull();
    expect(placeOf(catalog.g, map, shape, blocks)).toBeNull();
    const tapped = placeOf({ ...catalog.h, spot: { x: lane(4).x + 1, y: 60 } }, map, shape, blocks);
    expect(tapped).toMatchObject({ block: 'aisle-4', tapped: true });
  });
});

// "Could we use these voice instructions in order to build the map piece by
// piece instead of me having to rearrange things?" What he says about a place
// carries a spot, and the place is drawn there.
describe('the map builds from what he says', () => {
  const shape = storeShape(catalog);
  const base = withDefaults(null, shape);
  const lane = (n) => aisleRect(base, n, shape.aisles.length);

  it('draws "the case at the end of aisle 7" at that end of aisle 7', () => {
    // The door is at the bottom, so the front ends of the aisles are at the bottom.
    const front = rectForSpot({ kind: 'aisle-end', aisle: 7, end: 'front' }, base, shape);
    const back = rectForSpot({ kind: 'aisle-end', aisle: 7, end: 'back' }, base, shape);
    expect(front.y).toBeGreaterThan(lane(7).y + lane(7).h);
    expect(back.y + back.h).toBeLessThanOrEqual(lane(7).y);
    expect(front.x + front.w / 2).toBeCloseTo(lane(7).x + lane(7).w / 2, 0);
  });

  it('puts a wall place on that wall, a door place by the door, a beside place next to its neighbour', () => {
    expect(rectForSpot({ kind: 'wall', wall: 'back' }, base, shape).y).toBeLessThan(10);
    expect(rectForSpot({ kind: 'wall', wall: 'left' }, base, shape).x).toBeLessThan(5);
    expect(rectForSpot({ kind: 'wall', wall: 'right' }, base, shape).x).toBeGreaterThan(GRID.w - 15);
    const door = rectForSpot({ kind: 'door' }, base, shape);
    expect(Math.abs(door.y - base.entrance.y)).toBeLessThan(20);
    const beside = rectForSpot({ kind: 'beside', beside: 'produce' }, base, shape, base.blocks);
    expect(beside.x).toBeGreaterThanOrEqual(base.blocks.produce.x + base.blocks.produce.w);
    expect(rectForSpot({ kind: 'beside', beside: 'nowhere' }, base, shape, base.blocks)).toBeNull();
    expect(rectForSpot({ kind: 'unknown' }, base, shape)).toBeNull();
    // Two places on one wall do not sit on top of each other.
    expect(rectForSpot({ kind: 'wall', wall: 'back' }, base, shape, {}, 1).x).toBeGreaterThan(rectForSpot({ kind: 'wall', wall: 'back' }, base, shape, {}, 0).x);
  });

  it('a described place moves on the map and is marked as known; the rest stay a guess', () => {
    const places = { 'case-51': { name: 'End of aisle 7 case', after: 'aisle-7', spot: { kind: 'aisle-end', aisle: 7, end: 'front' }, at: 2000 }, 'case-63': 'Back wall' };
    const map = withDefaults(null, shape, places);
    const blocks = drawnBlocks(map, shape);
    const told = blocks.find((b) => b.id === 'case-51');
    expect(told.known).toBe(true);
    expect(told.y).toBeGreaterThan(lane(7).y + lane(7).h);
    expect(blocks.find((b) => b.id === 'case-63').known).toBe(false);
    expect(blocks.find((b) => b.id === 'produce').known).toBe(false);
    // The frozen peas' dot follows their case.
    const dot = placeOf(catalog.d, map, shape, blocks);
    expect(dot.block).toBe('case-51');
    expect(dot.y).toBeGreaterThan(lane(7).y + lane(7).h);
  });

  it('a block he moved by hand stays put, until he describes the place again', () => {
    const spot = { kind: 'aisle-end', aisle: 7, end: 'front' };
    const byHand = { arranged: true, at: 5000, blocks: { 'case-51': { x: 1, y: 1, w: 10, h: 10 } } };
    const older = withDefaults(byHand, shape, { 'case-51': { name: 'x', after: 'aisle-7', spot, at: 2000 } });
    expect(older.blocks['case-51']).toMatchObject({ x: 1, y: 1 });
    const newer = withDefaults(byHand, shape, { 'case-51': { name: 'x', after: 'aisle-7', spot, at: 9000 } });
    expect(newer.blocks['case-51'].y).toBeGreaterThan(lane(7).y + lane(7).h);
  });

  it('a food he described on its own gets a dot where he said', () => {
    const map = withDefaults(null, shape);
    const blocks = drawnBlocks(map, shape);
    const herbs = placeOf({ name: 'Pea shoots', ht: { missing: true }, where: { name: 'With the herbs', after: 'produce', spot: { kind: 'beside', beside: 'produce' } } }, map, shape, blocks);
    expect(herbs).toMatchObject({ said: true, block: 'produce' });
    const first = placeOf({ name: 'Flowers', where: { name: 'By the door', after: 'START' } }, map, shape, blocks);
    expect(first.said).toBe(true);
    expect(Math.abs(first.y - map.entrance.y)).toBeLessThan(15);
  });
});

describe('moving blocks', () => {
  it('stays on the grid, and turns about its centre', () => {
    expect(moved({ x: 90, y: 140, w: 14, h: 20 }, 50, 50)).toMatchObject({ x: GRID.w - 14, y: GRID.h - 20 });
    expect(turned({ x: 10, y: 10, w: 40, h: 10 })).toMatchObject({ w: 10, h: 40, x: 25, y: 0 });
  });
});
