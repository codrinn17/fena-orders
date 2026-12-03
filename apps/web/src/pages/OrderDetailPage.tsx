import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/client';
import type { OrderDetail } from '../api/types';
import { PriceBreakdown } from '../components/PriceBreakdown';
import { Badge, Card, ErrorBox, Loading, PaymentBadge } from '../components/ui';
import { dateTime, money, orderStatusLabel, relative } from '../lib/format';

const TERMINAL = new Set(['expired', 'refunded']);

function useCountdown(order: OrderDetail | undefined) {
  // server/browser clock offset
  const offset = useRef(0);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (order) offset.current = new Date(order.serverTime).getTime() - Date.now();
  }, [order?.serverTime]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (!order) return null;
  return Math.max(0, Math.floor((new Date(order.expiresAt).getTime() - (now + offset.current)) / 1000));
}

const eventLabel: Record<string, string> = {
  'order.created': 'Order created',
  'payment.failed': 'Payment attempt failed',
  'payment.succeeded': 'Payment succeeded',
  'order.expired': 'Order expired (not paid in time)',
  'refund.requested': 'Refund requested',
  'refund.succeeded': 'Refund completed',
  'refund.failed': 'Refund failed, needs a manual retry',
  'email.sent': 'Email sent',
  'email.failed': 'Email not delivered, needs a manual retry',
};

const jobLabel: Record<string, string> = {
  'order.paid': 'Order confirmation email',
  'refund.requested': 'Refund with payment provider',
  'refund.succeeded': 'Refund confirmation email',
};

