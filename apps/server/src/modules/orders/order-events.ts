import type { Executor } from '../../db/database.js';

export type OrderEventType =
  | 'order.created'
  | 'payment.failed'
  | 'payment.succeeded'
  | 'order.expired'
  | 'refund.requested'
  | 'refund.succeeded'
  | 'refund.failed'
  | 'email.sent'
  | 'email.failed';

/** Append-only audit trail shown as the order timeline. */
export async function recordOrderEvent(
  exec: Executor,
  orderId: string,
  type: OrderEventType,
  data: Record<string, unknown> = {},
): Promise<void> {
  await exec.insertInto('order_events').values({ order_id: orderId, type, data: JSON.stringify(data) }).execute();
}
