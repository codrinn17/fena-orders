import { sql } from 'kysely';
import type { Database } from '../../db/database.js';
import type { OutboxMessage } from '../../db/types.js';
import { config } from '../../config.js';
import { recordOrderEvent } from '../orders/order-events.js';

export type OutboxHandler = (message: OutboxMessage) => Promise<void>;
export type OutboxHandlers = Record<string, OutboxHandler>;

/** Exponential backoff with jitter: ~2s, 4s, 8s, 16s … capped at 5 minutes. */
export function retryDelaySeconds(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(2 ** attempt, 300);
  const jitter = 0.8 + random() * 0.4; // ±20% so many failed messages don't retry in lockstep
  return Math.max(1, Math.round(base * jitter));
}

/**
 * Claims a batch of due messages with a lease. `FOR UPDATE SKIP LOCKED` lets any number of worker
 * instances poll the same table without processing a message twice concurrently. If a worker dies
 * mid-processing, its lease expires and another worker re-claims the message (at-least-once delivery;
 * handlers are idempotent).
 */
async function claimBatch(db: Database, batchSize: number): Promise<OutboxMessage[]> {
  const result = await sql<OutboxMessage>`
    UPDATE outbox_messages
       SET status = 'processing',
           attempts = attempts + 1,
           locked_until = now() + make_interval(secs => ${config.outboxLeaseSeconds})
     WHERE id IN (
       SELECT id FROM outbox_messages
        WHERE (status = 'pending' AND next_attempt_at <= now())
           OR (status = 'processing' AND locked_until < now())
        ORDER BY id
        LIMIT ${batchSize}
        FOR UPDATE SKIP LOCKED
     )
     RETURNING *`.execute(db);
  return result.rows;
}

export interface DispatchResult {
  processed: number;
  failed: number;
  dead: number;
}

export async function dispatchOutbox(db: Database, handlers: OutboxHandlers, batchSize = 20): Promise<DispatchResult> {
  const messages = await claimBatch(db, batchSize);
  const result: DispatchResult = { processed: 0, failed: 0, dead: 0 };

  for (const message of messages) {
    // Guard on `attempts` so a slow worker whose lease expired can't overwrite a newer claim.
    const owned = (qb: any) => qb.where('id', '=', message.id).where('attempts', '=', message.attempts);
    try {
      const handler = handlers[message.type];
      if (!handler) throw new Error(`No handler registered for outbox message type "${message.type}"`);
      await handler(message);
      await owned(
        db.updateTable('outbox_messages').set({ status: 'done', processed_at: sql`now()`, locked_until: null, last_error: null }),
      ).execute();
      result.processed++;
    } catch (error) {
      const errorText = error instanceof Error ? error.message : String(error);
      if (message.attempts >= message.max_attempts) {
        // Dead letter: kept for inspection and manual retry, never silently dropped.
        await owned(
          db.updateTable('outbox_messages').set({ status: 'dead', locked_until: null, last_error: errorText }),
        ).execute();
        await recordOrderEvent(db, message.aggregate_id, message.type === 'refund.requested' ? 'refund.failed' : 'email.failed', {
          messageType: message.type,
          attempts: message.attempts,
          error: errorText,
        }).catch(() => undefined);
        result.dead++;
      } else {
        const delay = retryDelaySeconds(message.attempts);
        await owned(
          db.updateTable('outbox_messages').set({
            status: 'pending',
            locked_until: null,
            last_error: errorText,
            next_attempt_at: sql`now() + make_interval(secs => ${delay})`,
          }),
        ).execute();
        result.failed++;
      }
    }
  }
  return result;
}

/** Manual recovery for a dead-lettered message (ops action). */
export async function requeueDeadMessage(db: Database, id: number): Promise<boolean> {
  const updated = await db
    .updateTable('outbox_messages')
    .set({ status: 'pending', attempts: 0, next_attempt_at: sql`now()`, last_error: null })
    .where('id', '=', id)
    .where('status', '=', 'dead')
    .executeTakeFirst();
  return Number(updated.numUpdatedRows) > 0;
}
