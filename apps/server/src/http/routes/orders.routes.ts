import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { buildQuote, createOrder } from '../../modules/orders/orders.service.js';
import { getOrderDetail, listOrders, toQuoteDto } from '../../modules/orders/orders.queries.js';
import { recordPaymentAttempt } from '../../modules/payments/payments.service.js';
import { requestRefund } from '../../modules/refunds/refunds.service.js';
import type { AppDeps } from '../app.js';

const orderRequestSchema = z.object({
  email: z.string().trim().max(254).pipe(z.email('Enter a valid email address')),
  items: z
    .array(z.object({ productId: z.string().min(1).max(64), quantity: z.number().int().min(1).max(99) }))
    .min(1, 'Add at least one product')
    .max(50),
  couponCode: z.string().trim().max(32).optional().nullable(),
});

const idParams = z.object({ id: z.uuid() });
const idempotencyHeader = z.string().min(8).max(128);

export function registerOrderRoutes(app: FastifyInstance, { db }: AppDeps) {
  /** Price an order without creating it — powers the "review your order" step. */
  app.post('/orders/quote', async (req) => {
    const body = orderRequestSchema.parse(req.body);
    return { quote: toQuoteDto(await buildQuote(db, body)) };
  });

  app.post('/orders', async (req, reply) => {
    const body = orderRequestSchema.parse(req.body);
    const key = req.headers['idempotency-key'];
    const idempotencyKey = key === undefined ? undefined : idempotencyHeader.parse(key);
    const { orderId, created } = await createOrder(db, body, idempotencyKey);
    return reply.status(created ? 201 : 200).send({ order: await getOrderDetail(db, orderId) });
  });

  app.get('/orders', async (req) => {
    const query = z
      .object({
        email: z.string().trim().max(254).optional(),
        paymentStatus: z.enum(['pending', 'failed', 'paid', 'expired', 'refund_pending', 'refunded']).optional(),
        before: z.coerce.number().int().positive().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(20),
      })
      .parse(req.query);
    return listOrders(db, query);
  });

  app.get('/orders/:id', async (req) => {
    const { id } = idParams.parse(req.params);
    return { order: await getOrderDetail(db, id) };
  });

  /**
   * Simulated payment. Idempotency-Key is required: a double click or a client retry with the
   * same key returns the original result and never creates a second attempt.
   */
  app.post('/orders/:id/payments', async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const { outcome } = z.object({ outcome: z.enum(['succeeded', 'failed']) }).parse(req.body);
    const idempotencyKey = idempotencyHeader.parse(req.headers['idempotency-key']);
    const payment = await recordPaymentAttempt(db, id, outcome, idempotencyKey);
    return reply.status(payment.replayed ? 200 : 201).send({ payment, order: await getOrderDetail(db, id) });
  });

  /** Full refund. Accepted immediately (202) and processed asynchronously by the worker. */
  app.post('/orders/:id/refund', async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const refund = await requestRefund(db, id);
    return reply.status(refund.created ? 202 : 200).send({ refund, order: await getOrderDetail(db, id) });
  });
}
