import type { Database } from '../../db/database.js';
import { getSimulationSettings } from '../simulation/simulation-settings.js';

export interface EmailMessage {
  dedupeKey: string;
  orderId: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface EmailProvider {
  send(message: EmailMessage): Promise<{ delivered: boolean }>;
}

export class TransientEmailError extends Error {}

// Fake provider: "sent" emails land in the `emails` table. Failure rate is set from the System page.
export class SimulatedEmailProvider implements EmailProvider {
  constructor(
    private readonly db: Database,
    private readonly random: () => number = Math.random,
  ) {}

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
