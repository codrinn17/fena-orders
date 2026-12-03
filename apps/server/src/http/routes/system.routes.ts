import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { config } from '../../config.js';
import { requeueDeadMessage } from '../../modules/outbox/dispatcher.js';
import {
  getSimulationSettings,
  simulationSettingsSchema,
  updateSimulationSettings,
} from '../../modules/simulation/simulation-settings.js';
import type { AppDeps } from '../app.js';

// Ops/demo endpoints. Would need admin auth in production.
export function registerSystemRoutes(app: FastifyInstance, { db }: AppDeps) {
  app.get('/system/outbox', async () => {
    const messages = await db.selectFrom('outbox_messages').selectAll().orderBy('id', 'desc').limit(50).execute();
    return {
      messages: messages.map((m) => ({
        id: m.id,
        type: m.type,
        orderId: m.aggregate_id,
        status: m.status,
        attempts: m.attempts,
        maxAttempts: m.max_attempts,
        nextAttemptAt: m.next_attempt_at,
        lastError: m.last_error,
        createdAt: m.created_at,
        processedAt: m.processed_at,
      })),
    };
  });

  app.post('/system/outbox/:id/retry', async (req, reply) => {
    const { id } = z.object({ id: z.coerce.number().int().positive() }).parse(req.params);
    const ok = await requeueDeadMessage(db, id);
    if (!ok)
      return reply
        .status(409)
        .send({ error: { code: 'NOT_DEAD', message: 'Only dead-lettered messages can be retried.' } });
    return { requeued: true };
  });

  app.get('/system/emails', async () => {
    const emails = await db
      .selectFrom('emails')
      .innerJoin('orders', 'orders.id', 'emails.order_id')
      .select([
        'emails.id',
        'emails.to_address',
        'emails.subject',
        'emails.sent_at',
        'emails.html_body',
        'emails.order_id',
        'orders.order_number',
      ])
      .orderBy('emails.sent_at', 'desc')
      .limit(50)
      .execute();
    return {
      emails: emails.map((e) => ({
        id: e.id,
        to: e.to_address,
        subject: e.subject,
        sentAt: e.sent_at,
        html: e.html_body,
        orderId: e.order_id,
        orderNumber: e.order_number,
      })),
    };
  });

  app.get('/system/simulation', async () => ({ settings: await getSimulationSettings(db) }));
  app.put('/system/simulation', async (req) => {
    const patch = simulationSettingsSchema.partial().parse(req.body);
    return { settings: await updateSimulationSettings(db, patch) };
  });

  if (!config.isProduction) {
    app.get('/demo/customers', async () => {
      const customers = await db.selectFrom('customers').selectAll().orderBy('id').execute();
      const coupons = await db.selectFrom('discount_coupons').selectAll().orderBy('code').execute();
      return {
        customers: customers.map((c) => ({
          email: c.email,
          name: c.name,
          deliveryCountry: c.delivery_country,
          orderCurrency: c.order_currency,
          completedOrdersCount: c.completed_orders_count,
          abandonedOrdersCount: c.abandoned_orders_count,
          coupons: coupons
            .filter((k) => k.customer_id === c.id)
            .map((k) => ({
              code: k.code,
              discountPercent: k.discount_bps / 100,
              category: k.category,
              expired: k.expired,
              status: k.redeemed_at
                ? 'used'
                : k.reserved_by_order_id
                  ? 'reserved'
                  : k.expired
                    ? 'expired'
                    : 'available',
            })),
        })),
      };
    });
  }
}
