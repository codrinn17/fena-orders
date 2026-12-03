import type { Order, OrderStatus, PaymentStatus } from '../db/types.js';

export type OrderAction = 'pay' | 'refund';

// pending/failed -> paid -> refund_pending -> refunded
// pending/failed -> expired (10 min after creation)
// The services enforce this under row locks; the UI only uses it to decide which buttons to show.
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
