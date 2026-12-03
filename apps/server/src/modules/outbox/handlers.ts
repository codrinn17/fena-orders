import type { Database } from '../../db/database.js';
import type { EmailProvider } from '../notifications/email-provider.js';
import { sendOrderConfirmation, sendRefundConfirmation } from '../notifications/notifications.service.js';
import type { PaymentGateway } from '../payments/payment-gateway.js';
import { processRefund } from '../refunds/refunds.service.js';
import type { OutboxHandlers } from './dispatcher.js';

export function createOutboxHandlers(deps: {
  db: Database;
  email: EmailProvider;
  gateway: PaymentGateway;
}): OutboxHandlers {
  const { db, email, gateway } = deps;
  return {
    'order.paid': (m) => sendOrderConfirmation(db, email, m.aggregate_id),
    'refund.requested': (m) => processRefund(db, gateway, String(m.payload.refundId)),
    'refund.succeeded': (m) => sendRefundConfirmation(db, email, m.aggregate_id),
  };
}
