import { sql } from 'kysely';
import type { Database } from '../../db/database.js';
import { recordOrderEvent } from '../orders/order-events.js';

// One short transaction per order. An order that is being paid right now is locked, so SKIP LOCKED
// skips it and the next tick re-checks it.
export async function expireDueOrders(db: Database, maxOrders = 100): Promise<string[]> {
  const expired: string[] = [];
  for (let i = 0; i < maxOrders; i++) {
    const orderId = await db.transaction().execute(async (tx) => {
      const order = await tx
        .selectFrom('orders')
        .select(['id', 'customer_id', 'coupon_id'])
        .where('payment_status', 'in', ['pending', 'failed'])
        .where('expires_at', '<=', sql<Date>`now()`)
        .orderBy('expires_at')
        .limit(1)
        .forUpdate()
        .skipLocked()
        .executeTakeFirst();
      if (!order) return null;

      await tx
        .updateTable('orders')
        .set({ payment_status: 'expired', status: 'cancelled', expired_at: sql`now()`, updated_at: sql`now()` })
        .where('id', '=', order.id)
        .execute();

      const lines = await tx
        .selectFrom('order_lines')
        .select(['product_id', 'quantity'])
        .where('order_id', '=', order.id)
        .orderBy('product_id')
        .execute();
      for (const line of lines) {
        await tx
          .updateTable('products')
          .set({ in_stock: sql`in_stock + ${line.quantity}` })
          .where('id', '=', line.product_id)
          .execute();
      }

      if (order.coupon_id !== null) {
        await tx
          .updateTable('discount_coupons')
          .set({ reserved_by_order_id: null })
          .where('id', '=', order.coupon_id)
          .where('reserved_by_order_id', '=', order.id)
          .where('redeemed_at', 'is', null)
          .execute();
      }

      await tx
        .updateTable('customers')
        .set({ abandoned_orders_count: sql`abandoned_orders_count + 1` })
        .where('id', '=', order.customer_id)
        .execute();
      await recordOrderEvent(tx, order.id, 'order.expired', {
        reason: 'No successful payment within the payment window',
      });
      return order.id;
    });
    if (!orderId) break;
    expired.push(orderId);
  }
  return expired;
}
