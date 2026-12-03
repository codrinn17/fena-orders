import { describe, expect, it } from 'vitest';
import { ALICE, BRIAN, newKey, setupTestContext } from './helpers.js';

const ctx = setupTestContext();

const createOrder = (body: object, key?: string) =>
  ctx.app.inject({ method: 'POST', url: '/api/orders', payload: body, headers: key ? { 'idempotency-key': key } : {} });

const stockOf = async (id: string) =>
  (await ctx.db.selectFrom('products').select('in_stock').where('id', '=', id).executeTakeFirstOrThrow()).in_stock;

describe('order creation', () => {
  it('creates an order in the customer currency with VAT of the delivery country and reserves stock', async () => {
    const res = await createOrder({ email: BRIAN, items: [{ productId: 'prod_headphones', quantity: 2 }] });
    expect(res.statusCode).toBe(201);
    const { order } = res.json();
    expect(order).toMatchObject({
      currency: 'EUR',
      deliveryCountry: 'IE',
      vatRatePercent: 23,
      subtotalMinor: 33800,
      vatMinor: 7774,
      totalMinor: 41574,
      status: 'pending_payment',
      paymentStatus: 'pending',
      availableActions: ['pay'],
    });
    expect(new Date(order.expiresAt).getTime() - new Date(order.createdAt).getTime()).toBe(600_000);
    expect(await stockOf('prod_headphones')).toBe(18);
  });

  it('rejects an unknown email', async () => {
    const res = await createOrder({ email: 'ghost@example.com', items: [{ productId: 'prod_oak_desk', quantity: 1 }] });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('CUSTOMER_NOT_FOUND');
  });

  it('matches the customer email case-insensitively', async () => {
    const res = await createOrder({
      email: '  ALICE@Example.co.uk ',
      items: [{ productId: 'prod_oak_desk', quantity: 1 }],
    });
    expect(res.statusCode).toBe(201);
  });

  it('validates input (empty cart, bad quantity)', async () => {
    expect((await createOrder({ email: ALICE, items: [] })).statusCode).toBe(400);
    expect((await createOrder({ email: ALICE, items: [{ productId: 'prod_oak_desk', quantity: 0 }] })).statusCode).toBe(
      400,
    );
    expect(
      (await createOrder({ email: ALICE, items: [{ productId: 'prod_oak_desk', quantity: 1.5 }] })).statusCode,
    ).toBe(400);
  });

  it('rejects a product without a price in the customer currency', async () => {
    const res = await createOrder({ email: BRIAN, items: [{ productId: 'prod_monitor', quantity: 1 }] }); // GBP only
    expect(res.json().error.code).toBe('PRODUCT_NOT_AVAILABLE_IN_CURRENCY');
  });

  it('merges duplicate lines of the same product', async () => {
    const res = await createOrder({
      email: ALICE,
      items: [
        { productId: 'prod_usb_cable', quantity: 2 },
        { productId: 'prod_usb_cable', quantity: 3 },
      ],
    });
    expect(res.json().order.lines).toHaveLength(1);
    expect(res.json().order.lines[0].quantity).toBe(5);
  });

  it('keeps lines in the order the customer added them', async () => {
    const res = await createOrder({
      email: ALICE,
      items: [
        { productId: 'prod_usb_cable', quantity: 1 },
        { productId: 'prod_desk_lamp', quantity: 1 },
        { productId: 'prod_oak_desk', quantity: 1 },
      ],
    });
    expect(res.json().order.lines.map((l: { productId: string }) => l.productId)).toEqual([
      'prod_usb_cable',
      'prod_desk_lamp',
      'prod_oak_desk',
    ]);
  });

  it('returns errors in the same shape for unknown routes and bad ids', async () => {
    const notFound = await ctx.app.inject({ url: '/api/nope' });
    expect(notFound.statusCode).toBe(404);
    expect(notFound.json().error.code).toBe('NOT_FOUND');
    const badId = await ctx.app.inject({ url: '/api/orders/not-a-uuid' });
    expect(badId.statusCode).toBe(400);
    expect(badId.json().error.code).toBe('VALIDATION_ERROR');
    const missing = await ctx.app.inject({ url: '/api/orders/00000000-0000-4000-8000-000000000000' });
    expect(missing.json().error.code).toBe('ORDER_NOT_FOUND');
  });

  describe('stock', () => {
    it('rejects quantities above stock and leaves stock untouched (whole order is atomic)', async () => {
      const res = await createOrder({
        email: ALICE,
        items: [
          { productId: 'prod_headphones', quantity: 1 },
          { productId: 'prod_smart_tv', quantity: 4 },
        ],
      });
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toMatchObject({
        code: 'OUT_OF_STOCK',
        details: { productId: 'prod_smart_tv', available: 3 },
      });
      expect(await stockOf('prod_headphones')).toBe(20);
    });

    it('allows selling out-of-stock products that allow backorders and flags the backordered units', async () => {
      const res = await createOrder({ email: ALICE, items: [{ productId: 'prod_velvet_sofa', quantity: 2 }] });
      expect(res.statusCode).toBe(201);
      expect(res.json().order.lines[0].backorderedQuantity).toBe(2);
      expect(await stockOf('prod_velvet_sofa')).toBe(-2);
    });

    it('two customers racing for the last unit: exactly one order succeeds', async () => {
      const results = await Promise.all(
        [ALICE, BRIAN, 'dara@example.ie', 'chloe@example.co.uk'].map((email) =>
          createOrder({ email, items: [{ productId: 'prod_ergo_chair', quantity: 1 }] }),
        ),
      );
      expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
      expect(results.filter((r) => r.statusCode === 409).every((r) => r.json().error.code === 'OUT_OF_STOCK')).toBe(
        true,
      );
      expect(await stockOf('prod_ergo_chair')).toBe(0);
    });
  });

  describe('coupons', () => {
    it('applies a category coupon only to matching products', async () => {
      const res = await createOrder({
        email: ALICE,
        couponCode: 'furniture20',
        items: [
          { productId: 'prod_oak_desk', quantity: 1 },
          { productId: 'prod_desk_lamp', quantity: 1 },
        ],
      });
      const { order } = res.json();
      expect(order.coupon).toEqual({ code: 'FURNITURE20', discountPercent: 20, category: 'furniture' });
      expect(order.discountMinor).toBe(4980); // 20% of the desk only
    });

    it.each([
      ['SUMMER15', 'COUPON_EXPIRED'],
      ['NOPE', 'COUPON_NOT_FOUND'],
      ['TECH15', 'COUPON_NOT_FOUND'], // belongs to another customer
    ])('rejects coupon %s with %s', async (code, error) => {
      const res = await createOrder({
        email: ALICE,
        couponCode: code,
        items: [{ productId: 'prod_oak_desk', quantity: 1 }],
      });
      expect(res.json().error.code).toBe(error);
    });

    it('rejects a category coupon when no product in the order matches', async () => {
      const res = await createOrder({
        email: ALICE,
        couponCode: 'FURNITURE20',
        items: [{ productId: 'prod_headphones', quantity: 1 }],
      });
      expect(res.json().error.code).toBe('COUPON_NOT_APPLICABLE');
    });

    it('a coupon cannot be attached to two unpaid orders at the same time', async () => {
      const body = { email: ALICE, couponCode: 'WELCOME10', items: [{ productId: 'prod_usb_cable', quantity: 1 }] };
      const [a, b] = await Promise.all([createOrder(body), createOrder(body)]);
      expect([a.statusCode, b.statusCode].sort()).toEqual([201, 409]);
      expect([a, b].find((r) => r.statusCode === 409)!.json().error.code).toBe('COUPON_IN_USE');
      // the rejected order didn't keep stock
      expect(await stockOf('prod_usb_cable')).toBe(199);
    });
  });

  describe('idempotency', () => {
    it('retrying with the same Idempotency-Key returns the same order', async () => {
      const key = newKey();
      const body = { email: ALICE, items: [{ productId: 'prod_oak_desk', quantity: 1 }] };
      const [first, second] = await Promise.all([createOrder(body, key), createOrder(body, key)]);
      expect(first.json().order.id).toBe(second.json().order.id);
      expect(await stockOf('prod_oak_desk')).toBe(4);
    });
  });

  it('quote endpoint returns the same totals as the created order', async () => {
    const body = {
      email: BRIAN,
      couponCode: 'half12',
      items: [
        { productId: 'prod_keyboard', quantity: 3 },
        { productId: 'prod_desk_lamp', quantity: 1 },
      ],
    };
    const quote = (await ctx.app.inject({ method: 'POST', url: '/api/orders/quote', payload: body })).json().quote;
    const order = (await createOrder(body)).json().order;
    expect(order.totalMinor).toBe(quote.totalMinor);
    expect(order.vatMinor).toBe(quote.vatMinor);
    expect(order.discountMinor).toBe(quote.discountMinor);
  });
});
