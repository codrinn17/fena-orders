import type { Database } from '../db/database.js';
import { expireDueOrders } from '../modules/expiry/expire-orders.js';
import { dispatchOutbox, type OutboxHandlers } from '../modules/outbox/dispatcher.js';

export interface Logger {
  info(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

// Never overlaps with itself; errors are logged and the loop keeps going.
export function startLoop(name: string, intervalMs: number, task: () => Promise<void>, log: Logger) {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> = Promise.resolve();

  const tick = async () => {
    if (stopped) return;
    running = task().catch((err) => log.error({ err, loop: name }, 'loop iteration failed'));
    await running;
    if (!stopped) timer = setTimeout(tick, intervalMs);
  };
  timer = setTimeout(tick, 0);

  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}

export function startWorker(deps: {
  db: Database;
  handlers: OutboxHandlers;
  log: Logger;
  expiryIntervalMs: number;
  outboxIntervalMs: number;
}) {
  const { db, handlers, log } = deps;
  const loops = [
    startLoop(
      'order-expiry',
      deps.expiryIntervalMs,
      async () => {
        const expired = await expireDueOrders(db);
        if (expired.length) log.info({ count: expired.length, orderIds: expired }, 'expired unpaid orders');
      },
      log,
    ),
    startLoop(
      'outbox',
      deps.outboxIntervalMs,
      async () => {
        const r = await dispatchOutbox(db, handlers);
        if (r.processed || r.failed || r.dead) log.info(r, 'outbox batch processed');
      },
      log,
    ),
  ];
  return { stop: () => Promise.all(loops.map((l) => l.stop())) };
}
