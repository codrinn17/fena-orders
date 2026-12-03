import type { Database } from '../../db/database.js';
import { recordOrderEvent } from '../orders/order-events.js';
import type { EmailProvider } from './email-provider.js';
import { orderConfirmationEmail, refundConfirmationEmail } from './templates.js';

async function loadOrder(db: Database, orderId: string) {
  const order = await db.selectFrom('orders').selectAll().where('id', '=', orderId).executeTakeFirstOrThrow();
  const lines = await db.selectFrom('order_lines').selectAll().where('order_id', '=', orderId).orderBy('id').execute();
  return { order, lines };
}

export async function sendOrderConfirmation(db: Database, email: EmailProvider, orderId: string): Promise<void> {
  const { order, lines } = await loadOrder(db, orderId);
  const content = orderConfirmationEmail(order, lines);
  const { delivered } = await email.send({
    dedupeKey: `order-confirmation:${orderId}`,
    orderId,
    to: order.customer_email,
    ...content,
  });
  if (delivered)
    await recordOrderEvent(db, orderId, 'email.sent', { kind: 'order_confirmation', to: order.customer_email });
}

export async function sendRefundConfirmation(db: Database, email: EmailProvider, orderId: string): Promise<void> {
  const { order } = await loadOrder(db, orderId);
  const content = refundConfirmationEmail(order);
  const { delivered } = await email.send({
    dedupeKey: `refund-confirmation:${orderId}`,
    orderId,
    to: order.customer_email,
    ...content,
  });
  if (delivered)
    await recordOrderEvent(db, orderId, 'email.sent', { kind: 'refund_confirmation', to: order.customer_email });
}
