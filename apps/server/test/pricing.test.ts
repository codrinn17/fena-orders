import { describe, expect, it } from 'vitest';
import { applyBps, divRoundHalfUp, percentToBps } from '../src/domain/money.js';
import { calculatePricing } from '../src/domain/pricing.js';

describe('money helpers', () => {
  it('rounds half up with integer maths only', () => {
    expect(divRoundHalfUp(5, 10)).toBe(1); // 0.5 → 1
    expect(divRoundHalfUp(4, 10)).toBe(0);
    expect(divRoundHalfUp(15, 10)).toBe(2);
    expect(applyBps(999, 2000)).toBe(200); // 20% of £9.99 = 199.8p → 200p
    expect(applyBps(1, 2300)).toBe(0); // 0.23 cent → 0
  });

  it('converts fractional percentages to basis points', () => {
    expect(percentToBps(12.5)).toBe(1250);
    expect(percentToBps(100)).toBe(10000);
    expect(() => percentToBps(12.345)).toThrow();
  });
});

describe('calculatePricing', () => {
  const desk = { productId: 'desk', unitPriceMinor: 24900, quantity: 2, category: 'furniture' as const };
  const lamp = { productId: 'lamp', unitPriceMinor: 3499, quantity: 1, category: null };
  const tv = { productId: 'tv', unitPriceMinor: 79900, quantity: 1, category: 'electronics' as const };

  it('applies UK VAT (20%) on the net price without a coupon', () => {
    const r = calculatePricing([desk], 2000, null);
    expect(r).toMatchObject({ subtotalMinor: 49800, discountMinor: 0, vatMinor: 9960, totalMinor: 59760 });
  });

  it('applies Irish VAT (23%)', () => {
    const r = calculatePricing([{ ...lamp, unitPriceMinor: 3999 }], 2300, null);
    expect(r.vatMinor).toBe(920); // 919.77 → 920
    expect(r.totalMinor).toBe(4919);
  });

  it('charges VAT on the discounted price, not the original price', () => {
    const r = calculatePricing([desk], 2000, { discountBps: 1000, category: null });
    expect(r.discountMinor).toBe(4980);
    expect(r.vatMinor).toBe(8964); // 20% of 44820, not of 49800
    expect(r.totalMinor).toBe(53784);
  });

  it('category coupon only discounts lines of that category', () => {
    const r = calculatePricing([desk, lamp, tv], 2000, { discountBps: 2000, category: 'furniture' });
    expect(r.lines.map((l) => l.discountMinor)).toEqual([9960, 0, 0]);
    expect(r.lines.map((l) => l.couponApplied)).toEqual([true, false, false]);
  });

  it('general coupon (category null) also discounts uncategorised products', () => {
    const r = calculatePricing([lamp], 2000, { discountBps: 1000, category: null });
    expect(r.discountMinor).toBe(350); // 349.9 → 350
  });

  it('a 100% coupon makes the line free and VAT zero', () => {
    const r = calculatePricing([tv], 2000, { discountBps: 10000, category: 'electronics' });
    expect(r).toMatchObject({ discountMinor: 79900, vatMinor: 0, totalMinor: 0 });
  });

  it('order totals always equal the sum of the rounded lines', () => {
    const lines = [
      { productId: 'a', unitPriceMinor: 333, quantity: 3, category: null },
      { productId: 'b', unitPriceMinor: 1999, quantity: 7, category: 'electronics' as const },
      { productId: 'c', unitPriceMinor: 1, quantity: 1, category: 'furniture' as const },
    ];
    const r = calculatePricing(lines, 2300, { discountBps: 1250, category: null });
    const sum = (k: 'subtotalMinor' | 'discountMinor' | 'vatMinor' | 'totalMinor') =>
      r.lines.reduce((a, l) => a + l[k], 0);
    expect(r.totalMinor).toBe(sum('totalMinor'));
    expect(r.totalMinor).toBe(r.subtotalMinor - r.discountMinor + r.vatMinor);
    for (const v of [r.subtotalMinor, r.discountMinor, r.vatMinor, r.totalMinor])
      expect(Number.isInteger(v)).toBe(true);
  });
});
