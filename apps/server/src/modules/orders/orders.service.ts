import { sql } from 'kysely';
import type { Database, Executor } from '../../db/database.js';
import type { Coupon, Customer, Product } from '../../db/types.js';
import { config } from '../../config.js';
import { Errors } from '../../domain/errors.js';
import { STANDARD_VAT_BPS } from '../../domain/money.js';
import { calculatePricing, couponAppliesTo, type PricingResult } from '../../domain/pricing.js';
import { recordOrderEvent } from './order-events.js';

export interface OrderRequest {
  email: string;
  items: { productId: string; quantity: number }[];
  couponCode?: string | null;
}

export interface Quote {
  customer: Customer;
  coupon: Coupon | null;
  vatRateBps: number;
  pricing: PricingResult;
  products: Map<string, Product>;
}

function mergeItems(items: OrderRequest['items']): { productId: string; quantity: number }[] {
  const merged = new Map<string, number>();
  for (const item of items) merged.set(item.productId, (merged.get(item.productId) ?? 0) + item.quantity);
  return [...merged.entries()].map(([productId, quantity]) => ({ productId, quantity }));
}

export async function findCustomerByEmail(exec: Executor, email: string): Promise<Customer | undefined> {
  return exec
    .selectFrom('customers')
    .selectAll()
    .where(sql<string>`lower(email)`, '=', email.trim().toLowerCase())
    .executeTakeFirst();
}

// Used by the review step and inside createOrder, so the preview and the real order can't disagree.
export async function buildQuote(exec: Executor, request: OrderRequest): Promise<Quote> {
  const customer = await findCustomerByEmail(exec, request.email);
  if (!customer) throw Errors.customerNotFound();

  const items = mergeItems(request.items);
  const productRows = await exec
    .selectFrom('products')
    .selectAll()
    .where(
      'id',
      'in',
      items.map((i) => i.productId),
    )
    .execute();
  const products = new Map(productRows.map((p) => [p.id, p]));

  const currency = customer.order_currency;
  const pricingLines = items.map((item) => {
    const product = products.get(item.productId);
    if (!product) throw Errors.productNotFound(item.productId);
    const unitPrice = currency === 'GBP' ? product.price_gbp_minor : product.price_eur_minor;
    if (unitPrice === null) throw Errors.productNotAvailableInCurrency(product.id, product.name, currency);
    if (!product.allow_selling_when_out_of_stock && product.in_stock < item.quantity) {
      throw Errors.outOfStock(product.id, product.name, product.in_stock);
    }
    return { productId: product.id, unitPriceMinor: unitPrice, quantity: item.quantity, category: product.category };
  });

  let coupon: Coupon | null = null;
  const code = request.couponCode?.trim().toUpperCase();
  if (code) {
    coupon =
      (await exec
        .selectFrom('discount_coupons')
        .selectAll()
        .where('customer_id', '=', customer.id)
        .where('code', '=', code)
        .executeTakeFirst()) ?? null;
    if (!coupon) throw Errors.couponNotFound();
    if (coupon.expired) throw Errors.couponExpired();
    if (coupon.redeemed_at) throw Errors.couponAlreadyUsed();
    if (coupon.reserved_by_order_id && !(await isPastDeadline(exec, coupon.reserved_by_order_id))) {
      throw Errors.couponInUse();
    }
    const c = coupon;
    if (!pricingLines.some((l) => couponAppliesTo({ discountBps: c.discount_bps, category: c.category }, l.category))) {
      throw Errors.couponNotApplicable(c.category ?? 'any');
    }
  }

  const vatRateBps = STANDARD_VAT_BPS[customer.delivery_country];
  const pricing = calculatePricing(
    pricingLines,
    vatRateBps,
    coupon ? { discountBps: coupon.discount_bps, category: coupon.category } : null,
  );
  return { customer, coupon, vatRateBps, pricing, products };
}

// A coupon held by an order whose payment window has closed is free again, even if the expiry job
// hasn't swept that order yet. The job only releases the coupon if that order still holds it.
async function isPastDeadline(exec: Executor, orderId: string): Promise<boolean> {
  const row = await exec
    .selectFrom('orders')
    .select('id')
    .where('id', '=', orderId)
    .where('payment_status', 'in', ['pending', 'failed'])
    .where('expires_at', '<=', sql<Date>`now()`)
    .executeTakeFirst();
  return row !== undefined;
}

function isUniqueViolation(error: unknown, constraint?: string): boolean {
  const e = error as { code?: string; constraint?: string };
  return e?.code === '23505' && (constraint === undefined || e.constraint === constraint);
}

async function findByIdempotencyKey(db: Database, key: string) {
  return db.selectFrom('orders').select(['id', 'customer_email']).where('idempotency_key', '=', key).executeTakeFirst();
}

