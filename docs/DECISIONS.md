# Decisions, assumptions, limitations

## Technical decisions

**Postgres.** Every hard problem in this task is a consistency problem: two people buying the last unit, a payment arriving as the order expires, a coupon used twice. Postgres solves these with transactions, row locks, `SKIP LOCKED` and constraints, so I leaned on it instead of adding more infrastructure.

**Money as integers.** Amounts are stored in pence/cents and percentages in basis points (12.5% = 1250). There are no floats anywhere in the pricing path.

**Pricing is a pure function.** `calculatePricing()` does no I/O, so it's easy to unit test. The same function prices the review step and the real order, which means the customer always pays the amount they were shown.

**API and worker are separate processes.** The API answers customers and needs to be fast. The worker runs time-based and retryable work that has to happen even when nobody is making requests. Keeping them apart means a slow email provider can't slow down checkout, and each can be scaled on its own.

**Expiry is data, not a timer.** Each order stores `expires_at`, set from the database clock, and the worker polls for due orders. This survives restarts, works with any number of workers, and all instances share one clock. The cost is up to about 5 s of delay. The API also refuses payments after the deadline, so a late job never turns into a late payment.

**Outbox for emails and refunds.** The "send this email" message is written in the same transaction as the payment. Delivery is at-least-once, so the handlers are idempotent: emails carry a dedupe key and refunds pass the refund id to the provider.

**Idempotency where retries happen:**

- an `Idempotency-Key` header on order creation and on payment;
- a unique refund per order;
- a partial unique index that allows only one successful payment per order.

**Conditional updates for stock and coupons.** `UPDATE … SET in_stock = in_stock - qty WHERE in_stock >= qty` instead of read-then-write. Lines are always updated in product-id order to avoid deadlocks.

**Kysely instead of an ORM.** I wanted the locking clauses visible in the code, with types.

**Tests against a real database.** The behaviour I care about comes from Postgres itself, so mocking it would only test the mock.

**Polling on the order page.** It refreshes every 2 s while something can still change, then stops. That's simpler than WebSockets and good enough here.

## Assumptions

The brief leaves these open, so I made a call on each one.

**Currency, VAT and pricing**

- The order uses the customer's `orderCurrency`, and VAT follows their `deliveryCountry`: 20% for GB, 23% for IE, checked on gov.uk and revenue.ie in December 2026. A GB customer paying in EUR is fine.
- A product with no price in the customer's currency can't be ordered by them, and the error says so. Converting currencies would mean inventing prices.
- The discount comes before VAT, because HMRC charges VAT on the price actually paid.
- Rounding is half-up per line, and totals are the sum of the lines, so a receipt always adds up.
- Prices, names, VAT rate and coupon are copied onto the order, so later catalogue changes don't rewrite history.

**Coupons**

- One coupon per order, and it must belong to the customer. It can't be expired or already used.
- A coupon with a category only discounts lines in that category. If no line matches, I reject the coupon rather than silently giving nothing.
- A coupon with `category: null` discounts everything, including uncategorised products.
- Coupons are single use. An unpaid order holds the coupon so it can't sit on two orders at once. Paying consumes it, and expiry releases it. Once the holding order's payment window has closed, the coupon can be used again straight away, without waiting for the expiry job. A refund doesn't give it back.

**Stock**

- Stock is reserved when the order is created and released if it expires.
- A failed payment keeps the reservation, because the customer can still retry.
- Products with `allowSellingWhenOutOfStock` can go below zero. The order line records how many units are backordered.

**Payments and refunds**

- The 10 minutes run from creation, not from the last payment attempt.
- Expiry adds one to `abandonedOrdersCount`. Payment adds one to `completedOrdersCount`, and a completed refund takes it back off.
- A refund doesn't restock automatically, since the goods may not have come back. That belongs to a returns process.

**Access**

- Auth was out of scope, so the order list can be filtered by email. That means anyone could look up someone else's orders, which is limitation number one below.

## Known limitations

1. **No auth.** Orders and the `/system` endpoints are open to anyone.
2. **Payments are buttons, not a real provider.** A real integration would rely on PSP webhooks and would need a rule for a payment that's confirmed after the order expired.
3. **Expiry can run up to about 5 s late.** Payments are still rejected on time.
4. **The outbox is polled every second.** At real volume I'd use `LISTEN/NOTIFY` or a broker.
5. **A refund that keeps failing stays `refund_pending`** until someone retries the dead job. There's no alerting for it yet.
6. **No partial refunds, order edits or customer cancellation.**
7. **The seed script wipes everything.** It's for local use and tests only.
8. **No browser E2E tests in the repo.** I ran a scripted browser pass on desktop and mobile while building, but didn't add it to CI.
