import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { SimulationSettings } from '../api/types';
import { Badge, Card, ErrorBox, Loading } from '../components/ui';
import { dateTime, relative } from '../lib/format';

const RATES = [0, 0.5, 1];

export function SystemPage() {
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ['simulation'], queryFn: api.simulation });
  const outbox = useQuery({ queryKey: ['outbox'], queryFn: api.outbox, refetchInterval: 2000 });
  const emails = useQuery({ queryKey: ['emails'], queryFn: api.emails, refetchInterval: 3000 });
  const update = useMutation({
    mutationFn: api.updateSimulation,
    onSuccess: (s) => qc.setQueryData(['simulation'], s),
  });
  const retry = useMutation({
    mutationFn: api.retryOutbox,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['outbox'] }),
  });

  const rateControl = (key: keyof SimulationSettings, label: string) => (
    <div className="sim-row">
      <span>{label}</span>
      <div className="segmented">
        {RATES.map((r) => (
          <button
            key={r}
            className={settings.data?.[key] === r ? 'active' : ''}
            onClick={() => update.mutate({ [key]: r })}
          >
            {r * 100}%
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>System</h1>
          <p className="muted">
            Background jobs processed by the worker, the simulated email provider, and failure simulation.
          </p>
        </div>
      </div>
      <div className="stack">
        <Card title="Simulate third-party failures">
          <p className="muted small">
            Make the simulated providers fail to see retries with exponential backoff and dead-lettering. Payments are
            never affected by email failures.
          </p>
          {settings.isPending ? (
            <Loading />
          ) : (
            <>
              {rateControl('emailFailureRate', 'Email provider failure rate')}
              {rateControl('refundFailureRate', 'Refund provider failure rate')}
            </>
          )}
          <ErrorBox error={update.error} />
        </Card>

        <Card title="Outbox (background jobs)">
          <ErrorBox error={outbox.error ?? retry.error} />
          {outbox.data?.length === 0 && <p className="muted small">Empty.</p>}
          {!!outbox.data?.length && (
            <div className="table-wrap">
              <table className="table table-cards">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Type</th>
                    <th>Status</th>
                    <th>Attempts</th>
                    <th>Next / done</th>
                    <th>Last error</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {outbox.data.map((m) => (
                    <tr key={m.id}>
                      <td data-label="#">
                        <Link to={`/orders/${m.orderId}`}>{m.id}</Link>
                      </td>
                      <td data-label="Type">{m.type}</td>
                      <td data-label="Status">
                        <Badge tone={m.status === 'done' ? 'ok' : m.status === 'dead' ? 'bad' : 'warn'}>
                          {m.status}
                        </Badge>
                      </td>
                      <td data-label="Attempts">
                        {m.attempts}/{m.maxAttempts}
                      </td>
                      <td data-label="Next / done" className="small">
                        {m.status === 'done' && m.processedAt
                          ? dateTime(m.processedAt)
                          : m.status === 'pending'
                            ? relative(m.nextAttemptAt)
                            : '—'}
                      </td>
                      <td data-label="Last error" className="small muted">
                        {m.lastError ?? '—'}
                      </td>
                      <td>
                        {m.status === 'dead' && (
                          <button className="btn btn-small" onClick={() => retry.mutate(m.id)}>
                            Retry
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card title="Simulated mailbox">
          <ErrorBox error={emails.error} />
          {emails.data?.length === 0 && <p className="muted small">No emails delivered yet.</p>}
          {emails.data?.map((e) => (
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
    </>
  );
}
