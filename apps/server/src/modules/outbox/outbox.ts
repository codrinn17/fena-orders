import type { Executor } from '../../db/database.js';
import { config } from '../../config.js';

export type OutboxMessageType = 'order.paid' | 'refund.requested' | 'refund.succeeded';

// Call with the same transaction as the state change, otherwise the outbox guarantees nothing.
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