export function OrderDetailPage() {
  const { id = '' } = useParams();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['order', id],
    queryFn: () => api.order(id),
    // stop polling once nothing can change anymore
    refetchInterval: (q) => {
      const o = q.state.data;
      if (!o) return false;
      const busy = o.backgroundJobs.some((j) => j.status === 'pending' || j.status === 'processing');
      return busy || !TERMINAL.has(o.paymentStatus) ? 2000 : false;
    },
  });
  const order = query.data;
  const secondsLeft = useCountdown(order);
  const [confirmRefund, setConfirmRefund] = useState(false);

  const payKey = useRef<string | null>(null);
  const onDone = (o: OrderDetail) => {
    payKey.current = null;
    queryClient.setQueryData(['order', id], o);
    queryClient.invalidateQueries({ queryKey: ['orders'] });
  };
  const pay = useMutation({
    mutationFn: (outcome: 'succeeded' | 'failed') => {
      payKey.current ??= crypto.randomUUID();
      return api.pay(id, outcome, payKey.current);
    },
    onSuccess: onDone,
    onError: () => {
      payKey.current = null;
      query.refetch();
    },
  });
  const refund = useMutation({
    mutationFn: () => api.refund(id),
    onSuccess: (o) => (setConfirmRefund(false), onDone(o)),
  });

  if (query.isPending) return <Loading />;
  if (query.error || !order) return <ErrorBox error={query.error ?? new Error('Order not found')} />;

  const canPay = order.availableActions.includes('pay') && secondsLeft !== 0;
  const canRefund = order.availableActions.includes('refund');
  const busy = pay.isPending || refund.isPending;
  const m = (v: number) => money(v, order.currency);

  return (
    <>
      <p>
        <Link to="/orders">← All orders</Link>
      </p>
      <div className="page-head">
        <div>
          <h1>Order #{order.orderNumber}</h1>
          <p className="muted small">
            {order.customerName} · {order.customerEmail} · placed {dateTime(order.createdAt)}
          </p>
        </div>
        <div className="status-row">
          <span className="muted small">Order</span> <Badge>{orderStatusLabel[order.status]}</Badge>
          <span className="muted small">Payment</span> <PaymentBadge status={order.paymentStatus} />
        </div>
      </div>

      <div className="two-col">
        <div className="stack">
          <Card title="Items">
            <PriceBreakdown {...order} />
          </Card>

          <Card title="Timeline">
            <ol className="timeline">
              {order.timeline.map((e, i) => (
                <li key={i} className={e.type.endsWith('failed') ? 'bad' : ''}>
                  <span>
                    {e.type === 'email.sent' && e.data.kind === 'refund_confirmation'
                      ? 'Refund confirmation email sent'
                      : e.type === 'email.sent'
                        ? 'Order confirmation email sent'
                        : (eventLabel[e.type] ?? e.type)}
                  </span>
                  {typeof e.data.reason === 'string' && <span className="muted small">{e.data.reason}</span>}
                  {typeof e.data.error === 'string' && <span className="muted small">{e.data.error}</span>}
                  <time className="muted small">{dateTime(e.at)}</time>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <div className="stack">
          <Card title="Payment">
            {(order.paymentStatus === 'pending' || order.paymentStatus === 'failed') && secondsLeft !== null && (
              <div className={`countdown ${secondsLeft < 60 ? 'urgent' : ''}`}>
                {secondsLeft > 0 ? (
                  <>
                    Pay within{' '}
                    <strong>
                      {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}
                    </strong>
                  </>
                ) : (
                  'Payment window closed. Cancelling the order…'
                )}
              </div>
            )}
            {order.paymentStatus === 'paid' && (
              <div className="alert alert-ok">Paid {dateTime(order.paidAt!)}. A confirmation email is on its way.</div>
            )}
            {order.paymentStatus === 'expired' && (
              <div className="alert">
                This order was not paid within 10 minutes and was cancelled. Reserved stock and the coupon were
                released.
              </div>
            )}
            {order.paymentStatus === 'refund_pending' && (
              <div className="alert alert-info">Refund of {m(order.totalMinor)} is being processed.</div>
            )}
            {order.paymentStatus === 'refunded' && (
              <div className="alert alert-info">
                Refunded {m(order.totalMinor)} on {dateTime(order.refundedAt!)}.
              </div>
            )}

            {canPay && (
              <div className="actions">
                <button className="btn btn-primary" disabled={busy} onClick={() => pay.mutate('succeeded')}>
                  Simulate successful payment · {m(order.totalMinor)}
                </button>
                <button className="btn btn-danger-outline" disabled={busy} onClick={() => pay.mutate('failed')}>
                  Simulate failed payment
                </button>
              </div>
            )}
            {canRefund &&
              (confirmRefund ? (
                <div className="actions">
                  <span className="small">Refund the full {m(order.totalMinor)}?</span>
                  <button className="btn btn-danger" disabled={busy} onClick={() => refund.mutate()}>
                    Yes, refund
                  </button>
                  <button className="btn" onClick={() => setConfirmRefund(false)}>
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="actions">
                  <button className="btn" onClick={() => setConfirmRefund(true)}>
                    Request full refund
                  </button>
                </div>
              ))}
            <ErrorBox error={pay.error ?? refund.error} />

            {order.paymentAttempts.length > 0 && (
              <ul className="plain small">
                {order.paymentAttempts.map((a) => (
                  <li key={a.id}>
                    <Badge tone={a.outcome === 'succeeded' ? 'ok' : 'bad'}>{a.outcome}</Badge> {m(a.amountMinor)} ·{' '}
                    {dateTime(a.createdAt)}
                    {a.failureReason && <span className="muted"> · {a.failureReason}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Background processing">
            {order.backgroundJobs.length === 0 ? (
              <p className="muted small">Nothing queued yet. Confirmation emails are queued when the order is paid.</p>
            ) : (
              <ul className="plain small">
                {order.backgroundJobs.map((j) => (
                  <li key={j.id}>
                    <strong>{jobLabel[j.type] ?? j.type}</strong>{' '}
                    <Badge tone={j.status === 'done' ? 'ok' : j.status === 'dead' ? 'bad' : 'warn'}>{j.status}</Badge>{' '}
                    <span className="muted">
                      attempt {j.attempts}/{j.maxAttempts}
                      {j.status === 'pending' && j.attempts > 0 && <> · retry {relative(j.nextAttemptAt)}</>}
                    </span>
                    {j.lastError && j.status !== 'done' && <div className="muted">Last error: {j.lastError}</div>}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title={`Emails (${order.emails.length})`}>
            {order.emails.length === 0 && <p className="muted small">No emails delivered yet.</p>}
            {order.emails.map((e) => (
              <details key={e.id} className="email">
                <summary>
                  {e.subject}{' '}
                  <span className="muted small">
                    → {e.to} · {dateTime(e.sentAt)}
                  </span>
                </summary>
                <iframe title={e.subject} sandbox="" srcDoc={e.html} />
              </details>
            ))}
          </Card>
        </div>
      </div>
    </>
  );
}
