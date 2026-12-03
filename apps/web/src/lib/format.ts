import type { Currency, OrderStatus, PaymentStatus } from '../api/types';

export function money(minor: number, currency: Currency): string {
  return new Intl.NumberFormat(currency === 'GBP' ? 'en-GB' : 'en-IE', { style: 'currency', currency }).format(
    minor / 100,
  );
}

export function dateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
}

export function relative(iso: string, nowMs = Date.now()): string {
  const diff = Math.round((new Date(iso).getTime() - nowMs) / 1000);
  const abs = Math.abs(diff);
  const text = abs < 60 ? `${abs}s` : abs < 3600 ? `${Math.round(abs / 60)}m` : `${Math.round(abs / 3600)}h`;
  return diff >= 0 ? `in ${text}` : `${text} ago`;
}

export const paymentStatusLabel: Record<PaymentStatus, string> = {
  pending: 'Awaiting payment',
  failed: 'Payment failed',
  paid: 'Paid',
  expired: 'Expired',
  refund_pending: 'Refund in progress',
  refunded: 'Refunded',
};

export const orderStatusLabel: Record<OrderStatus, string> = {
  pending_payment: 'Pending payment',
  confirmed: 'Confirmed',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
};

export const paymentTone: Record<PaymentStatus, 'neutral' | 'warn' | 'ok' | 'bad' | 'info'> = {
  pending: 'warn',
  failed: 'bad',
  paid: 'ok',
  expired: 'neutral',
  refund_pending: 'info',
  refunded: 'info',
};

export const categoryLabel = (c: string | null) => (c ? c[0]!.toUpperCase() + c.slice(1) : 'General');
