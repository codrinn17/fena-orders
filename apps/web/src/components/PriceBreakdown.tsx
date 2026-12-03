import type { CouponInfo, Currency, PriceLine } from '../api/types';
import { categoryLabel, money } from '../lib/format';

interface Props {
  currency: Currency;
  lines: PriceLine[];
  subtotalMinor: number;
  discountMinor: number;
  vatMinor: number;
  totalMinor: number;
  vatRatePercent: number;
  coupon: CouponInfo | null;
}

/** Shared by the checkout review and the order page: products, quantities, discounts, VAT, total. */
export function PriceBreakdown(p: Props) {
  const m = (v: number) => money(v, p.currency);
  return (
    <div className="breakdown">
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Product</th>
              <th className="num">Unit</th>
              <th className="num">Qty</th>
              <th className="num">Discount</th>
              <th className="num">VAT</th>
              <th className="num">Total</th>
            </tr>
          </thead>
          <tbody>
            {p.lines.map((l) => (
              <tr key={l.productId}>
                <td data-label="Product">
                  <strong>{l.productName}</strong>
                  <div className="muted small">
                    {categoryLabel(l.category)}
                    {!!l.backorderedQuantity && <> · {l.backorderedQuantity} on backorder</>}
                  </div>
                </td>
                <td data-label="Unit" className="num">
                  {m(l.unitPriceMinor)}
                </td>
                <td data-label="Qty" className="num">
                  {l.quantity}
                </td>
                <td data-label="Discount" className="num">
                  {l.discountMinor ? `−${m(l.discountMinor)}` : '—'}
                </td>
                <td data-label="VAT" className="num">
                  {m(l.vatMinor)}
                </td>
                <td data-label="Total" className="num">
                  <strong>{m(l.totalMinor)}</strong>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="totals">
        <dt>Subtotal (excl. VAT)</dt>
        <dd>{m(p.subtotalMinor)}</dd>
        {p.coupon && (
          <>
            <dt>
              Discount <code>{p.coupon.code}</code> ({p.coupon.discountPercent}%
              {p.coupon.category ? ` on ${p.coupon.category}` : ''})
            </dt>
            <dd>−{m(p.discountMinor)}</dd>
          </>
        )}
        <dt>VAT ({p.vatRatePercent}%)</dt>
        <dd>{m(p.vatMinor)}</dd>
        <dt className="grand">Total payable</dt>
        <dd className="grand">{m(p.totalMinor)}</dd>
      </dl>
    </div>
  );
}
