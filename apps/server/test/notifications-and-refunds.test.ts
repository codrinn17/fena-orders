import { describe, expect, it } from 'vitest';
import { dispatchOutbox, requeueDeadMessage } from '../src/modules/outbox/dispatcher.js';
import { sql } from 'kysely';
import {
  ALICE,
  FakeEmailProvider,
  FakeGateway,
  handlersWith,
  makeOutboxDue,
  newKey,
  setupTestContext,
} from './helpers.js';

const ctx = setupTestContext();

async function paidOrder() {
  const order = (
    await ctx.app.inject({
      method: 'POST',
      url: '/api/orders',
      payload: { email: ALICE, items: [{ productId: 'prod_oak_desk', quantity: 1 }] },
    })
  ).json().order;
  const res = await ctx.app.inject({
    method: 'POST',
    url: `/api/orders/${order.id}/payments`,
    payload: { outcome: 'succeeded' },
    headers: { 'idempotency-key': newKey() },
  });
  expect(res.json().order.paymentStatus).toBe('paid');
  return order.id as string;
}
const outboxFor = (orderId: string) =>
  ctx.db.selectFrom('outbox_messages').selectAll().where('aggregate_id', '=', orderId).orderBy('id').execute();
const orderStatus = async (id: string) =>
  await ctx.db.selectFrom('orders').select(['payment_status', 'status']).where('id', '=', id).executeTakeFirstOrThrow();

