import { sql } from 'kysely';
import type { Database } from '../../db/database.js';
import { Errors } from '../../domain/errors.js';
import { recordOrderEvent } from '../orders/order-events.js';
import { enqueueOutboxMessage } from '../outbox/outbox.js';

export type SimulatedOutcome = 'succeeded' | 'failed';

export interface PaymentResult {
  attemptId: string;
  outcome: SimulatedOutcome;
  replayed: boolean;
}

/**
 * Records a simulated payment attempt (no real provider, brief §7.2).
 *
 * The order row is locked FOR UPDATE, so this and the expiry job are serialised per order:
 * a payment arriving at the exact moment the order expires either wins (paid) or loses (ORDER_EXPIRED) —
 * never both. The expiry deadline is checked with the database clock.
 *
 * On success, the confirmation email is NOT sent here: an outbox message is committed in the same
 * transaction and the worker sends it later. Email problems can never delay or undo a payment.
 */
export async function recordPaymentAttempt(
  db: Database,
  orderId: string,
  outcome: SimulatedOutcome,
  idempotencyKey: string,
): Promise<PaymentResult> {
  return db.transaction().execute(async (tx) => {
    const order = await tx
      .selectFrom('orders')
      .selectAll()
      .select(sql<boolean>`expires_at <= now()`.as('window_closed'))
      .where('id', '=', orderId)
      .forUpdate()
      .executeTakeFirst();
    if (!order) throw Errors.orderNotFound();

    // Idempotent replay: a retried request (double click, network retry) returns the original result.
    const previous = await tx
      .selectFrom('payment_attempts')
      .select(['id', 'outcome'])
      .where('order_id', '=', orderId)
      .where('idempotency_key', '=', idempotencyKey)
      .executeTakeFirst();
    if (previous) {
      if (previous.outcome !== outcome) throw Errors.idempotencyConflict();
      return { attemptId: previous.id, outcome: previous.outcome, replayed: true };
    }

    if (['paid', 'refund_pending', 'refunded'].includes(order.payment_status)) throw Errors.orderAlreadyPaid();
    if (order.payment_status === 'expired' || order.window_closed) throw Errors.orderExpired();
    if (order.payment_status !== 'pending' && order.payment_status !== 'failed') {
      throw Errors.notPayable(order.payment_status);
    }

    const attempt = await tx
      .insertInto('payment_attempts')
      .values({
        order_id: orderId,
        outcome,
        amount_minor: order.total_minor,
        currency: order.currency,
        failure_reason: outcome === 'failed' ? 'Card declined (simulated)' : null,
        idempotency_key: idempotencyKey,
      })
      .returning(['id'])
      .executeTakeFirstOrThrow();

    if (outcome === 'failed') {
      // The customer may retry until the payment window closes.
      await tx
        .updateTable('orders')
        .set({ payment_status: 'failed', updated_at: sql`now()` })
        .where('id', '=', orderId)
        .execute();
      await recordOrderEvent(tx, orderId, 'payment.failed', { attemptId: attempt.id, reason: 'Card declined (simulated)' });
      return { attemptId: attempt.id, outcome, replayed: false };
    }

    await tx
      .updateTable('orders')
      .set({ payment_status: 'paid', status: 'confirmed', paid_at: sql`now()`, updated_at: sql`now()` })
      .where('id', '=', orderId)
      .execute();
    if (order.coupon_id !== null) {
      await tx.updateTable('discount_coupons').set({ redeemed_at: sql`now()` }).where('id', '=', order.coupon_id).execute();
    }
    await tx
      .updateTable('customers')
      .set({ completed_orders_count: sql`completed_orders_count + 1` })
      .where('id', '=', order.customer_id)
      .execute();
    await recordOrderEvent(tx, orderId, 'payment.succeeded', { attemptId: attempt.id, amountMinor: order.total_minor });
    await enqueueOutboxMessage(tx, { type: 'order.paid', aggregateId: orderId });

    return { attemptId: attempt.id, outcome, replayed: false };
  });
}
