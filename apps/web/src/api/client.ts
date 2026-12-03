import type {
  DemoCustomer,
  MailboxEmail,
  OrderDetail,
  OrderRequest,
  OrderSummary,
  OutboxMessage,
  PaymentStatus,
  Product,
  Quote,
  SimulationSettings,
} from './types';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit & { idempotencyKey?: string } = {}): Promise<T> {
  const headers: Record<string, string> = { ...(init.body ? { 'content-type': 'application/json' } : {}) };
  if (init.idempotencyKey) headers['idempotency-key'] = init.idempotencyKey;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...init, headers });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Check that the API is running.');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = body?.error ?? {};
    const issue = err.details?.issues?.[0];
    throw new ApiError(
      res.status,
      err.code ?? 'UNKNOWN',
      issue ? `${issue.path}: ${issue.message}` : (err.message ?? res.statusText),
      err.details,
    );
  }
  return body as T;
}

const json = (data: unknown) => JSON.stringify(data);

export const api = {
  products: () => request<{ products: Product[] }>('/products').then((r) => r.products),
  quote: (body: OrderRequest) =>
    request<{ quote: Quote }>('/orders/quote', { method: 'POST', body: json(body) }).then((r) => r.quote),
  createOrder: (body: OrderRequest, idempotencyKey: string) =>
    request<{ order: OrderDetail }>('/orders', { method: 'POST', body: json(body), idempotencyKey }).then(
      (r) => r.order,
    ),
  orders: (params: { email?: string; paymentStatus?: PaymentStatus | ''; before?: number }) => {
    const qs = new URLSearchParams();
    if (params.email) qs.set('email', params.email);
    if (params.paymentStatus) qs.set('paymentStatus', params.paymentStatus);
    if (params.before) qs.set('before', String(params.before));
    return request<{ orders: OrderSummary[]; nextCursor: number | null }>(`/orders?${qs}`);
  },
  order: (id: string) => request<{ order: OrderDetail }>(`/orders/${id}`).then((r) => r.order),
  pay: (id: string, outcome: 'succeeded' | 'failed', idempotencyKey: string) =>
    request<{ order: OrderDetail }>(`/orders/${id}/payments`, {
      method: 'POST',
      body: json({ outcome }),
      idempotencyKey,
    }).then((r) => r.order),
  refund: (id: string) =>
    request<{ order: OrderDetail }>(`/orders/${id}/refund`, { method: 'POST' }).then((r) => r.order),
  outbox: () => request<{ messages: OutboxMessage[] }>('/system/outbox').then((r) => r.messages),
  retryOutbox: (id: number) => request<{ requeued: boolean }>(`/system/outbox/${id}/retry`, { method: 'POST' }),
  emails: () => request<{ emails: MailboxEmail[] }>('/system/emails').then((r) => r.emails),
  simulation: () => request<{ settings: SimulationSettings }>('/system/simulation').then((r) => r.settings),
  updateSimulation: (patch: Partial<SimulationSettings>) =>
    request<{ settings: SimulationSettings }>('/system/simulation', { method: 'PUT', body: json(patch) }).then(
      (r) => r.settings,
    ),
  demoCustomers: () => request<{ customers: DemoCustomer[] }>('/demo/customers').then((r) => r.customers),
};
