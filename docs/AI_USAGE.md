# AI-assisted development

I used **Claude (Anthropic, Opus model)** throughout, as an engineering partner working inside a sandbox with a shell, a PostgreSQL instance and a headless browser. I owned the scope, the priorities and the final decisions. The AI did most of the typing, the research legwork and the first-pass reviews. Everything below comes from the actual working session.

## 1. Analysing the requirements and planning

Before any code, I asked for a line-by-line analysis of the brief and no building until it was done:

> *"Before anything else, analyse that entire PDF thoroughly so everything is perfect."* (translated from Romanian)

The analysis mapped every section to concrete work. The most useful findings:

- **The initial data was missing.** §6 says customers and products are "provided as initial data", but the PDF only describes their structure. I confirmed I'd received nothing else. Decision: seed data in exactly the brief's structure, validated by a Zod schema, so the real file can be dropped in.
- **Hidden rules in the existing data structures.**
  - `completedOrdersCount` / `abandonedOrdersCount` should be maintained by the Orders module.
  - The optional `priceList` fields mean some products can't be bought in some currencies.
  - `allowSellingWhenOutOfStock` implies backorders.
  - Coupon `category: null` vs a product's `category: null` needs a rule.
- **The edge case that matters most:** a payment arriving at the same moment as expiry. That shaped the locking design and became a dedicated test.
- Each §5 infrastructure bullet (multiple instances, restarts, independent work…) was mapped to a specific mechanism. That mapping is the table in `ARCHITECTURE.md`.

## 2. Research

- **VAT rates:** checked against current sources rather than memory. UK standard rate 20% (gov.uk), Ireland 23% (revenue.ie and others, including the July 2026 reduced-rate changes, which don't affect the standard rate).
- **Discounts and rounding:** HMRC guidance says VAT is charged on the discounted price, and that line-level rounding is acceptable when applied consistently. This became the pricing order and the "totals = sum of lines" rule.
- **Queue design:** the first plan was `pg-boss` (a Postgres job queue). While designing the payment flow I switched to a **transactional outbox plus a polling expiry job**. With pg-boss, the message is still published after the order is committed, which is the dual-write problem. The outbox commits the state change and the side effect in one transaction, needs no extra dependency, and is easy to explain. The reasoning is in `ARCHITECTURE.md`.

## 3. Implementation

The AI generated the code module by module in the order I agreed:

1. schema and constraints
2. pure pricing with unit tests
3. order creation, payments and expiry
4. outbox and refunds
5. integration tests
6. UI
7. docs

Commits follow those stages. Example of the kind of instruction that drove it:

> *"Stock must not depend on read-then-write; two customers buying the last unit at the same time → exactly one wins. Prove it with a test against the real database, not mocks."*

## 4. Reviewing and validating

- **Tests on a real PostgreSQL**, including concurrency scenarios: last unit, same coupon, double click, payment vs expiry race, parallel workers. The race tests were rerun 5× to check for flakiness.
- **A scripted browser run** (Playwright) through the whole flow on desktop and on a 390 px mobile viewport: shop → checkout → failed then successful payment → email → refund → expiry → email failure at 100% → recovery. It checked for horizontal overflow and console errors and took screenshots, which I reviewed.

## 5. Issues found and corrected

| Issue | How it was caught | Fix |
|---|---|---|
| An email with surrounding spaces (`"  ALICE@Example.co.uk "`) was rejected, because validation ran before trimming | Integration test failed | Trim first, then validate |
| Kysely 0.29 moved `Migrator` to `kysely/migration` | Typecheck failed | Updated the import |
| The root script was called `pnpm setup`, which is a built-in pnpm command, so it would never run | Review of the setup instructions | Renamed to `pnpm db:setup` |
| E2E script selectors matched `100%` when looking for `0%` | Browser run failed | Exact-match selectors (test-only issue) |

## What I did not delegate

- Business assumptions (`DECISIONS.md`). Each one is a product decision I'm accountable for: single-use coupons, no automatic restock on refund, VAT on the discounted price, and the rest.
- What to leave out: auth, real PSP and webhooks, partial refunds. These are documented as limitations, not hidden.
- Final review of the code and docs before submission.
