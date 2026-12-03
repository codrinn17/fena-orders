import type { Order, OrderStatus, PaymentStatus } from '../db/types.js';

export type OrderAction = 'pay' | 'refund';

/**
 * Single place that decides which customer actions are available for an order.
 * The API enforces the same rules (with row locks), the UI only uses this to render buttons.
 *
 *   pending ──pay ok──▶ paid ──refund──▶ refund_pending ──▶ refunded
 *     │  ▲                                     
 *  pay fail │ (retry allowed until expiry)
 *     ▼  │
 *   failed ──(10 min after creation, no successful payment)──▶ expired
 */
export function availableActions(order: Pick<Order, 'payment_status' | 'expires_at'>, now = new Date()): OrderAction[] {
  switch (order.payment_status) {
    case 'pending':
    case 'failed':
      return order.expires_at.getTime() > now.getTime() ? ['pay'] : [];
    case 'paid':
      return ['refund'];
    default:
      return [];
  }
}

export const PAYABLE_STATUSES: PaymentStatus[] = ['pending', 'failed'];

export const ORDER_STATUS_FOR: Record<PaymentStatus, OrderStatus> = {
  pending: 'pending_payment',
  failed: 'pending_payment',
  paid: 'confirmed',
  expired: 'cancelled',
  refund_pending: 'confirmed',
  refunded: 'refunded',
};
