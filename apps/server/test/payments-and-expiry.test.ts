import { sql } from 'kysely';
import { describe, expect, it } from 'vitest';
import { expireDueOrders } from '../src/modules/expiry/expire-orders.js';
import { recordPaymentAttempt } from '../src/modules/payments/payments.service.js';
import { ALICE, fastForwardPastExpiry, newKey, setupTestContext } from './helpers.js';

const ctx = setupTestContext();

async function createOrder(items = [{ productId: 'prod_smart_tv', quantity: 2 }], couponCode?: string) {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/orders',
    payload: { email: ALICE, items, couponCode },
  });
  expect(res.statusCode).toBe(201);
  return res.json().order as { id: string; totalMinor: number };
}

const pay = (orderId: string, outcome: 'succeeded' | 'failed', key = newKey()) =>
  ctx.app.inject({
    method: 'POST',
    url: `/api/orders/${orderId}/payments`,
    payload: { outcome },
    headers: { 'idempotency-key': key },
  });

const customer = () => ctx.db.selectFrom('customers').selectAll().where('email', '=', ALICE).executeTakeFirstOrThrow();
const stockOf = async (id: string) =>
  (await ctx.db.selectFrom('products').select('in_stock').where('id', '=', id).executeTakeFirstOrThrow()).in_stock;
const coupon = (code: string) =>
  ctx.db
    .selectFrom('discount_coupons')
    .selectAll()
    .where('code', '=', code)
    .where('customer_id', '=', 'cus_alice')
    .executeTakeFirstOrThrow();

