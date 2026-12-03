import type { Category } from '../db/types.js';
import { applyBps } from './money.js';

export interface PricingLineInput {
  productId: string;
  unitPriceMinor: number; // excludes VAT
  quantity: number;
  category: Category | null;
}

export interface PricingCoupon {
  discountBps: number;
  category: Category | null;
}

export interface PricedLine extends PricingLineInput {
  subtotalMinor: number;
  discountMinor: number;
  netMinor: number;
  vatMinor: number;
  totalMinor: number;
  couponApplied: boolean;
}

export interface PricingResult {
  lines: PricedLine[];
  subtotalMinor: number;
  discountMinor: number;
  netMinor: number;
  vatMinor: number;
  totalMinor: number;
}

export function couponAppliesTo(coupon: PricingCoupon, productCategory: Category | null): boolean {
  return coupon.category === null || coupon.category === productCategory;
}

// Per line: discount first, then VAT on the discounted amount (HMRC). Rounded half-up per line,
// and totals are sums of lines so the receipt always adds up.
export function calculatePricing(
  lines: PricingLineInput[],
  vatRateBps: number,
  coupon: PricingCoupon | null,
): PricingResult {
  const priced = lines.map((line): PricedLine => {
    const subtotalMinor = line.unitPriceMinor * line.quantity;
    const couponApplied = coupon !== null && couponAppliesTo(coupon, line.category);
    const discountMinor = couponApplied ? applyBps(subtotalMinor, coupon.discountBps) : 0;
    const netMinor = subtotalMinor - discountMinor;
    const vatMinor = applyBps(netMinor, vatRateBps);
    return {
      ...line,
      subtotalMinor,
      discountMinor,
      netMinor,
      vatMinor,
      totalMinor: netMinor + vatMinor,
      couponApplied,
    };
  });

  const sum = (key: 'subtotalMinor' | 'discountMinor' | 'netMinor' | 'vatMinor' | 'totalMinor') =>
    priced.reduce((acc, l) => acc + l[key], 0);

  return {
    lines: priced,
    subtotalMinor: sum('subtotalMinor'),
    discountMinor: sum('discountMinor'),
    netMinor: sum('netMinor'),
    vatMinor: sum('vatMinor'),
    totalMinor: sum('totalMinor'),
  };
}