export async function createOrder(
  db: Database,
  request: OrderRequest,
  idempotencyKey?: string,
): Promise<{ orderId: string; created: boolean }> {
  if (idempotencyKey) {
    const existing = await findByIdempotencyKey(db, idempotencyKey);
    if (existing) return replay(existing, request);
  }

  try {
    const orderId = await db.transaction().execute(async (tx) => {
      const quote = await buildQuote(tx, request);
      const { customer, coupon, pricing } = quote;

      const order = await tx
        .insertInto('orders')
        .values({
          customer_id: customer.id,
          customer_email: customer.email,
          customer_name: customer.name,
          delivery_country: customer.delivery_country,
          currency: customer.order_currency,
          vat_rate_bps: quote.vatRateBps,
          coupon_id: coupon?.id ?? null,
          coupon_code: coupon?.code ?? null,
          coupon_discount_bps: coupon?.discount_bps ?? null,
          coupon_category: coupon?.category ?? null,
          subtotal_minor: pricing.subtotalMinor,
          discount_minor: pricing.discountMinor,
          vat_minor: pricing.vatMinor,
          total_minor: pricing.totalMinor,
          status: 'pending_payment',
          payment_status: 'pending',
          // DB clock, so every instance agrees on the deadline
          expires_at: sql<Date>`now() + make_interval(secs => ${config.paymentWindowSeconds})`,
          idempotency_key: idempotencyKey ?? null,
        })
        .returning(['id'])
        .executeTakeFirstOrThrow();

      // Lock product rows in id order so two concurrent orders can't deadlock each other.
      const stockAfter = new Map<string, number>();
      for (const line of [...pricing.lines].sort((a, b) => (a.productId < b.productId ? -1 : 1))) {
        // conditional update: if two orders race for the last unit, only one matches
        const reserved = await tx
          .updateTable('products')
          .set({ in_stock: sql`in_stock - ${line.quantity}` })
          .where('id', '=', line.productId)
          .where((eb) => eb.or([eb('in_stock', '>=', line.quantity), eb('allow_selling_when_out_of_stock', '=', true)]))
          .returning(['in_stock'])
          .executeTakeFirst();
        if (!reserved) {
          const product = quote.products.get(line.productId)!;
          const current = await tx
            .selectFrom('products')
            .select('in_stock')
            .where('id', '=', line.productId)
            .executeTakeFirst();
          throw Errors.outOfStock(product.id, product.name, current?.in_stock ?? 0);
        }
        stockAfter.set(line.productId, reserved.in_stock);
      }

      // Lines keep the order the customer added them in.
      for (const line of pricing.lines) {
        const product = quote.products.get(line.productId)!;
        await tx
          .insertInto('order_lines')
          .values({
            order_id: order.id,
            product_id: line.productId,
            product_name: product.name,
            category: product.category,
            unit_price_minor: line.unitPriceMinor,
            quantity: line.quantity,
            subtotal_minor: line.subtotalMinor,
            discount_minor: line.discountMinor,
            net_minor: line.netMinor,
            vat_minor: line.vatMinor,
            total_minor: line.totalMinor,
            backordered_quantity: Math.min(line.quantity, Math.max(0, -stockAfter.get(line.productId)!)),
          })
          .execute();
      }

      if (coupon) {
        const claimed = await tx
          .updateTable('discount_coupons')
          .set({ reserved_by_order_id: order.id })
          .where('id', '=', coupon.id)
          .where((eb) =>
            eb.or([
              eb('reserved_by_order_id', 'is', null),
              eb(
                'reserved_by_order_id',
                'in',
                eb
                  .selectFrom('orders')
                  .select('orders.id')
                  .where('payment_status', 'in', ['pending', 'failed'])
                  .where('expires_at', '<=', sql<Date>`now()`),
              ),
            ]),
          )
          .where('redeemed_at', 'is', null)
          .where('expired', '=', false)
          .returning(['id'])
          .executeTakeFirst();
        if (!claimed) throw Errors.couponInUse();
      }

      await recordOrderEvent(tx, order.id, 'order.created', {
        totalMinor: pricing.totalMinor,
        currency: customer.order_currency,
        couponCode: coupon?.code ?? null,
      });
      return order.id;
    });
    return { orderId, created: true };
  } catch (error) {
    // same key sent twice at once: the unique index picks a winner, return its order
    if (idempotencyKey && isUniqueViolation(error, 'orders_idempotency_key_key')) {
      const existing = await findByIdempotencyKey(db, idempotencyKey);
      if (existing) return replay(existing, request);
    }
    throw error;
  }
}

function replay(existing: { id: string; customer_email: string }, request: OrderRequest) {
  if (existing.customer_email.toLowerCase() !== request.email.trim().toLowerCase()) {
    throw Errors.idempotencyConflict();
  }
  return { orderId: existing.id, created: false };
}
