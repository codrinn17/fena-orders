import type { Order, OrderLine } from '../../db/types.js';
import { bpsToPercent, formatMoney } from '../../domain/money.js';

const escapeHtml = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

export function orderConfirmationEmail(order: Order, lines: OrderLine[]) {
  const money = (v: number) => formatMoney(v, order.currency);
  const ref = `#${order.order_number}`;
  const vat = `VAT (${bpsToPercent(order.vat_rate_bps)}%)`;
  const discountLabel = order.coupon_code ? `Discount (${order.coupon_code})` : 'Discount';

  const textLines = lines.map((l) => `- ${l.product_name} × ${l.quantity}: ${money(l.net_minor)} (excl. VAT)`);
  const text = [
    `Hi ${order.customer_name},`,
    '',
    `Thank you for your order ${ref}. Your payment was successful.`,
    '',
    ...textLines,
    '',
    `Subtotal: ${money(order.subtotal_minor)}`,
    ...(order.discount_minor > 0 ? [`${discountLabel}: -${money(order.discount_minor)}`] : []),
    `${vat}: ${money(order.vat_minor)}`,
    `Total paid: ${money(order.total_minor)}`,
    '',
    `Delivery country: ${order.delivery_country}`,
  ].join('\n');

  const rows = lines
    .map(
      (l) =>
        `<tr><td>${escapeHtml(l.product_name)}</td><td align="right">${l.quantity}</td><td align="right">${money(l.unit_price_minor)}</td><td align="right">${money(l.net_minor)}</td></tr>`,
    )
    .join('');
  const html = `<h2>Thank you for your order ${ref}</h2>
<p>Hi ${escapeHtml(order.customer_name)}, your payment was successful.</p>
<table cellpadding="6" style="border-collapse:collapse">
<thead><tr><th align="left">Product</th><th>Qty</th><th>Unit (excl. VAT)</th><th>Line (excl. VAT)</th></tr></thead>
<tbody>${rows}</tbody></table>
<p>Subtotal: ${money(order.subtotal_minor)}<br/>
${order.discount_minor > 0 ? `${escapeHtml(discountLabel)}: -${money(order.discount_minor)}<br/>` : ''}
${vat}: ${money(order.vat_minor)}<br/>
<strong>Total paid: ${money(order.total_minor)}</strong></p>`;

  return { subject: `Order ${ref} confirmed`, text, html };
}

export function refundConfirmationEmail(order: Order) {
  const ref = `#${order.order_number}`;
  const amount = formatMoney(order.total_minor, order.currency);
  return {
    subject: `Refund for order ${ref} processed`,
    text: `Hi ${order.customer_name},\n\nWe have refunded ${amount} for order ${ref} to your original payment method.`,
    html: `<p>Hi ${escapeHtml(order.customer_name)},</p><p>We have refunded <strong>${amount}</strong> for order ${ref} to your original payment method.</p>`,
  };
}
