import type { Database } from '../../db/database.js';
import { getSimulationSettings } from '../simulation/simulation-settings.js';

export interface EmailMessage {
  /** Provider-side idempotency key: the same notification is never delivered twice, even under retries. */
  dedupeKey: string;
  orderId: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Port to an email provider. Production would implement this with SES/Postmark/SendGrid. */
export interface EmailProvider {
  send(message: EmailMessage): Promise<{ delivered: boolean }>;
}

export class TransientEmailError extends Error {}

/**
 * Local simulation of an email provider. "Delivered" emails are stored in the `emails` table, which acts
 * as the provider's outbox/mailbox and is visible in the UI. A configurable failure rate simulates
 * temporary outages so retries can be observed.
 */
export class SimulatedEmailProvider implements EmailProvider {
  constructor(private readonly db: Database, private readonly random: () => number = Math.random) {}

  async send(message: EmailMessage): Promise<{ delivered: boolean }> {
    const { emailFailureRate } = await getSimulationSettings(this.db);
    if (this.random() < emailFailureRate) {
      throw new TransientEmailError('421 Service temporarily unavailable (simulated)');
    }
    const inserted = await this.db
      .insertInto('emails')
      .values({
        dedupe_key: message.dedupeKey,
        order_id: message.orderId,
        to_address: message.to,
        subject: message.subject,
        text_body: message.text,
        html_body: message.html,
      })
      .onConflict((oc) => oc.column('dedupe_key').doNothing())
      .returning(['id'])
      .executeTakeFirst();
    return { delivered: inserted !== undefined };
  }
}
