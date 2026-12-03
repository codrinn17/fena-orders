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

/** Same product added twice → one line with the summed quantity. */
function mergeItems(items: OrderRequest['items']): { productId: string; quantity: number }[] {
  const merged = new Map<string, number>();
  for (const item of items) merged.set(item.productId, (merged.get(item.productId) ?? 0) + item.quantity);
  // Sorted by id: stock rows are always locked in the same order → no deadlocks between concurrent orders.
  return [...merged.entries()].map(([productId, quantity]) => ({ productId, quantity })).sort((a, b) =>
    a.productId < b.productId ? -1 : 1,
  );
}

export async function findCustomerByEmail(exec: Executor, email: string): Promise<Customer | undefined> {
  return exec
    .selectFrom('customers')
    .selectAll()
    .where(sql<string>`lower(email)`, '=', email.trim().toLowerCase())
    .executeTakeFirst();
}

/**
 * Validates an order request and prices it. Used both for the "review your order" preview and,
 * inside the creation transaction, for the real order — so the customer sees exactly what they will pay.
 */
export async function buildQuote(exec: Executor, request: OrderRequest): Promise<Quote> {
  const customer = await findCustomerByEmail(exec, request.email);
  if (!customer) throw Errors.customerNotFound();

  const items = mergeItems(request.items);
  const productRows = await exec
    .selectFrom('products')
    .selectAll()
    .where('id', 'in', items.map((i) => i.productId))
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
    if (coupon.reserved_by_order_id) throw Errors.couponInUse();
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

function isUniqueViolation(error: unknown, constraint?: string): boolean {
  const e = error as { code?: string; constraint?: string };
  return e?.code === '23505' && (constraint === undefined || e.constraint === constraint);
}

async function findByIdempotencyKey(db: Database, key: string) {
  return db.selectFrom('orders').select(['id', 'customer_email']).where('idempotency_key', '=', key).executeTakeFirst();
}

/**
 * Creates an order and reserves stock + coupon atomically.
 *
 * Concurrency: stock is reserved with a conditional UPDATE (`in_stock >= qty`) — Postgres row locks
 * make two customers racing for the last unit safe: exactly one wins, the other gets OUT_OF_STOCK.
 * Idempotency: retrying with the same Idempotency-Key returns the original order instead of a duplicate.
 */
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
          // Database clock, not the API instance clock: all instances agree on "now".
          expires_at: sql<Date>`now() + make_interval(secs => ${config.paymentWindowSeconds})`,
          idempotency_key: idempotencyKey ?? null,
        })
        .returning(['id'])
        .executeTakeFirstOrThrow();

      for (const line of pricing.lines) {
        const product = quote.products.get(line.productId)!;
        // Atomic reservation. Rows are updated in productId order (see mergeItems) to avoid deadlocks.
        const reserved = await tx
          .updateTable('products')
          .set({ in_stock: sql`in_stock - ${line.quantity}` })
          .where('id', '=', line.productId)
          .where((eb) =>
            eb.or([eb('in_stock', '>=', line.quantity), eb('allow_selling_when_out_of_stock', '=', true)]),
          )
          .returning(['in_stock'])
          .executeTakeFirst();
        if (!reserved) {
          const current = await tx.selectFrom('products').select('in_stock').where('id', '=', line.productId).executeTakeFirst();
          throw Errors.outOfStock(product.id, product.name, current?.in_stock ?? 0);
        }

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
            // Units sold beyond physical stock (only possible when allowSellingWhenOutOfStock).
            backordered_quantity: Math.min(line.quantity, Math.max(0, -reserved.in_stock)),
          })
          .execute();
      }

      if (coupon) {
        // Conditional claim: if another order grabbed the coupon a millisecond ago, this matches 0 rows.
        const claimed = await tx
          .updateTable('discount_coupons')
          .set({ reserved_by_order_id: order.id })
          .where('id', '=', coupon.id)
          .where('reserved_by_order_id', 'is', null)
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
    // Two identical requests raced past the idempotency check: return the winner's order.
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

