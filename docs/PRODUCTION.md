# Production readiness

What would need to change, in rough priority order. None of this was done as part of the assessment.

## Must-have before launch

1. **Real payments.** Integrate a PSP such as Stripe or Adyen.
   - The API creates a payment intent.
   - The PSP confirms it through **signature-verified webhooks**, which are idempotent by event id. Webhooks become the only way an order becomes `paid`.
   - Handle a payment confirmed after expiry: auto-refund it, or flag it for review.
   - Store PSP references.
   - The "simulate" endpoints are removed.
2. **Authentication & authorisation.**
   - Customer accounts or magic links, so customers see only their own orders.
   - An admin role for `/system/*` and the cross-customer order list.
   - Remove `/api/demo/*`, which is already disabled when `NODE_ENV=production`.
3. **Real email provider** (SES / Postmark) behind the existing `EmailProvider` interface:
   - verified sending domain (SPF/DKIM/DMARC)
   - bounce/complaint webhooks
   - templates owned by product/marketing
4. **Infrastructure**
   - Two container images (API, worker) with health checks: `/health/ready` checks the DB.
   - Deploy on ECS/Kubernetes/Cloud Run. API ≥ 2 instances across zones. Worker ≥ 2 instances (safe by design).
   - Managed PostgreSQL with automated backups, PITR, a read replica, and PgBouncer for connection pooling.
   - Migrations run as a separate release step, before the new code rolls out, and are written to be backward-compatible (expand/contract).
5. **Security**
   - Secrets in a secrets manager, not env files.
   - TLS everywhere. Strict CORS (the API currently allows any origin for local dev).
   - Security headers.
   - Rate limiting on order creation and payment endpoints (per IP and per email).
   - Bot protection on checkout.
   - Dependency and container scanning in CI.
6. **Observability**
   - Structured logs with request/correlation ids, propagated into outbox payloads.
   - OpenTelemetry traces.
   - Metrics: orders created/paid/expired, payment failure rate, outbox lag, oldest pending message age, dead-letter count, expiry job duration.
   - **Alerts** on: dead-lettered messages, outbox lag above N minutes, refund stuck in `refund_pending`, error rate.

## Should-have

- **CI/CD:** typecheck, tests against Postgres (service container), build images, deploy to staging, smoke test, then production with automatic rollback.
- **Data retention / GDPR:**
  - retention for `emails` and `order_events`;
  - personal data minimised in logs;
  - customer data export/erasure (orders must be kept for tax records, so anonymise rather than delete).
- **Tax:**
  - store VAT rates with effective dates (e.g. a `tax_rates` table) instead of constants;
  - reduced/zero rates per product category if the catalogue grows;
  - invoices with sequential numbering;
  - Northern Ireland / post-Brexit rules reviewed with an accountant.
- **Scale levers, when the metrics justify them:**
  - outbox relay to SQS/Kafka, or `LISTEN/NOTIFY` instead of polling;
  - time-partitioned `order_events` / `outbox_messages`;
  - read replica for order lists;
  - Redis for idempotency keys or rate limits.
- **Product:**
  - stock reservation TTL decoupled from the payment window;
  - customer-initiated cancellation;
  - partial refunds;
  - restock on return;
  - email/SSE push instead of polling;
  - accessibility audit.
- **Testing:**
  - Playwright E2E in CI;
  - load tests on checkout, especially last-unit contention;
  - chaos tests (kill a worker mid-batch, which is covered by a unit test today).
