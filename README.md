# Fena assessment: Orders module

The Orders module for a small UK/Ireland shop ("Oak & Ohm", furniture and electronics). Customers can:

- browse products and check the full price (discount and VAT included) before ordering;
- order with their email and an optional coupon;
- simulate card payments that succeed or fail;
- request a full refund;
- follow every order's status as it changes.

Unpaid orders expire after 10 minutes on the server, whether or not the browser is still open. Confirmation emails go through a retrying background queue, so a slow or broken email provider never affects a payment.

Built with Node.js + TypeScript (Fastify, Kysely), React (Vite, TanStack Query) and PostgreSQL. The backend runs as two processes: an API and a worker.

More detail lives in `docs/`:

- [architecture](docs/ARCHITECTURE.md): diagram, data flows, and which parts are real, simulated or missing
- [decisions](docs/DECISIONS.md): technical decisions, business assumptions, known limitations
- [production](docs/PRODUCTION.md): what it would take to run this for real
- [AI usage](docs/AI_USAGE.md): how I used AI, with examples

## Running it

You need Node 22.12+, pnpm (`corepack enable`) and Docker, which is only used for Postgres.

```bash
pnpm install
pnpm db:up        # Postgres 16 in Docker, creates the `fena` and `fena_test` databases
pnpm db:setup     # migrations + seed data
pnpm dev          # API on :3000, worker, web on :5173
```

Then open http://localhost:5173.

- **Without Docker:** any Postgres 14+ works. Create the two databases and set `DATABASE_URL` / `TEST_DATABASE_URL` (see `.env.example`, or put them in `apps/server/.env`).
- **Reset the demo:** `pnpm db:seed` wipes all orders and reloads the seed data.
- **Seed data:** the brief says customers and products are provided, but they weren't attached to the PDF. `apps/server/src/db/seed-data.json` follows the brief's data structures exactly and covers the awkward cases. Swap in the real file, run `pnpm db:seed`, and it gets validated against the same schema.

```bash
pnpm test         # 47 tests, unit + integration against a real Postgres (fena_test)
```

## A quick tour

1. **Shop.** The Walnut Bookshelf is sold out, the Velvet Sofa can be ordered while out of stock, and the 4K Monitor has no EUR price.
2. **Cart.** Open *Demo accounts* and click `FURNITURE20` under Alice. Press *Review order*: the discount only hits the furniture, and VAT is 20% for GB, 23% for IE. Place the order.
3. **Order page.** A 10-minute countdown starts. Fail a payment, then make one succeed. About a second later the worker sends the confirmation email, which shows up under *Emails* and in the timeline.
4. **Refund.** The API accepts the request straight away. The worker processes it and sends a second email.
5. **System page.** Set the email failure rate to 100% and pay another order. The payment goes through, and the email keeps retrying with backoff. Set the rate back to 0% and it gets delivered. Jobs that run out of attempts can be retried from here.
6. **Expiry.** Leave an order unpaid. To see it without waiting 10 minutes, start with `PAYMENT_WINDOW_SECONDS=60 pnpm dev`.

## Layout

```
apps/server/src
  api.ts, worker.ts      the two process entry points
  domain/                money, pricing and order state (pure functions, no I/O)
  modules/orders         review, create (stock + coupon reservation), queries
  modules/payments       simulated payment attempts
  modules/expiry         the 10-minute expiry job
  modules/outbox         outbox + dispatcher (retries, backoff, dead letter)
  modules/refunds        refund request (API) and processing (worker)
  modules/notifications  email templates, simulated email provider
  db/                    migration, types, seed
apps/server/test         unit and integration tests
apps/web/src             React app
```

## API

```
GET  /api/products                      catalogue, prices in GBP/EUR excl. VAT
POST /api/orders/quote                  price an order without creating it
POST /api/orders                        create (optional Idempotency-Key header)
GET  /api/orders?email=&paymentStatus=  list, keyset pagination via ?before=
GET  /api/orders/:id                    lines, totals, statuses, actions, timeline, emails, jobs
POST /api/orders/:id/payments           { outcome: "succeeded" | "failed" }, Idempotency-Key required
POST /api/orders/:id/refund             full refund, 202, processed by the worker
GET  /api/system/outbox | /emails       background jobs, simulated mailbox
PUT  /api/system/simulation             failure rates of the fake email/refund providers
POST /api/system/outbox/:id/retry       re-queue a dead job
GET  /health/live | /health/ready
```

Errors always look like `{ "error": { "code": "COUPON_EXPIRED", "message": "…" } }`.

## What the tests cover

I picked the scenarios where real money or real stock would go wrong. The integration tests run against Postgres because the guarantees come from row locks, `SKIP LOCKED` and constraints, which a mock can't prove.

- **Pricing:**
  - integer maths and rounding
  - VAT on the discounted price
  - category coupons and 100% coupons
  - totals that always equal the sum of the lines
- **Order creation:**
  - unknown email, missing price in the customer's currency
  - stock limits and backorders
  - all-or-nothing orders
  - coupon rules, idempotent retries
- **Races:**
  - four customers buying the last chair
  - two orders using the same coupon
  - a double click on pay
  - a payment landing exactly when the order expires
  - three expiry workers running at once
- **Emails:**
  - retries and dead-lettering
  - a worker crashing mid-send with no duplicate email
  - concurrent dispatchers
- **Refunds:**
  - the full flow
  - only paid orders are refundable
  - double requests
  - provider retries reuse the same idempotency key
