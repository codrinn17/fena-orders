import { config } from './config.js';
import { createDatabase } from './db/database.js';
import { SimulatedEmailProvider } from './modules/notifications/email-provider.js';
import { createOutboxHandlers } from './modules/outbox/handlers.js';
import { SimulatedPaymentGateway } from './modules/payments/payment-gateway.js';
import { startWorker } from './worker/runner.js';

/**
 * Worker process: everything that must happen independently of incoming API requests —
 * order expiry and outbox processing (emails, refunds). Scale it separately from the API;
 * several instances can run at once (see SKIP LOCKED in the jobs).
 */
const log = {
  info: (obj: object, msg?: string) => console.log(JSON.stringify({ level: 'info', time: new Date().toISOString(), ...obj, msg })),
  error: (obj: object, msg?: string) => {
    const { err, ...rest } = obj as { err?: unknown };
    console.error(JSON.stringify({ level: 'error', time: new Date().toISOString(), ...rest, err: err instanceof Error ? err.message : err, msg }));
  },
};

const db = createDatabase(config.databaseUrl, 5);
const worker = startWorker({
  db,
  handlers: createOutboxHandlers({ db, email: new SimulatedEmailProvider(db), gateway: new SimulatedPaymentGateway(db) }),
  log,
  expiryIntervalMs: config.expiryPollIntervalMs,
  outboxIntervalMs: config.outboxPollIntervalMs,
});
log.info({ expiryIntervalMs: config.expiryPollIntervalMs, outboxIntervalMs: config.outboxPollIntervalMs }, 'worker started');

const shutdown = async (signal: string) => {
  log.info({ signal }, 'shutting down worker (finishing current batch)');
  await worker.stop();
  await db.destroy();
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));
