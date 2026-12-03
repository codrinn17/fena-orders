import { sql } from 'kysely';
import { afterAll, beforeEach } from 'vitest';
import { config } from '../src/config.js';
import { createDatabase, type Database } from '../src/db/database.js';
import { loadSeedFile, seed } from '../src/db/seed.js';
import { buildApp } from '../src/http/app.js';
import type { EmailMessage, EmailProvider } from '../src/modules/notifications/email-provider.js';
import { createOutboxHandlers } from '../src/modules/outbox/handlers.js';
import type { PaymentGateway } from '../src/modules/payments/payment-gateway.js';

export function setupTestContext() {
  const db: Database = createDatabase(config.databaseUrl, 20);
  const ctx = { db, app: undefined as unknown as Awaited<ReturnType<typeof buildApp>> };

  beforeEach(async () => {
    await seed(db, await loadSeedFile());
    ctx.app ??= await buildApp({ db }, { logger: false });
  });
  afterAll(async () => {
    await ctx.app?.close();
    await db.destroy();
  });
  return ctx;
}

/** Controllable email provider: fails the next N sends, records what was delivered. */
export class FakeEmailProvider implements EmailProvider {
  failuresLeft = 0;
  sent: EmailMessage[] = [];
  constructor(private readonly db: Database) {}
  async send(message: EmailMessage) {
    if (this.failuresLeft > 0) {
      this.failuresLeft--;
      throw new Error('SMTP 421 temporary failure');
    }
    const row = await this.db
      .insertInto('emails')
      .values({ dedupe_key: message.dedupeKey, order_id: message.orderId, to_address: message.to, subject: message.subject, text_body: message.text, html_body: message.html })
      .onConflict((oc) => oc.column('dedupe_key').doNothing())
      .returning('id')
      .executeTakeFirst();
    if (row) this.sent.push(message);
    return { delivered: !!row };
  }
}

export class FakeGateway implements PaymentGateway {
  failuresLeft = 0;
  calls: string[] = [];
  async refund(input: { idempotencyKey: string }) {
    this.calls.push(input.idempotencyKey);
    if (this.failuresLeft > 0) {
      this.failuresLeft--;
      throw new Error('provider timeout');
    }
    return { providerReference: `re_test_${input.idempotencyKey.slice(0, 8)}` };
  }
}

export function handlersWith(db: Database, email: EmailProvider, gateway: PaymentGateway = new FakeGateway()) {
  return createOutboxHandlers({ db, email, gateway });
}

/** Moves an order's deadline into the past, as if 10 minutes had elapsed. */
export async function fastForwardPastExpiry(db: Database, orderId: string) {
  await db.updateTable('orders').set({ expires_at: sql`now() - interval '1 second'` }).where('id', '=', orderId).execute();
}

/** Makes retry-scheduled outbox messages due now (skips the backoff wait). */
export async function makeOutboxDue(db: Database) {
  await db.updateTable('outbox_messages').set({ next_attempt_at: sql`now()` }).where('status', '=', 'pending').execute();
}

export const ALICE = 'alice@example.co.uk'; // GB, GBP
export const BRIAN = 'brian@example.ie'; // IE, EUR

let keyCounter = 0;
export const newKey = () => `test-key-${Date.now()}-${keyCounter++}`;
