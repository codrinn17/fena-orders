import type { ReactNode } from 'react';
import { ApiError } from '../api/client';
import type { PaymentStatus } from '../api/types';
import { paymentStatusLabel, paymentTone } from '../lib/format';

export function Badge({ tone = 'neutral', children }: { tone?: 'neutral' | 'warn' | 'ok' | 'bad' | 'info'; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function PaymentBadge({ status }: { status: PaymentStatus }) {
  return <Badge tone={paymentTone[status]}>{paymentStatusLabel[status]}</Badge>;
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  const message = error instanceof ApiError || error instanceof Error ? error.message : 'Something went wrong.';
  return (
    <div className="alert alert-bad" role="alert">
      {message}
    </div>
  );
}

export function Card({ title, actions, children }: { title?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      {(title || actions) && (
        <div className="card-head">
          {title && <h2>{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function Loading() {
  return <p className="muted">Loading…</p>;
}
