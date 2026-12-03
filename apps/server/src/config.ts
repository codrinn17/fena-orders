function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) throw new Error(`Invalid integer env var ${name}=${raw}`);
  return value;
}

export const config = {
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://fena:fena@localhost:5432/fena',
  apiPort: int('API_PORT', 3000),
  /** Unpaid orders expire this many seconds after creation (requirement: 10 minutes). */
  paymentWindowSeconds: int('PAYMENT_WINDOW_SECONDS', 600),
  expiryPollIntervalMs: int('EXPIRY_POLL_INTERVAL_MS', 5000),
  outboxPollIntervalMs: int('OUTBOX_POLL_INTERVAL_MS', 1000),
  outboxMaxAttempts: int('OUTBOX_MAX_ATTEMPTS', 6),
  /** A claimed outbox message is re-claimable after this long (crashed worker recovery). */
  outboxLeaseSeconds: int('OUTBOX_LEASE_SECONDS', 30),
  logLevel: process.env.LOG_LEVEL ?? 'info',
  isProduction: process.env.NODE_ENV === 'production',
};