describe('order confirmation email', () => {
  it('is sent by the worker with the order details', async () => {
    const email = new FakeEmailProvider(ctx.db);
    const orderId = await paidOrder();
    await dispatchOutbox(ctx.db, handlersWith(ctx.db, email));
    expect(email.sent).toHaveLength(1);
    expect(email.sent[0]).toMatchObject({ to: ALICE, subject: expect.stringMatching(/^Order #\d+ confirmed$/) });
    expect(email.sent[0]!.text).toContain('Oak Writing Desk × 1');
    expect(email.sent[0]!.text).toContain('Total paid: £298.80');
    expect((await outboxFor(orderId))[0]!.status).toBe('done');
  });

  it('temporary failures are retried with backoff and never affect the paid order', async () => {
    const email = new FakeEmailProvider(ctx.db);
    email.failuresLeft = 2;
    const orderId = await paidOrder();
    const handlers = handlersWith(ctx.db, email);

    expect(await dispatchOutbox(ctx.db, handlers)).toMatchObject({ failed: 1 });
    let [msg] = await outboxFor(orderId);
    expect(msg).toMatchObject({ status: 'pending', attempts: 1, last_error: 'SMTP 421 temporary failure' });
    expect(msg!.next_attempt_at.getTime()).toBeGreaterThan(Date.now()); // scheduled in the future
    expect(await dispatchOutbox(ctx.db, handlers)).toMatchObject({ processed: 0 }); // not due yet

    await makeOutboxDue(ctx.db);
    await dispatchOutbox(ctx.db, handlers); // fails again
    await makeOutboxDue(ctx.db);
    await dispatchOutbox(ctx.db, handlers); // succeeds
    [msg] = await outboxFor(orderId);
    expect(msg).toMatchObject({ status: 'done', attempts: 3 });
    expect(email.sent).toHaveLength(1);
    expect(await orderStatus(orderId)).toEqual({ payment_status: 'paid', status: 'confirmed' });
  });

  it('after max attempts the message is dead-lettered (not lost) and can be retried manually', async () => {
    const email = new FakeEmailProvider(ctx.db);
    email.failuresLeft = 100;
    const orderId = await paidOrder();
    const handlers = handlersWith(ctx.db, email);
    for (let i = 0; i < 3; i++) {
      await dispatchOutbox(ctx.db, handlers);
      await makeOutboxDue(ctx.db);
    }
    const [dead] = await outboxFor(orderId);
    expect(dead).toMatchObject({ status: 'dead', attempts: 3 });
    expect(await orderStatus(orderId)).toEqual({ payment_status: 'paid', status: 'confirmed' });
    const events = await ctx.db.selectFrom('order_events').select('type').where('order_id', '=', orderId).execute();
    expect(events.map((e) => e.type)).toContain('email.failed');

    email.failuresLeft = 0;
    expect(await requeueDeadMessage(ctx.db, dead!.id)).toBe(true);
    await dispatchOutbox(ctx.db, handlers);
    expect(email.sent).toHaveLength(1);
  });

  it("a crashed worker's message is re-claimed after its lease expires, and the email is not duplicated", async () => {
    const email = new FakeEmailProvider(ctx.db);
    const orderId = await paidOrder();
    // worker claimed it, sent the email, then died before marking it done
    await ctx.db
      .updateTable('outbox_messages')
      .set({ status: 'processing', attempts: 1, locked_until: sql`now() - interval '1 second'` })
      .where('aggregate_id', '=', orderId)
      .execute();
    await email.send({
      dedupeKey: `order-confirmation:${orderId}`,
      orderId,
      to: ALICE,
      subject: 's',
      text: 't',
      html: 'h',
    });
    email.sent = [];

    await dispatchOutbox(ctx.db, handlersWith(ctx.db, email));
    expect((await outboxFor(orderId))[0]!.status).toBe('done');
    expect(email.sent).toHaveLength(0); // dedupe key prevented a second email
    expect(await ctx.db.selectFrom('emails').selectAll().where('order_id', '=', orderId).execute()).toHaveLength(1);
  });

  it('concurrent dispatchers never process the same message twice', async () => {
    const email = new FakeEmailProvider(ctx.db);
    const ids = await Promise.all(Array.from({ length: 5 }, paidOrder));
    const handlers = handlersWith(ctx.db, email);
    await Promise.all([
      dispatchOutbox(ctx.db, handlers),
      dispatchOutbox(ctx.db, handlers),
      dispatchOutbox(ctx.db, handlers),
    ]);
    expect(email.sent).toHaveLength(5);
    for (const id of ids) expect((await outboxFor(id))[0]!.attempts).toBe(1);
  });
});

describe('refunds', () => {
  const refund = (orderId: string) => ctx.app.inject({ method: 'POST', url: `/api/orders/${orderId}/refund` });

  it('full refund flow: accepted → processed by the worker → refunded + email', async () => {
    const email = new FakeEmailProvider(ctx.db);
    const gateway = new FakeGateway();
    const orderId = await paidOrder();
    const before = await ctx.db
      .selectFrom('customers')
      .select('completed_orders_count')
      .where('email', '=', ALICE)
      .executeTakeFirstOrThrow();

    const res = await refund(orderId);
    expect(res.statusCode).toBe(202);
    expect(res.json().order).toMatchObject({ paymentStatus: 'refund_pending', availableActions: [] });

    const handlers = handlersWith(ctx.db, email, gateway);
    await dispatchOutbox(ctx.db, handlers); // confirmation email + refund
    await dispatchOutbox(ctx.db, handlers); // refund email (queued by the refund)

    const detail = (await ctx.app.inject({ url: `/api/orders/${orderId}` })).json().order;
    expect(detail).toMatchObject({ status: 'refunded', paymentStatus: 'refunded', refund: { status: 'succeeded' } });
    expect(email.sent.map((e) => e.subject)).toEqual([
      expect.stringMatching(/confirmed/),
      expect.stringMatching(/Refund/),
    ]);
    const after = await ctx.db
      .selectFrom('customers')
      .select('completed_orders_count')
      .where('email', '=', ALICE)
      .executeTakeFirstOrThrow();
    expect(after.completed_orders_count).toBe(before.completed_orders_count - 1);
  });

  it('only paid orders can be refunded', async () => {
    const order = (
      await ctx.app.inject({
        method: 'POST',
        url: '/api/orders',
        payload: { email: ALICE, items: [{ productId: 'prod_oak_desk', quantity: 1 }] },
      })
    ).json().order;
    const res = await refund(order.id);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('ORDER_NOT_REFUNDABLE');
  });

  it('requesting a refund twice creates a single refund', async () => {
    const orderId = await paidOrder();
    const [a, b] = await Promise.all([refund(orderId), refund(orderId)]);
    expect(a.json().refund.refundId).toBe(b.json().refund.refundId);
    expect(await ctx.db.selectFrom('refunds').selectAll().where('order_id', '=', orderId).execute()).toHaveLength(1);
  });

  it('a transient provider failure is retried; the provider gets the same idempotency key', async () => {
    const gateway = new FakeGateway();
    gateway.failuresLeft = 1;
    const orderId = await paidOrder();
    await refund(orderId);
    const handlers = handlersWith(ctx.db, new FakeEmailProvider(ctx.db), gateway);
    await dispatchOutbox(ctx.db, handlers);
    expect((await orderStatus(orderId)).payment_status).toBe('refund_pending');
    await makeOutboxDue(ctx.db);
    await dispatchOutbox(ctx.db, handlers);
    expect((await orderStatus(orderId)).payment_status).toBe('refunded');
    expect(new Set(gateway.calls).size).toBe(1);
    expect(gateway.calls).toHaveLength(2);
  });
});