describe('payments', () => {
  it('successful payment confirms the order, redeems the coupon, counts a completed order and queues the email', async () => {
    const before = await customer();
    const order = await createOrder([{ productId: 'prod_oak_desk', quantity: 1 }], 'WELCOME10');
    const res = await pay(order.id, 'succeeded');
    expect(res.statusCode).toBe(201);
    expect(res.json().order).toMatchObject({
      status: 'confirmed',
      paymentStatus: 'paid',
      availableActions: ['refund'],
    });
    expect((await customer()).completed_orders_count).toBe(before.completed_orders_count + 1);
    expect((await coupon('WELCOME10')).redeemed_at).not.toBeNull();
    // only queued, not sent yet
    const outbox = await ctx.db
      .selectFrom('outbox_messages')
      .selectAll()
      .where('aggregate_id', '=', order.id)
      .execute();
    expect(outbox).toMatchObject([{ type: 'order.paid', status: 'pending' }]);
    expect(await ctx.db.selectFrom('emails').selectAll().execute()).toHaveLength(0);
  });

  it('a failed payment can be retried until it succeeds', async () => {
    const order = await createOrder();
    expect((await pay(order.id, 'failed')).json().order).toMatchObject({
      paymentStatus: 'failed',
      availableActions: ['pay'],
    });
    expect((await pay(order.id, 'succeeded')).json().order.paymentStatus).toBe('paid');
    const attempts = await ctx.db
      .selectFrom('payment_attempts')
      .select('outcome')
      .where('order_id', '=', order.id)
      .orderBy('created_at')
      .execute();
    expect(attempts.map((a) => a.outcome)).toEqual(['failed', 'succeeded']);
  });

  it('an order cannot be paid twice', async () => {
    const order = await createOrder();
    await pay(order.id, 'succeeded');
    const second = await pay(order.id, 'succeeded');
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe('ORDER_ALREADY_PAID');
  });

  it('double click (same Idempotency-Key) creates one attempt and returns the same result', async () => {
    const order = await createOrder();
    const key = newKey();
    const [a, b] = await Promise.all([pay(order.id, 'succeeded', key), pay(order.id, 'succeeded', key)]);
    expect(a.json().payment.attemptId).toBe(b.json().payment.attemptId);
    const attempts = await ctx.db.selectFrom('payment_attempts').selectAll().where('order_id', '=', order.id).execute();
    expect(attempts).toHaveLength(1);
  });

  it('requires an Idempotency-Key header', async () => {
    const order = await createOrder();
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/payments`,
      payload: { outcome: 'succeeded' },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('expiry (10 minute payment window)', () => {
  it('does not expire orders before their deadline', async () => {
    await createOrder();
    expect(await expireDueOrders(ctx.db)).toEqual([]);
  });

  it('expires unpaid orders after the window and releases stock and coupon', async () => {
    const before = await customer();
    const order = await createOrder(
      [
        { productId: 'prod_smart_tv', quantity: 2 },
        { productId: 'prod_oak_desk', quantity: 1 },
      ],
      'FURNITURE20',
    );
    await pay(order.id, 'failed'); // failed orders expire too
    expect(await stockOf('prod_smart_tv')).toBe(1);

    await fastForwardPastExpiry(ctx.db, order.id);
    expect(await expireDueOrders(ctx.db)).toEqual([order.id]);

    const detail = (await ctx.app.inject({ url: `/api/orders/${order.id}` })).json().order;
    expect(detail).toMatchObject({ status: 'cancelled', paymentStatus: 'expired', availableActions: [] });
    expect(await stockOf('prod_smart_tv')).toBe(3);
    expect(await stockOf('prod_oak_desk')).toBe(5);
    expect((await coupon('FURNITURE20')).reserved_by_order_id).toBeNull();
    expect((await customer()).abandoned_orders_count).toBe(before.abandoned_orders_count + 1);
    expect(await expireDueOrders(ctx.db)).toEqual([]);
  });

  it('the released coupon can be used on a new order', async () => {
    const order = await createOrder([{ productId: 'prod_usb_cable', quantity: 1 }], 'WELCOME10');
    const blocked = await ctx.app.inject({
      method: 'POST',
      url: '/api/orders',
      payload: { email: ALICE, couponCode: 'WELCOME10', items: [{ productId: 'prod_usb_cable', quantity: 1 }] },
    });
    expect(blocked.json().error.code).toBe('COUPON_IN_USE');
    await fastForwardPastExpiry(ctx.db, order.id);
    await expireDueOrders(ctx.db);
    await createOrder([{ productId: 'prod_usb_cable', quantity: 1 }], 'WELCOME10');
  });

  it('a coupon held by an order past its deadline can be reused before the expiry job runs', async () => {
    const first = await createOrder([{ productId: 'prod_usb_cable', quantity: 1 }], 'WELCOME10');
    await fastForwardPastExpiry(ctx.db, first.id);
    const second = await createOrder([{ productId: 'prod_usb_cable', quantity: 1 }], 'WELCOME10');
    expect((await coupon('WELCOME10')).reserved_by_order_id).toBe(second.id);
    // the late sweep of the first order must not take the coupon away from the second
    expect(await expireDueOrders(ctx.db)).toEqual([first.id]);
    expect((await coupon('WELCOME10')).reserved_by_order_id).toBe(second.id);
  });

  it('paying after the deadline is rejected even if the expiry job has not run yet', async () => {
    const order = await createOrder();
    await fastForwardPastExpiry(ctx.db, order.id);
    const res = await pay(order.id, 'succeeded');
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('ORDER_EXPIRED');
  });

  it('paid orders are never expired', async () => {
    const order = await createOrder();
    await pay(order.id, 'succeeded');
    await fastForwardPastExpiry(ctx.db, order.id);
    expect(await expireDueOrders(ctx.db)).toEqual([]);
  });

  it('race: payment and expiry at the same moment: exactly one wins, stock stays consistent', async () => {
    for (let i = 0; i < 10; i++) {
      const order = await createOrder([{ productId: 'prod_headphones', quantity: 1 }]);
      // deadline a few ms ahead so both hit the boundary together
      await ctx.db
        .updateTable('orders')
        .set({ expires_at: sql`now() + interval '15 milliseconds'` })
        .where('id', '=', order.id)
        .execute();
      await new Promise((r) => setTimeout(r, 12));
      const [payResult] = await Promise.allSettled([
        recordPaymentAttempt(ctx.db, order.id, 'succeeded', newKey()),
        expireDueOrders(ctx.db),
        new Promise((r) => setTimeout(r, 5)).then(() => expireDueOrders(ctx.db)),
      ]);
      const final = await ctx.db
        .selectFrom('orders')
        .select('payment_status')
        .where('id', '=', order.id)
        .executeTakeFirstOrThrow();
      if (payResult.status === 'fulfilled') expect(final.payment_status).toBe('paid');
      else {
        // payment lost: rejected, and the order expires now or on the next tick
        expect((payResult.reason as { code: string }).code).toBe('ORDER_EXPIRED');
        await expireDueOrders(ctx.db);
        expect(
          (
            await ctx.db
              .selectFrom('orders')
              .select('payment_status')
              .where('id', '=', order.id)
              .executeTakeFirstOrThrow()
          ).payment_status,
        ).toBe('expired');
      }
    }
    const paid = await ctx.db
      .selectFrom('orders')
      .select(sql<number>`count(*)::int`.as('n'))
      .where('payment_status', '=', 'paid')
      .executeTakeFirstOrThrow();
    expect(await stockOf('prod_headphones')).toBe(20 - paid.n);
  });

  it('several worker instances can run the expiry job concurrently without double-processing', async () => {
    const orders = await Promise.all(
      Array.from({ length: 6 }, () => createOrder([{ productId: 'prod_usb_cable', quantity: 1 }])),
    );
    for (const o of orders) await fastForwardPastExpiry(ctx.db, o.id);
    const results = await Promise.all([expireDueOrders(ctx.db), expireDueOrders(ctx.db), expireDueOrders(ctx.db)]);
    const all = results.flat();
    expect(all).toHaveLength(6);
    expect(new Set(all).size).toBe(6);
    expect(await stockOf('prod_usb_cable')).toBe(200);
    expect((await customer()).abandoned_orders_count).toBe(1 + 6);
  });
});
