import { sql } from 'kysely';
import type { Database } from '../../db/database.js';
import { Errors } from '../../domain/errors.js';
import { recordOrderEvent } from '../orders/order-events.js';
import { enqueueOutboxMessage } from '../outbox/outbox.js';
import type { PaymentGateway } from '../payments/payment-gateway.js';

/**
 * Step 1 (API, synchronous): accept the refund request. Full refunds only (brief §7.4).
 * Idempotent: asking again for an order that is already being refunded returns the same refund.
 * The actual (simulated) provider call happens asynchronously in the worker — like a real PSP,
 * where refunds are not instant and can fail transiently.
 */
export async function requestRefund(db: Database, orderId: string): Promise<{ refundId: string; created: boolean }> {
  return db.transaction().execute(async (tx) => {
    const order = await tx.selectFrom('orders').selectAll().where('id', '=', orderId).forUpdate().executeTakeFirst();
    if (!order) throw Errors.orderNotFound();

    if (order.payment_status === 'refund_pending' || order.payment_status === 'refunded') {
      const existing = await tx.selectFrom('refunds').select('id').where('order_id', '=', orderId).executeTakeFirstOrThrow();
      return { refundId: existing.id, created: false };
    }
    if (order.payment_status !== 'paid') throw Errors.notRefundable(order.payment_status);

    const refund = await tx
      .insertInto('refunds')
      .values({ order_id: orderId, amount_minor: order.total_minor, currency: order.currency, status: 'pending' })
      .returning(['id'])
      .executeTakeFirstOrThrow();
    await tx
      .updateTable('orders')
      .set({ payment_status: 'refund_pending', updated_at: sql`now()` })
      .where('id', '=', orderId)
      .execute();
    await recordOrderEvent(tx, orderId, 'refund.requested', { refundId: refund.id, amountMinor: order.total_minor });
    await enqueueOutboxMessage(tx, { type: 'refund.requested', aggregateId: orderId, payload: { refundId: refund.id } });
    return { refundId: refund.id, created: true };
  });
}

/**
 * Step 2 (worker): execute the refund with the (simulated) payment provider.
 * Throwing makes the outbox retry with backoff. The provider call uses the refund id as an
 * idempotency key, so a retry after a crash can never refund twice.
 */
export async function processRefund(db: Database, gateway: PaymentGateway, refundId: string): Promise<void> {
  const refund = await db.selectFrom('refunds').selectAll().where('id', '=', refundId).executeTakeFirst();
  if (!refund || refund.status === 'succeeded') return; // already done — at-least-once delivery

  const { providerReference } = await gateway.refund({
    idempotencyKey: refund.id,
    amountMinor: refund.amount_minor,
    currency: refund.currency,
  });

  await db.transaction().execute(async (tx) => {
    const locked = await tx.selectFrom('refunds').select('status').where('id', '=', refundId).forUpdate().executeTakeFirstOrThrow();
    if (locked.status === 'succeeded') return;

    await tx
      .updateTable('refunds')
      .set({ status: 'succeeded', provider_reference: providerReference, completed_at: sql`now()` })
      .where('id', '=', refundId)
      .execute();
    const order = await tx
      .updateTable('orders')
      .set({ payment_status: 'refunded', status: 'refunded', refunded_at: sql`now()`, updated_at: sql`now()` })
      .where('id', '=', refund.order_id)
      .returning(['customer_id'])
      .executeTakeFirstOrThrow();
    // A refunded order no longer counts as completed. Stock is NOT restocked automatically (see docs/DECISIONS.md).
    await tx
      .updateTable('customers')
      .set({ completed_orders_count: sql`GREATEST(completed_orders_count - 1, 0)` })
      .where('id', '=', order.customer_id)
      .execute();
    await recordOrderEvent(tx, refund.order_id, 'refund.succeeded', { refundId, providerReference });
    await enqueueOutboxMessage(tx, { type: 'refund.succeeded', aggregateId: refund.order_id, payload: { refundId } });
  });
}
