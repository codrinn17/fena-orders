# How I used AI

I worked with Claude (Anthropic) in a sandbox where it could run a shell, a Postgres instance and a headless browser. It wrote most of the code and did most of the legwork. I set the order of work, the constraints, and the things I wasn't willing to accept. Below are real examples from the session; my prompts were in Romanian, so they're translated here.

## Requirements first

Before any code I asked for a full pass over the brief:

> "Before anything else, go through the whole PDF in detail so everything is right."

Three things from that pass changed the solution:

- **The seed data wasn't in the PDF.** The brief says it's provided, but only the structure is described. I checked that I hadn't received anything else, then went with a seed file in exactly the brief's format, validated on load, so the real data can replace it.
- **The existing data structures hint at rules.**
  - `completedOrdersCount` and `abandonedOrdersCount` should be kept up to date by this module.
  - The optional currency prices mean some products can't be sold in some currencies.
  - `allowSellingWhenOutOfStock` means backorders.
- **The riskiest edge case is a payment arriving as the order expires.** That decided the locking design and got its own test.

## Research

- **VAT rates:** checked against current sources (gov.uk and revenue.ie) instead of being taken from memory.
- **HMRC guidance:** VAT is charged on the discounted price, and rounding per line is acceptable if it's applied consistently.
- **Queue design:** the first plan used `pg-boss`. While working through the payment flow I switched to a transactional outbox, because publishing a job after the commit can lose it if the process dies in between. The outbox avoids that and removes a dependency.

## Building and checking

The work went module by module, roughly in commit order:

1. schema
2. pricing with unit tests
3. orders, payments and expiry
4. outbox and refunds
5. integration tests
6. UI
7. docs

An example of the kind of instruction behind it:

> "Two customers buying the last unit at the same time must give exactly one order. Prove it against the real database, not with mocks."

Checks I asked for along the way:

- integration tests on Postgres, with the race tests run five times in a row to look for flakiness;
- a scripted browser run through the whole flow, at desktop size and at 390 px wide, checking for console errors and horizontal scrolling;
- a clean clone, install, test and build, to make sure the setup instructions actually work.

## Things that were caught and fixed

- An email with spaces around it (`"  ALICE@Example.co.uk "`) was rejected, because validation ran before trimming. A test caught it.
- Kysely 0.29 moved `Migrator` to `kysely/migration`. The typecheck caught it.
- The root script was called `pnpm setup`, which is a built-in pnpm command, so it would never have run. Spotted while reviewing the setup steps and renamed to `db:setup`.
- **My own review:** after the first full version I said it read too much like AI output.
  - The docs were long and full of tables and bold text.
  - The code had a comment on nearly every function.
  - The UI looked like a generic template.

  The docs were rewritten shorter, the comments were cut back to the "why" that isn't obvious, and the shop got its own look.

## What stayed with me

- The business assumptions in `DECISIONS.md`. Those are product calls, and I'm the one answering for them.
- What was left out: auth, a real payment provider, partial refunds.
- The final review before sending.
