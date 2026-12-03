# Fena – Orders module

The Orders module for an e-commerce shop selling to the UK and Ireland. Customers can:

- browse products and build a cart
- see the full price before ordering: products, discounts and VAT
- place an order with their email and an optional coupon
- simulate successful or failed payments
- request a full refund
- follow the status of every order

Orders that stay unpaid for 10 minutes expire on the server, whether or not the customer is still on the page. Confirmation emails go through a retrying background queue, so emails can't be lost and can't slow down or block a payment.

**Stack:** Node.js + TypeScript (Fastify, Kysely), React (Vite, TanStack Query) and PostgreSQL. There are 2 backend processes: an **API** and a **worker**.

| Document | What's inside |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Production architecture diagram, data flows, and which parts are implemented, simulated or still needed |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Technical decisions, business assumptions, known limitations |
| [docs/PRODUCTION.md](docs/PRODUCTION.md) | What it would take to run this in production |
| [docs/AI_USAGE.md](docs/AI_USAGE.md) | How AI was used, with examples |

---

## 1. Run it locally

**Prerequisites:** Node.js ≥ 22.12, pnpm (`corepack enable`), and Docker (only used for PostgreSQL).

```bash
corepack enable          # provides pnpm
pnpm install
pnpm db:up               # PostgreSQL 16 in Docker (creates databases `fena` and `fena_test`)
pnpm db:setup            # run migrations + load seed data
pnpm dev                 # API :3000 + worker + web :5173
```

Open **http://localhost:5173**.

- **No Docker?** Any PostgreSQL ≥ 14 works. Create the `fena` and `fena_test` databases, then set `DATABASE_URL` / `TEST_DATABASE_URL` (see `.env.example`). You can put them in `apps/server/.env`.
- **Reset the demo data:** `pnpm db:seed` wipes all orders and reloads the seed.
- **Seed data:** the brief said initial customers/products would be provided, but they weren't attached to the PDF. `apps/server/src/db/seed-data.json` uses **exactly the brief's data structures** with a dataset that covers the edge cases. Replace the file with real data and run `pnpm db:seed`; the file is validated against the brief's schema.

### Run the tests

```bash
pnpm test                # 47 tests: unit + integration against a real PostgreSQL (fena_test)
```

### 3-minute demo

1. **Shop:** add a few products. *Walnut Bookshelf* is sold out. *Velvet Sofa* can be ordered while out of stock. *27" Monitor* has no EUR price.
2. **Checkout:** open *Demo accounts* and click a coupon chip, e.g. `alice@example.co.uk` + `FURNITURE20`. Then **Review order**: the 20% discount applies to furniture only, and VAT is 20% for the UK and 23% for Ireland. Then **Place order**.
3. **Order page:** a 10-minute countdown starts. Try **Simulate failed payment**, then **Simulate successful payment**. Within about 1 s the worker sends the confirmation email; you'll see it in *Emails* and in the timeline.
4. **Request full refund:** the request is accepted immediately, the worker processes it, and a refund email follows.
5. **System page:** set the *email failure rate* to 100%, then pay another order. The payment succeeds, and the email retries with backoff (*attempt 1/6, retry in 4s…*). Set the rate back to 0% and it gets delivered. Dead-lettered jobs can be retried from this page.
6. **Expiry:** leave an order unpaid. After 10 minutes the worker cancels it and releases the stock and the coupon. To see it faster, start with `PAYMENT_WINDOW_SECONDS=60 pnpm dev`.

---

## 2. How it's organised

```
apps/
  server/                      Node.js + TypeScript
    src/api.ts                 API process entry (stateless HTTP)
    src/worker.ts              Worker process entry (expiry job + outbox processor)
    src/domain/                Pure business rules: money, pricing, order state (no I/O)
    src/modules/
      orders/                  quote + create (stock & coupon reservation), queries
      payments/                simulated payment attempts, payment-gateway port
      expiry/                  10-minute expiry job
      outbox/                  transactional outbox + dispatcher (retries, backoff, dead letter)
      refunds/                 refund request (API) + processing (worker)
      notifications/           email templates + email-provider port (simulated)
    src/db/                    schema migration, types, seed
    test/                      unit + integration tests
  web/                         React app (Vite)
docs/
```

## 3. API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/products` | Catalogue with prices in GBP/EUR (excl. VAT) and availability |
| POST | `/api/orders/quote` | Price an order without creating it (the "review your order" step) |
| POST | `/api/orders` | Create an order. Optional `Idempotency-Key` header |
| GET | `/api/orders?email=&paymentStatus=&before=` | List orders (keyset pagination) |
| GET | `/api/orders/:id` | Order details: lines, totals, statuses, available actions, timeline, emails, background jobs |
| POST | `/api/orders/:id/payments` | Simulate a payment `{ "outcome": "succeeded" \| "failed" }`. **Requires** `Idempotency-Key` |
| POST | `/api/orders/:id/refund` | Request a full refund (202, processed asynchronously) |
| GET/PUT | `/api/system/simulation` | Failure rates of the simulated email and refund providers |
| GET | `/api/system/outbox`, `/api/system/emails` | Background jobs and the simulated mailbox |
| POST | `/api/system/outbox/:id/retry` | Re-queue a dead-lettered job |
| GET | `/health/live`, `/health/ready` | Liveness / readiness (readiness checks the DB) |

Errors use one shape: `{ "error": { "code": "COUPON_EXPIRED", "message": "...", "details": {} } }`.

**Statuses:**

- `paymentStatus`: `pending → failed (retry allowed) → paid → refund_pending → refunded`, or `pending/failed → expired`.
- `status` (the order): `pending_payment | confirmed | cancelled | refunded`.

## 4. Tests: what is covered and why

These scenarios were chosen because they're where real money or real stock would go wrong. Integration tests run against **real PostgreSQL**, because the guarantees rely on row locks, `SKIP LOCKED` and constraints, which mocks can't prove.

- **Pricing (unit):**
  - integer-only maths and half-up rounding
  - VAT charged on the discounted price, 20% for GB and 23% for IE
  - category coupons and 100% coupons
  - totals always equal the sum of the lines
- **Order creation:**
  - unknown email, missing currency price, stock limits, backorders
  - the whole order is atomic
  - coupon rules (expired, another customer's, not applicable)
  - Idempotency-Key replays
- **Concurrency:**
  - 4 customers racing for the last unit → exactly 1 order
  - 2 orders racing for the same coupon → 1 wins
  - double-click on pay → 1 payment attempt
- **Expiry:**
  - releases stock, coupon, and updates `abandonedOrdersCount`
  - payment after the deadline is rejected even before the job runs
  - **payment vs expiry race** → exactly one wins and stock stays consistent
  - several worker instances in parallel → no double processing
- **Emails:**
  - transient failures retried with backoff while the payment is unaffected
  - dead letter after max attempts, then manual retry
  - crashed-worker lease recovery without a duplicate email
  - concurrent dispatchers
- **Refunds:**
  - full flow through the worker
  - only paid orders can be refunded
  - double request → one refund
  - provider retry reuses the same idempotency key
