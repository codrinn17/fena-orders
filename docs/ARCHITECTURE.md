# Architecture

## Proposed production architecture

```mermaid
flowchart LR
  subgraph Client
    B[Browser<br/>React SPA]
  end

  subgraph Edge
    CDN[CDN<br/>static web assets]
    LB[Load balancer / API gateway<br/>TLS, rate limiting, auth]
  end

  subgraph Compute["Compute (containers, autoscaled independently)"]
    API1[API instance 1]
    API2[API instance N]
    W1[Worker: order-expiry job]
    W2[Worker: outbox dispatcher<br/>emails, refunds]
  end

  subgraph Data
    PG[(PostgreSQL primary<br/>orders, stock, coupons,<br/>outbox, audit events)]
    RR[(Read replica<br/>order lists / reporting)]
  end

  subgraph External["Third parties"]
    PSP[Payment provider<br/>e.g. Stripe / Adyen]
    ESP[Email provider<br/>e.g. SES / Postmark]
  end

  OBS[Logs, metrics, traces, alerts<br/>e.g. OpenTelemetry → Datadog / Grafana]

  B -->|static files| CDN
  B -->|/api JSON| LB --> API1 & API2
  API1 & API2 -->|transactions| PG
  API1 & API2 -.->|read-heavy queries| RR
  PSP -->|payment webhooks| LB
  W1 -->|"expire due orders<br/>(FOR UPDATE SKIP LOCKED)"| PG
  W2 -->|"claim outbox messages<br/>(lease + SKIP LOCKED)"| PG
  W2 -->|send email, idempotency key| ESP
  W2 -->|refund, idempotency key| PSP
  PG -. replication .-> RR
  API1 & W1 & W2 -.-> OBS
```

### Components and responsibilities

| Component | Responsibility | Scaling |
|---|---|---|
| **Web (React SPA)** | Catalogue, cart, checkout with a price review, order list and order page. Polls the order while something can still change in the background | Static files on a CDN |
| **API (Fastify)** | Validates requests. Prices orders. Creates orders and reserves stock and coupon atomically. Records payments. Accepts refund requests. **Stateless**: no timers or in-memory state, so any instance can serve any request | Horizontal, behind the load balancer |
| **Worker: expiry job** | Every few seconds, expires orders past their 10-minute window and releases stock and the coupon. Runs independently of customers and requests | Several instances can run safely (`SKIP LOCKED`). One or two is enough |
| **Worker: outbox dispatcher** | Delivers side effects committed by the API: confirmation emails, refunds with the PSP, refund emails. Retries with exponential backoff and dead-letters after N attempts | Horizontal. Throughput grows with the number of workers |
| **PostgreSQL** | Source of truth. Transactions, row locks and constraints enforce the business invariants (no overselling, single-use coupons, one successful payment and one refund per order). Also holds the outbox, so state change and side effect commit atomically | Vertical scaling plus a read replica for reads. Partition `order_events` / `outbox_messages` by time when they grow |
| **Payment provider** | Real payments. Refunds use an idempotency key. In production it confirms payments via **webhooks** to the API | – |
| **Email provider** | Delivery, called with an idempotency/dedupe key | – |

### Data flows

**1. Place an order (synchronous, one DB transaction)**

```
Browser ─POST /orders/quote─▶ API: price only (shown to the customer)
Browser ─POST /orders (Idempotency-Key)─▶ API
  BEGIN
    find customer by email → currency + VAT country
    price lines (integer maths) → insert order (expires_at = DB now() + 10 min)
    UPDATE products SET in_stock = in_stock - qty WHERE in_stock >= qty OR backorder allowed  (per line, id order)
    UPDATE coupon SET reserved_by_order_id = :order WHERE not reserved/redeemed/expired
    insert order_lines, order_event
  COMMIT  → 201 (any failed step rolls back the whole order)
```

**2. Pay (synchronous) → confirmation email (asynchronous)**

```
Browser ─POST /orders/:id/payments (Idempotency-Key)─▶ API
  BEGIN; SELECT order FOR UPDATE; check status and deadline against DB now()
    insert payment_attempt; order → paid; coupon → redeemed; customer.completedOrdersCount++
    INSERT outbox_messages('order.paid')      ← same transaction
  COMMIT → 201 immediately (no email I/O on this path)

Worker (every 1 s): claim due outbox messages (lease 30 s, SKIP LOCKED)
  → render email → email provider (dedupe key order-confirmation:<id>)
  → success: done | failure: retry at 2s, 4s, 8s … | after 6 attempts: dead (visible, manual retry)
```

**3. Expiry (asynchronous, every 5 s)**

```
Worker: BEGIN; SELECT one due unpaid order FOR UPDATE SKIP LOCKED
  order → expired; stock += qty; coupon reservation released; customer.abandonedOrdersCount++
COMMIT; repeat until no due orders
```

A payment and the expiry job lock the same order row, so they're serialised and **exactly one wins**. The API also checks the deadline itself, so a late payment is rejected even if the job hasn't run yet.

**4. Refund**

```
Browser ─POST /orders/:id/refund─▶ API: order → refund_pending, insert refund, outbox('refund.requested') → 202
Worker: PSP refund (idempotency key = refund id) → order → refunded, completedOrdersCount--, outbox('refund.succeeded')
Worker: refund confirmation email
```

## Local implementation vs production

| Component | Locally | In production |
|---|---|---|
| API, worker, web | ✅ **Implemented.** Two separate Node processes plus Vite (`pnpm dev`) | Same code. API and worker built as separate container images and deployed separately |
| PostgreSQL | ✅ **Implemented** (Docker) | Managed Postgres (RDS / Cloud SQL) with backups, PITR and a read replica |
| Order expiry job | ✅ **Implemented.** Polling loop in the worker | Same. A delayed-message queue could replace polling if expiry precision under ~5 s ever matters |
| Message queue | ✅ **Implemented as a transactional outbox in Postgres** | Keep the outbox (it guarantees atomicity). Add a relay to SQS/RabbitMQ or Kafka only when throughput or fan-out needs it |
| Payment provider | 🟡 **Simulated.** "Succeed/fail" buttons and a simulated refund gateway (configurable failure rate) | Stripe/Adyen. Payment confirmation via **signature-verified webhooks**, never a client button |
| Email provider | 🟡 **Simulated.** Delivered emails go to an `emails` table shown in the UI, with a configurable failure rate | SES/Postmark behind the same `EmailProvider` interface |
| Auth, admin access | ❌ **Not implemented** (out of scope) | Customer auth for "my orders". Admin auth for `/system/*` and the cross-customer order list |
| Observability, rate limiting, secrets, CI/CD | ❌ **Not implemented.** Structured JSON logs only | See [PRODUCTION.md](PRODUCTION.md) |

### Why the queue lives in Postgres

The brief asks for something simple and justified. A separate broker such as Redis/BullMQ or SQS would add:

- another system to run;
- the **dual-write problem**: commit the order, then crash before publishing the email message.

The transactional outbox removes that problem by construction. Postgres `SKIP LOCKED` is a well-known, safe way for many workers to consume from a table. The trade-off is that throughput is bounded by the database. That's fine at this scale, and the code is structured so the dispatcher could later publish to a real broker without touching the business logic.
