import type { Country, Currency } from '../db/types.js';

/**
 * All money is handled as integer minor units (pence / cents). Percentages are basis points
 * (1% = 100 bps) so that every calculation is integer-only — no floating point anywhere.
 */
export const BPS_DENOMINATOR = 10_000;

/**
 * Standard VAT rates per delivery country (brief §7.1: all products use the standard rate).
 * Verified Dec 2026: UK 20% (gov.uk/vat-rates), Ireland 23% (revenue.ie).
 * The applied rate is snapshotted on every order, so a future rate change never alters past orders.
 */
export const STANDARD_VAT_BPS: Record<Country, number> = {
  GB: 2000,
  IE: 2300,
};

/** Integer division rounding half away from zero (we only deal with non-negative values). */
export function divRoundHalfUp(numerator: number, denominator: number): number {
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator <= 0) {
    throw new Error('divRoundHalfUp expects safe integers and a positive denominator');
  }
  if (numerator < 0) throw new Error('divRoundHalfUp expects a non-negative numerator');
  const quotient = Math.floor(numerator / denominator);
  const remainder = numerator - quotient * denominator;
  return remainder * 2 >= denominator ? quotient + 1 : quotient;
}

/** Applies a basis-point rate to an amount in minor units, rounding half up. */
export function applyBps(amountMinor: number, bps: number): number {
  return divRoundHalfUp(amountMinor * bps, BPS_DENOMINATOR);
}

/** 12.5 → 1250. Rejects precision finer than 0.01%. */
export function percentToBps(percent: number): number {
  const bps = Math.round(percent * 100);
  if (Math.abs(bps - percent * 100) > 1e-9) throw new Error(`Unsupported percentage precision: ${percent}`);
  return bps;
}

export function bpsToPercent(bps: number): number {
  return bps / 100;
}

export function formatMoney(amountMinor: number, currency: Currency): string {
  return new Intl.NumberFormat(currency === 'GBP' ? 'en-GB' : 'en-IE', { style: 'currency', currency }).format(
    amountMinor / 100,
  );
}
