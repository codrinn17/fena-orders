import type { Country, Currency } from '../db/types.js';

// Money is integer minor units, percentages are basis points (1% = 100). No floats.
export const BPS_DENOMINATOR = 10_000;

// Standard rates, checked Dec 2026 (gov.uk/vat-rates, revenue.ie). Copied onto each order.
export const STANDARD_VAT_BPS: Record<Country, number> = {
  GB: 2000,
  IE: 2300,
};

export function divRoundHalfUp(numerator: number, denominator: number): number {
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator <= 0) {
    throw new Error('divRoundHalfUp expects safe integers and a positive denominator');
  }
  if (numerator < 0) throw new Error('divRoundHalfUp expects a non-negative numerator');
  const quotient = Math.floor(numerator / denominator);
  const remainder = numerator - quotient * denominator;
  return remainder * 2 >= denominator ? quotient + 1 : quotient;
}

export function applyBps(amountMinor: number, bps: number): number {
  return divRoundHalfUp(amountMinor * bps, BPS_DENOMINATOR);
}

// 12.5 -> 1250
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
