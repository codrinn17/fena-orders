# Production readiness

Roughly in the order I'd do them.

## Before launch

1. **Real payments.**
   - The API creates a payment intent with Stripe or Adyen.
   - A signed, idempotent webhook becomes the only thing that marks an order paid.
   - A payment that arrives after expiry is refunded automatically, or flagged for a person to check.
   - The simulate endpoints go away.
2. **Auth.**
   - Customers only see their own orders.
   - `/system/*` and the cross-customer order list need an admin role.
   - `/api/demo/*` is already disabled when `NODE_ENV=production`.
3. **Real email.**
   - SES or Postmark behind the existing interface.
   - SPF/DKIM/DMARC on the sending domain.
   - Bounce and complaint handling.
4. **Deployment.**
   - Separate images for the API and the worker, at least two of each, across zones.
   - Managed Postgres with backups, point-in-time recovery, a read replica and PgBouncer.
   - Migrations run as their own release step, written so old and new code can both run during a deploy.
5. **Security.**
   - Secrets in a secrets manager.
   - A strict CORS policy (it's open for local dev right now).
   - Rate limits on order creation and payment, per IP and per email.
   - Dependency and image scanning in CI.
6. **Monitoring.**
   - Structured logs with a request id that's also carried into outbox messages.
   - Traces.
   - Metrics: orders created, paid and expired; payment failure rate; outbox lag; dead jobs; expiry job duration.
   - Alerts on dead jobs, outbox lag, refunds stuck pending and error rate.

## After launch

- **CI/CD:** typecheck, tests against a Postgres service container, staging with a smoke test, then production with rollback.
- **Data:**
  - retention rules for emails and order events;
  - personal data kept out of logs;
  - GDPR export and erasure (anonymise orders rather than delete them, since tax records must be kept).
- **Tax:**
  - VAT rates in a table with effective dates;
  - reduced rates per category if the catalogue needs them;
  - proper invoices;
  - a look at the Northern Ireland rules with an accountant.
- **Scaling, once the metrics say so:**
  - a broker relay or `LISTEN/NOTIFY` instead of polling;
  - partitioned event and outbox tables;
  - the replica for order lists.
- **Product:**
  - customer cancellation;
  - partial refunds and restock on return;
  - push updates instead of polling;
  - an accessibility pass.
- **Testing:**
  - Playwright in CI;
  - a load test on checkout around the last-unit case.
