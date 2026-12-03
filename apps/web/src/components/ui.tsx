import type { ReactNode } from 'react';
import { ApiError } from '../api/client';
import type { PaymentStatus } from '../api/types';
import { paymentStatusLabel, paymentTone } from '../lib/format';

type Tone = 'neutral' | 'warn' | 'ok' | 'bad' | 'info';

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`status status-${tone}`}>{children}</span>;
}

export function PaymentBadge({ status }: { status: PaymentStatus }) {
  return <Badge tone={paymentTone[status]}>{paymentStatusLabel[status]}</Badge>;
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  const message = error instanceof ApiError || error instanceof Error ? error.message : 'Something went wrong.';
  return (
    <p className="notice notice-bad" role="alert">
      {message}
    </p>
  );
}

export function Card({ title, actions, children }: { title?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="panel">
      {(title || actions) && (
        <header className="panel-head">
          {title && <h2>{title}</h2>}
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

export function Loading() {
  return <p className="muted">Loading…</p>;
}
