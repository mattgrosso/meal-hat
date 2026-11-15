import { describe, it, expect } from 'vitest';
import { foodKey, sameFood } from '../../../src/store/fridge/foodName';

describe('sameFood', () => {
  it('ignores word order, brackets, plurals and how it was cut or cooked', () => {
    expect(sameFood('Baked Tofu (Teriyaki)', 'Teriyaki Baked Tofu')).toBe(true);
    expect(sameFood('Teriyaki Baked Tofu', 'teriyaki tofu')).toBe(true);
    expect(sameFood('Sliced Swiss Cheese', 'Swiss Cheese')).toBe(true);
    expect(sameFood('Celery Hearts', 'Celery')).toBe(true);
    expect(sameFood('Hot Dog Buns', 'hot dog bun')).toBe(true);
    expect(sameFood('Mac & Cheese', 'mac and cheese')).toBe(true);
  });

  it('keeps different foods apart', () => {
    expect(sameFood('Baked Tofu (Teriyaki)', 'Baked Tofu (Sriracha)')).toBe(false);
    expect(sameFood('Cheese', 'Swiss Cheese')).toBe(false);
    expect(sameFood('Frozen Spinach', 'Spinach')).toBe(false);
    expect(sameFood('Whole Milk', 'Milk')).toBe(false);
    expect(sameFood('', '')).toBe(false);
  });

  it('keeps a name made only of describing words', () => {
    expect(foodKey('Baked')).toBe('baked');
  });
});
