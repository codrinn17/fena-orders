import { sql } from 'kysely';
import type { Executor } from '../../db/database.js';
import type { Order, OrderLine, PaymentStatus } from '../../db/types.js';
import { Errors } from '../../domain/errors.js';
import { bpsToPercent } from '../../domain/money.js';
import { availableActions } from '../../domain/order-state.js';
import type { PricedLine, PricingResult } from '../../domain/pricing.js';
import type { Quote } from './orders.service.js';

export function toOrderSummaryDto(o: Order, now = new Date()) {
  return {
    id: o.id,
    orderNumber: o.order_number,
    customerEmail: o.customer_email,
    customerName: o.customer_name,
    currency: o.currency,
    totalMinor: o.total_minor,
    status: o.status,
    paymentStatus: o.payment_status,
    createdAt: o.created_at,
    expiresAt: o.expires_at,
    availableActions: availableActions(o, now),
  };
}

function lineDto(l: OrderLine) {
  return {
    productId: l.product_id,
    productName: l.product_name,
    category: l.category,
    unitPriceMinor: l.unit_price_minor,
    quantity: l.quantity,
    subtotalMinor: l.subtotal_minor,
    discountMinor: l.discount_minor,
    netMinor: l.net_minor,
    vatMinor: l.vat_minor,
    totalMinor: l.total_minor,
    backorderedQuantity: l.backordered_quantity,
  };
}

export function toQuoteDto(quote: Quote) {
  const { customer, coupon, pricing } = quote;
  const line = (l: PricedLine) => ({
    productId: l.productId,
    productName: quote.products.get(l.productId)!.name,
    category: l.category,
    unitPriceMinor: l.unitPriceMinor,
    quantity: l.quantity,
    subtotalMinor: l.subtotalMinor,
    discountMinor: l.discountMinor,
    netMinor: l.netMinor,
    vatMinor: l.vatMinor,
    totalMinor: l.totalMinor,
    couponApplied: l.couponApplied,
  });
  const totals = (p: PricingResult) => ({
    subtotalMinor: p.subtotalMinor,
    discountMinor: p.discountMinor,
    vatMinor: p.vatMinor,
    totalMinor: p.totalMinor,
  });
  return {
    customer: { name: customer.name, deliveryCountry: customer.delivery_country },
    currency: customer.order_currency,
    vatRatePercent: bpsToPercent(quote.vatRateBps),
    coupon: coupon
      ? { code: coupon.code, discountPercent: bpsToPercent(coupon.discount_bps), category: coupon.category }
      : null,
    lines: pricing.lines.map(line),
    ...totals(pricing),
  };
}

export async function listOrders(
  exec: Executor,
  filters: { email?: string; paymentStatus?: PaymentStatus; before?: number; limit: number },
) {
  let q = exec
    .selectFrom('orders')
    .selectAll()
    .orderBy('order_number', 'desc')
    .limit(filters.limit + 1);
  if (filters.email) q = q.where(sql<string>`lower(customer_email)`, '=', filters.email.trim().toLowerCase());
  if (filters.paymentStatus) q = q.where('payment_status', '=', filters.paymentStatus);
  if (filters.before) q = q.where('order_number', '<', filters.before); // keyset pagination
  const rows = await q.execute();
  const page = rows.slice(0, filters.limit);
  const now = new Date();
  return {
    orders: page.map((o) => toOrderSummaryDto(o, now)),
    nextCursor: rows.length > filters.limit ? page[page.length - 1]!.order_number : null,
  };
}

export async function getOrderDetail(exec: Executor, orderId: string) {
  const order = await exec
    .selectFrom('orders')
    .selectAll()
    .select(sql<Date>`now()`.as('server_now'))
    .where('id', '=', orderId)
    .executeTakeFirst();
  if (!order) throw Errors.orderNotFound();

  const [lines, attempts, refund, events, emails, outbox] = await Promise.all([
    exec.selectFrom('order_lines').selectAll().where('order_id', '=', orderId).orderBy('id').execute(),
    exec.selectFrom('payment_attempts').selectAll().where('order_id', '=', orderId).orderBy('created_at').execute(),
    exec.selectFrom('refunds').selectAll().where('order_id', '=', orderId).executeTakeFirst(),
    exec.selectFrom('order_events').selectAll().where('order_id', '=', orderId).orderBy('id').execute(),
    exec
      .selectFrom('emails')
      .select(['id', 'subject', 'to_address', 'sent_at', 'html_body'])
      .where('order_id', '=', orderId)
      .orderBy('sent_at')
      .execute(),
    exec
      .selectFrom('outbox_messages')
      .select(['id', 'type', 'status', 'attempts', 'max_attempts', 'next_attempt_at', 'last_error'])
      .where('aggregate_id', '=', orderId)
      .orderBy('id')
      .execute(),
  ]);

  return {
    ...toOrderSummaryDto(order, order.server_now),
    // countdown uses this instead of the browser clock
    serverTime: order.server_now,
    deliveryCountry: order.delivery_country,
    vatRatePercent: bpsToPercent(order.vat_rate_bps),
    coupon: order.coupon_code
      ? {
          code: order.coupon_code,
          discountPercent: bpsToPercent(order.coupon_discount_bps!),
          category: order.coupon_category,
        }
      : null,
    subtotalMinor: order.subtotal_minor,
    discountMinor: order.discount_minor,
    vatMinor: order.vat_minor,
    paidAt: order.paid_at,
    expiredAt: order.expired_at,
    refundedAt: order.refunded_at,
    lines: lines.map(lineDto),
    paymentAttempts: attempts.map((a) => ({
      id: a.id,
      outcome: a.outcome,
      amountMinor: a.amount_minor,
      failureReason: a.failure_reason,
      createdAt: a.created_at,
    })),
    refund: refund
      ? {
          id: refund.id,
          status: refund.status,
          amountMinor: refund.amount_minor,
          providerReference: refund.provider_reference,
          requestedAt: refund.requested_at,
          completedAt: refund.completed_at,
        }
      : null,
    timeline: events.map((e) => ({ type: e.type, data: e.data, at: e.created_at })),
    emails: emails.map((e) => ({
      id: e.id,
      subject: e.subject,
      to: e.to_address,
      sentAt: e.sent_at,
      html: e.html_body,
    })),
    backgroundJobs: outbox.map((m) => ({
      id: m.id,
      type: m.type,
      status: m.status,
      attempts: m.attempts,
      maxAttempts: m.max_attempts,
      nextAttemptAt: m.next_attempt_at,
      lastError: m.last_error,
    })),
  };
}
