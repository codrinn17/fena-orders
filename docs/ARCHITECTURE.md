# Architecture

## Production

```mermaid
flowchart LR
  B[Browser<br/>React SPA] -->|static files| CDN[CDN]
  B -->|/api| LB[Load balancer<br/>TLS, auth, rate limits]
  LB --> API[API instances<br/>stateless, N copies]
  API -->|transactions| PG[(PostgreSQL<br/>orders, stock, coupons,<br/>outbox, events)]
  API -.->|order lists| RR[(Read replica)]
  PG -.-> RR
  PSP[Payment provider] -->|webhooks| LB
  WE[Worker: expiry job] -->|SKIP LOCKED| PG
  WO[Worker: outbox dispatcher] -->|lease + SKIP LOCKED| PG
  WO -->|email + idempotency key| ESP[Email provider]
  WO -->|refund + idempotency key| PSP
  API & WE & WO -.-> OBS[Logs, metrics, alerts]
```

- **API:** validates input, prices orders, creates them (reserving stock and coupon in one transaction), records payments and accepts refund requests. It keeps nothing in memory between requests, so it scales horizontally.
- **Worker:** does the work that has to happen without a request.
  - Every few seconds it expires orders that are past their deadline and releases what they held.
  - Every second it works through the outbox: confirmation emails, refunds at the payment provider, refund emails.
  - Any number of workers can run side by side.
- **PostgreSQL:** the source of truth. Transactions, row locks and constraints are what stop overselling, double charges and coupon reuse. It also holds the outbox, so a state change and its side effect commit together.
- **Payment and email providers:** simulated locally, behind the `PaymentGateway` and `EmailProvider` interfaces.

## The main flows

**Placing an order** is one transaction:

1. look up the customer, which gives the currency and VAT country;
2. price the lines;
3. insert the order, with `expires_at` set from the database clock;
4. decrement stock with a conditional update per line;
5. claim the coupon the same way.

If any step fails, nothing is kept.

**Paying** locks the order row, checks the status and the deadline against the database clock, records the attempt and marks the order paid. In the same transaction it inserts an `order.paid` outbox message. The response goes back immediately. The worker picks up the message within a second and sends the email:

- if sending fails, it retries after 2 s, 4 s, 8 s…;
- after 6 attempts the message is marked dead, stays visible and can be retried by hand.

**Expiry:** the worker repeatedly takes one due order with `FOR UPDATE SKIP LOCKED`, marks it expired, puts the stock back, releases the coupon and bumps `abandonedOrdersCount`. A payment and the expiry job lock the same row, so one of them always goes first. The API also checks the deadline itself, so a late payment fails even when the job hasn't run yet.

**Refunds:** the API marks the order `refund_pending` and queues a message, then returns 202. The worker calls the provider, using the refund id as the idempotency key, marks the order refunded and queues the refund email.

## What's real here and what isn't

| Part                            | Locally                                                      | Before production                                                           |
| ------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------- |
| API, worker, web                | Real. Separate processes, started together by `pnpm dev`     | Separate container images, deployed and scaled separately                   |
| PostgreSQL                      | Real (Docker)                                                | Managed Postgres with backups, PITR, a replica and PgBouncer                |
| Expiry job                      | Real, polling every 5 s                                      | Same                                                                        |
| Queue                           | Real, as a transactional outbox in Postgres                  | Same. Add a relay to SQS/Kafka only if volume demands it                    |
| Payments                        | Simulated: success/failure buttons and a fake refund gateway | Stripe or Adyen, with signed webhooks as the only way an order becomes paid |
| Email                           | Simulated: "sent" emails go into a table shown in the UI     | SES or Postmark behind the same interface                                   |
| Auth, monitoring, rate limiting | Missing                                                      | See [PRODUCTION.md](PRODUCTION.md)                                          |

## Why there's no separate message broker

With Redis/BullMQ or SQS, the order would be committed first and the message published second. If the process dies in between, the order is paid and no email ever goes out. Writing the message in the same transaction avoids that and keeps the system to one database.

`SKIP LOCKED` is the standard way to let several workers consume a Postgres table safely. The price is that throughput is bounded by the database, which is fine at this size. If it ever isn't, the dispatcher can forward messages to a broker without touching the business code.
