# Technical decisions, assumptions and limitations

## Key technical decisions

| Decision | Why | Trade-off |
|---|---|---|
| **PostgreSQL** | The core problems here are about consistency: overselling, double payment, payment vs expiry. Postgres gives real transactions, row locks, `SKIP LOCKED`, partial/unique indexes and CHECK constraints | Vertical scaling limits. Fine for this domain |
| **Money as integers in minor units, percentages as basis points** | No floating-point errors. 12.5% is stored as 1250 bps | All formatting happens at the edges |
| **Pure `calculatePricing()` function** | The most important business logic has no I/O, so it's trivially unit-tested. The same function prices the review step and the real order, so the customer pays exactly what they saw | – |
| **Two processes: API and worker** | Different workloads. The API is latency-sensitive request/response. The worker runs time-based and retryable work that must happen without any request. They scale and fail independently | Two things to deploy |
| **Expiry as a polling job on `expires_at` (DB clock)** | Survives restarts (the deadline is data, not an in-memory timer). Works with N workers (`FOR UPDATE SKIP LOCKED`). Uses one clock for all instances | Up to ~5 s late. The API also rejects payments after the deadline, so "late" never means "payable" |
| **Transactional outbox for emails and refunds** | The state change and "send email later" commit atomically, so no lost notifications and no dual-write. The payment response never waits on email I/O. Retries use exponential backoff and jitter. Failed jobs land in a dead letter, never silently dropped | At-least-once delivery, so handlers must be idempotent (see below) |
| **Idempotency everywhere it matters** | Safe double clicks and client retries: <br/>• `Idempotency-Key` on order creation and payments<br/>• one refund per order (UNIQUE)<br/>• email dedupe key `order-confirmation:<id>`<br/>• refund idempotency key sent to the PSP | – |
| **Atomic conditional updates for stock and coupons** (`UPDATE … WHERE in_stock >= qty`) | No read-then-write race. Lines are updated in product-id order to avoid deadlocks | – |
| **Database constraints as a safety net** | `CHECK (in_stock >= 0 OR backorder allowed)`. `UNIQUE (order_id) WHERE outcome='succeeded'`, so an order can never be charged twice. `UNIQUE(order_id)` on refunds. Bugs in application code still can't corrupt invariants | – |
| **Kysely (typed SQL builder), not an ORM** | Locking clauses (`FOR UPDATE`, `SKIP LOCKED`) and conditional updates are explicit and reviewable. Type-safe without hiding SQL | Hand-written table types |
| **Fastify + Zod** | Fast, simple. Zod validates every input at the boundary. All errors share one shape with a stable `code` the UI can rely on | – |
| **React + TanStack Query, polling** | Server state is the source of truth. The order page polls every 2 s only while something can still change, then stops | WebSockets/SSE would be nicer at scale. Polling is simpler and enough here |
| **Simulated third parties behind interfaces** (`EmailProvider`, `PaymentGateway`) | Swapping in real providers doesn't touch business logic. Failure rates can be changed at runtime from the UI, so retries can be demonstrated | – |
| **Tests against a real Postgres** | The guarantees come from the database (locks, constraints). Mocking it would test nothing | Tests need Docker/Postgres |

## Business assumptions

The brief leaves these open. Each one is a decision made on purpose, and each is easy to change.

**Customer & currency**
1. The order currency is the customer's `orderCurrency` and the VAT rate comes from their `deliveryCountry`. A GB customer paying in EUR is allowed.
2. Customers are matched by email, case-insensitively and trimmed. Customer emails are unique.

**Pricing & VAT**
3. Standard VAT is **20% for GB and 23% for IE** (checked on gov.uk and revenue.ie, Dec 2026). The rate is **snapshotted on the order**.
4. A product with no price in the customer's currency can't be ordered by that customer. The error says so clearly.
5. **Pricing order:** subtotal → discount → VAT on the discounted amount. This follows the HMRC rule that VAT applies to the price actually charged.
6. **Rounding:** half-up, per line. Order totals are the sum of the lines, so a receipt always adds up. HMRC allows line-level rounding when applied consistently.
7. Prices, product names, VAT rate and coupon are **snapshotted** on the order. Later catalogue changes never alter existing orders.

**Coupons**
8. **One coupon per order.** It must belong to the ordering customer, must not be expired, and must not have been used before.
9. A coupon with a `category` discounts only lines of that category. If no line matches, the coupon is rejected rather than silently giving 0. A coupon with `category: null` discounts every line, including uncategorised products. Products with `category: null` only get general coupons.
10. Coupons are **single-use**:
    - **reserved** by an unpaid order, so the same coupon can't be used on two orders at once;
    - **consumed** on payment;
    - **released** if the order expires.

    A refund does **not** give the coupon back (a business call that's easy to flip).

**Stock**
11. Stock is **reserved when the order is created** and released if it expires. A failed payment keeps the reservation, because the customer can retry within the window.
12. For `allowSellingWhenOutOfStock` products, stock may go negative (backorder). The order line records how many units are backordered.

**Payments & expiry**
13. A failed payment doesn't end the order. The customer can retry until 10 minutes **after creation** (not after the last attempt).
14. "Expired" is a **payment status**. The order status becomes `cancelled`, and expiry increments `abandonedOrdersCount`.

**Refunds**
15. Payment increments `completedOrdersCount` and a completed refund decrements it. A refund doesn't restock automatically, because the goods may not have come back. In reality that's a returns/warehouse decision.
16. Refunds are **full only** and processed asynchronously: `refund_pending → refunded`. Refunds aren't time-limited.

**Access**
17. Authentication is out of scope. "Customers can view their orders" is implemented as an order list filterable by email. Without auth, anyone could filter by someone else's email. That's acceptable for the exercise and listed as limitation #1.

## Known limitations

1. **No authentication or authorisation.** The order list, order pages and `/system/*` are open. In production, customers would see only their own orders and ops endpoints would need an admin role.
2. **Payments are simulated with client-side buttons.** A real integration needs a PSP payment intent and **webhooks** as the source of truth, plus handling of late webhooks that arrive after expiry (auto-refund or manual review).
3. **Expiry precision is about the poll interval (5 s).** Payments are still correctly rejected right at the deadline.
4. **The outbox dispatcher polls the DB every second.** Fine at this scale. At high volume, use `LISTEN/NOTIFY` or relay to a broker.
5. **A refund that fails permanently stays `refund_pending`** with a dead-lettered job that ops must retry. There's no alerting yet.
6. **No partial refunds, order editing or cancellation by the customer.** Partial refunds were out of scope. Cancelling an unpaid order would be a small addition.
7. **Order list pagination is keyset by order number.** There's no full-text search and no date filters.
8. **The seed script truncates all data.** It's for development and tests only.
9. **UI:** no i18n, and no end-to-end browser tests in the repo. The UI was verified manually and with a scripted browser run, on desktop and mobile widths.
