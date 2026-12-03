import { useInfiniteQuery } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { PaymentStatus } from '../api/types';
import { Card, ErrorBox, Loading, PaymentBadge } from '../components/ui';
import { dateTime, money, orderStatusLabel, paymentStatusLabel } from '../lib/format';

const statuses = Object.keys(paymentStatusLabel) as PaymentStatus[];

export function OrdersPage() {
  const [email, setEmail] = useState('');
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus | ''>('');
  const deferredEmail = useDeferredValue(email.trim());
  const filters = { email: deferredEmail, paymentStatus };

  const orders = useInfiniteQuery({
    queryKey: ['orders', filters],
    queryFn: ({ pageParam }) => api.orders({ ...filters, before: pageParam }),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: 5_000, // statuses change in the background (expiry, refunds)
  });
  const rows = orders.data?.pages.flatMap((p) => p.orders) ?? [];

  return (
    <>
      <div className="page-head">
        <h1>Orders</h1>
      </div>
      <Card>
        <div className="filters">
          <input
            type="search"
            placeholder="Filter by customer email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <select value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value as PaymentStatus | '')}>
            <option value="">All payment statuses</option>
            {statuses.map((s) => (
              <option key={s} value={s}>
                {paymentStatusLabel[s]}
              </option>
            ))}
          </select>
        </div>
        {orders.isPending && <Loading />}
        <ErrorBox error={orders.error} />
        {orders.isSuccess && rows.length === 0 && <p className="muted">No orders yet.</p>}
        {rows.length > 0 && (
          <div className="table-wrap">
            <table className="table table-cards">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Customer</th>
                  <th>Created</th>
                  <th>Order status</th>
                  <th>Payment</th>
                  <th className="num">Total</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((o) => (
                  <tr key={o.id}>
                    <td data-label="Order">
                      <Link to={`/orders/${o.id}`}>
                        <strong>#{o.orderNumber}</strong>
                      </Link>
                    </td>
                    <td data-label="Customer">{o.customerEmail}</td>
                    <td data-label="Created">{dateTime(o.createdAt)}</td>
                    <td data-label="Order status">{orderStatusLabel[o.status]}</td>
                    <td data-label="Payment">
                      <PaymentBadge status={o.paymentStatus} />
                    </td>
                    <td data-label="Total" className="num">
                      {money(o.totalMinor, o.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {orders.hasNextPage && (
          <button className="btn" onClick={() => orders.fetchNextPage()} disabled={orders.isFetchingNextPage}>
            {orders.isFetchingNextPage ? 'Loading…' : 'Load more'}
          </button>
        )}
      </Card>
    </>
  );
}
