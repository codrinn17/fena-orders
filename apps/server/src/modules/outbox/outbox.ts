import type { Executor } from '../../db/database.js';
import { config } from '../../config.js';

export type OutboxMessageType = 'order.paid' | 'refund.requested' | 'refund.succeeded';

/**
 * Transactional outbox. Must be called with the SAME transaction that changes the business state,
 * so "order paid" and "send confirmation email" are committed atomically: either both or neither.
 * The worker picks messages up asynchronously, so payment completion never waits for email delivery.
 */
export async function enqueueOutboxMessage(
  tx: Executor,
  message: { type: OutboxMessageType; aggregateId: string; payload?: Record<string, unknown> },
): Promise<void> {
  await tx
    .insertInto('outbox_messages')
    .values({
      type: message.type,
      aggregate_id: message.aggregateId,
      payload: JSON.stringify(message.payload ?? {}),
      status: 'pending',
      max_attempts: config.outboxMaxAttempts,
    })
    .execute();
}
