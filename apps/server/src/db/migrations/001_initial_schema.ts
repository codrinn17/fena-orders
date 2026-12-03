import { sql, type Kysely } from 'kysely';

/**
 * Initial schema. Written as plain SQL on purpose: constraints (CHECK, UNIQUE, partial indexes)
 * are part of the business rules and are easier to review this way.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    CREATE TABLE customers (
      id text PRIMARY KEY,
      name text NOT NULL,
      email text NOT NULL,
      delivery_country text NOT NULL CHECK (delivery_country IN ('GB', 'IE')),
      order_currency text NOT NULL CHECK (order_currency IN ('GBP', 'EUR')),
      completed_orders_count integer NOT NULL DEFAULT 0 CHECK (completed_orders_count >= 0),
      abandoned_orders_count integer NOT NULL DEFAULT 0 CHECK (abandoned_orders_count >= 0),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    -- Emails are matched case-insensitively.
    CREATE UNIQUE INDEX customers_email_unique ON customers (lower(email));

    CREATE TABLE discount_coupons (
      id bigserial PRIMARY KEY,
      customer_id text NOT NULL REFERENCES customers(id),
      code text NOT NULL,
      expired boolean NOT NULL DEFAULT false,
      discount_bps integer NOT NULL CHECK (discount_bps > 0 AND discount_bps <= 10000),
      category text CHECK (category IN ('furniture', 'electronics')),
      -- Added by the Orders module: a coupon is held by one unpaid order and consumed on payment.
      reserved_by_order_id uuid,
      redeemed_at timestamptz,
      UNIQUE (customer_id, code)
    );

    CREATE TABLE products (
      id text PRIMARY KEY,
      name text NOT NULL,
      short_description text NOT NULL DEFAULT '',
      in_stock integer NOT NULL,
      allow_selling_when_out_of_stock boolean NOT NULL DEFAULT false,
      category text CHECK (category IN ('furniture', 'electronics')),
      price_gbp_minor integer CHECK (price_gbp_minor >= 0),
      price_eur_minor integer CHECK (price_eur_minor >= 0),
      -- Stock may only go negative (backorder) for products that allow it.
      CONSTRAINT stock_non_negative_unless_backorder CHECK (in_stock >= 0 OR allow_selling_when_out_of_stock)
    );

    CREATE TABLE orders (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      order_number bigint GENERATED ALWAYS AS IDENTITY (START WITH 1001) UNIQUE,
      customer_id text NOT NULL REFERENCES customers(id),
      customer_email text NOT NULL,
      customer_name text NOT NULL,
      delivery_country text NOT NULL CHECK (delivery_country IN ('GB', 'IE')),
      currency text NOT NULL CHECK (currency IN ('GBP', 'EUR')),
      vat_rate_bps integer NOT NULL,
      coupon_id bigint REFERENCES discount_coupons(id),
      coupon_code text,
      coupon_discount_bps integer,
      coupon_category text,
      subtotal_minor integer NOT NULL CHECK (subtotal_minor >= 0),
      discount_minor integer NOT NULL CHECK (discount_minor >= 0),
      vat_minor integer NOT NULL CHECK (vat_minor >= 0),
      total_minor integer NOT NULL CHECK (total_minor >= 0),
      status text NOT NULL CHECK (status IN ('pending_payment', 'confirmed', 'cancelled', 'refunded')),
      payment_status text NOT NULL CHECK (payment_status IN ('pending', 'failed', 'paid', 'expired', 'refund_pending', 'refunded')),
      expires_at timestamptz NOT NULL,
      paid_at timestamptz,
      expired_at timestamptz,
      refunded_at timestamptz,
      idempotency_key text UNIQUE,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX orders_created_at_idx ON orders (created_at DESC);
    CREATE INDEX orders_customer_idx ON orders (customer_id, created_at DESC);
    -- Small partial index: the expiry job only ever scans unpaid orders.
    CREATE INDEX orders_awaiting_payment_idx ON orders (expires_at) WHERE payment_status IN ('pending', 'failed');

    ALTER TABLE discount_coupons
      ADD CONSTRAINT discount_coupons_reserved_order_fk FOREIGN KEY (reserved_by_order_id) REFERENCES orders(id);

    CREATE TABLE order_lines (
      id bigserial PRIMARY KEY,
      order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id text NOT NULL REFERENCES products(id),
      product_name text NOT NULL,
      category text,
      unit_price_minor integer NOT NULL CHECK (unit_price_minor >= 0),
      quantity integer NOT NULL CHECK (quantity > 0),
      subtotal_minor integer NOT NULL,
      discount_minor integer NOT NULL,
      net_minor integer NOT NULL,
      vat_minor integer NOT NULL,
      total_minor integer NOT NULL,
      backordered_quantity integer NOT NULL DEFAULT 0,
      UNIQUE (order_id, product_id)
    );

    CREATE TABLE payment_attempts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      order_id uuid NOT NULL REFERENCES orders(id),
      outcome text NOT NULL CHECK (outcome IN ('succeeded', 'failed')),
      amount_minor integer NOT NULL,
      currency text NOT NULL,
      failure_reason text,
      idempotency_key text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (order_id, idempotency_key)
    );
    -- Database-level guarantee: an order can never be charged twice.
    CREATE UNIQUE INDEX payment_attempts_one_success ON payment_attempts (order_id) WHERE outcome = 'succeeded';

    CREATE TABLE refunds (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      order_id uuid NOT NULL UNIQUE REFERENCES orders(id), -- full refunds only: at most one per order
      amount_minor integer NOT NULL,
      currency text NOT NULL,
      status text NOT NULL CHECK (status IN ('pending', 'succeeded')),
      provider_reference text,
      requested_at timestamptz NOT NULL DEFAULT now(),
      completed_at timestamptz
    );

    CREATE TABLE order_events (
      id bigserial PRIMARY KEY,
      order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      type text NOT NULL,
      data jsonb NOT NULL DEFAULT '{}',
      created_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX order_events_order_idx ON order_events (order_id, id);

    -- Transactional outbox: written in the same transaction as the state change it describes,
    -- then processed asynchronously by the worker (at-least-once delivery).
    CREATE TABLE outbox_messages (
      id bigserial PRIMARY KEY,
      type text NOT NULL,
      aggregate_id uuid NOT NULL,
      payload jsonb NOT NULL,
      status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'done', 'dead')),
      attempts integer NOT NULL DEFAULT 0,
      max_attempts integer NOT NULL,
      next_attempt_at timestamptz NOT NULL DEFAULT now(),
      locked_until timestamptz,
      last_error text,
      created_at timestamptz NOT NULL DEFAULT now(),
      processed_at timestamptz
    );
    CREATE INDEX outbox_ready_idx ON outbox_messages (next_attempt_at) WHERE status = 'pending';
    CREATE INDEX outbox_processing_idx ON outbox_messages (locked_until) WHERE status = 'processing';
    CREATE INDEX outbox_aggregate_idx ON outbox_messages (aggregate_id);

    -- Simulated email provider "mailbox". dedupe_key makes sending idempotent under retries.
    CREATE TABLE emails (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      dedupe_key text NOT NULL UNIQUE,
      order_id uuid REFERENCES orders(id),
      to_address text NOT NULL,
      subject text NOT NULL,
      text_body text NOT NULL,
      html_body text NOT NULL,
      sent_at timestamptz NOT NULL DEFAULT now()
    );

    -- Runtime knobs for the simulated third parties (e.g. email failure rate), shared by all processes.
    CREATE TABLE simulation_settings (
      key text PRIMARY KEY,
      value jsonb NOT NULL
    );
  `.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`
    DROP TABLE IF EXISTS simulation_settings, emails, outbox_messages, order_events, refunds,
      payment_attempts, order_lines CASCADE;
    ALTER TABLE IF EXISTS discount_coupons DROP CONSTRAINT IF EXISTS discount_coupons_reserved_order_fk;
    DROP TABLE IF EXISTS orders, products, discount_coupons, customers CASCADE;
  `.execute(db);
}
