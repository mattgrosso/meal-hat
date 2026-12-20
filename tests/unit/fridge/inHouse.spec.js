import { describe, it, expect } from 'vitest';
import { liveTimersFor, packagesOnHand, normalizeName } from '../../../src/store/fridge/inHouse';

const NOW = new Date('2026-09-20T12:00:00Z');
const inDays = (n) => new Date(NOW.getTime() + n * 24 * 60 * 60 * 1000).toISOString();

const timer = (title, days, extra = {}) => ({ title, expiryDate: inDays(days), ...extra });

describe('normalizeName', () => {
  it('ignores case and surrounding space', () => {
    expect(normalizeName('  Cheddar Cheese ')).toBe('cheddar cheese');
  });

  it('is empty for nothing', () => {
    expect(normalizeName(null)).toBe('');
    expect(normalizeName(undefined)).toBe('');
  });
});

describe('liveTimersFor', () => {
  const timers = {
    a: timer('Cheddar Cheese', 30),
    b: timer('cheddar cheese', 5),
    c: timer('Lettuce', 2),
    d: timer('Cheddar Cheese', -1)
  };

  it('matches on name regardless of case', () => {
    expect(liveTimersFor('CHEDDAR CHEESE', timers, NOW).map((t) => t.id)).toEqual(['d', 'b', 'a']);
  });

  it('is empty for an unknown food, and for no name at all', () => {
    expect(liveTimersFor('Quince', timers, NOW)).toEqual([]);
    expect(liveTimersFor('', timers, NOW)).toEqual([]);
  });
});

describe('packagesOnHand', () => {
  it('counts a timer with no quantity as one package', () => {
    expect(packagesOnHand('Eggs', { a: timer('Eggs', 10) }, NOW)).toBe(1);
  });

  it('adds up across several timers', () => {
    const timers = { a: timer('Eggs', 10), b: timer('Eggs', 20) };
    expect(packagesOnHand('Eggs', timers, NOW)).toBe(2);
  });

  it('respects an explicit quantity', () => {
    expect(packagesOnHand('Eggs', { a: timer('Eggs', 10, { quantity: 0.5 }) }, NOW)).toBe(0.5);
  });
});

describe('dates decide nothing', () => {
  it('a card past its guessed date is still in the house', () => {
    const timers = { a: { title: 'Milk', expiryDate: '2020-01-01T00:00:00.000Z', quantity: 2 }, b: { title: 'milk' } };
    expect(liveTimersFor('Milk', timers)).toHaveLength(2);
    expect(packagesOnHand('Milk', timers)).toBe(3);
  });
});
