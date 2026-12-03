import type { ColumnType, Generated, Insertable, Selectable, Updateable } from 'kysely';

export type Country = 'GB' | 'IE';
export type Currency = 'GBP' | 'EUR';
export type Category = 'furniture' | 'electronics';

export type OrderStatus = 'pending_payment' | 'confirmed' | 'cancelled' | 'refunded';
export type PaymentStatus = 'pending' | 'failed' | 'paid' | 'expired' | 'refund_pending' | 'refunded';
export type OutboxStatus = 'pending' | 'processing' | 'done' | 'dead';

type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;
type NullableTimestamp = ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;

export interface CustomersTable {
  id: string;
  name: string;
  email: string;
  delivery_country: Country;
  order_currency: Currency;
  completed_orders_count: ColumnType<number, number | undefined, number>;
  abandoned_orders_count: ColumnType<number, number | undefined, number>;
  created_at: Timestamp;
}

export interface DiscountCouponsTable {
  id: Generated<number>;
  customer_id: string;
  code: string;
  expired: boolean;
  /** Stored as basis points (12.5% = 1250) to keep money maths integer-only. */
  discount_bps: number;
  category: Category | null;
  reserved_by_order_id: string | null;
  redeemed_at: NullableTimestamp;
}

export interface ProductsTable {
  id: string;
  name: string;
  short_description: string;
  in_stock: number;
  allow_selling_when_out_of_stock: boolean;
  category: Category | null;
  price_gbp_minor: number | null;
  price_eur_minor: number | null;
}

export interface OrdersTable {
  id: Generated<string>;
  order_number: Generated<number>;
  customer_id: string;
  customer_email: string;
  customer_name: string;
  delivery_country: Country;
  currency: Currency;
  vat_rate_bps: number;
  coupon_id: number | null;
  coupon_code: string | null;
  coupon_discount_bps: number | null;
  coupon_category: Category | null;
  subtotal_minor: number;
  discount_minor: number;
  vat_minor: number;
  total_minor: number;
  status: OrderStatus;
  payment_status: PaymentStatus;
  expires_at: Timestamp;
  paid_at: NullableTimestamp;
  expired_at: NullableTimestamp;
  refunded_at: NullableTimestamp;
  idempotency_key: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface OrderLinesTable {
  id: Generated<number>;
  order_id: string;
  product_id: string;
  product_name: string;
  category: Category | null;
  unit_price_minor: number;
  quantity: number;
  subtotal_minor: number;
  discount_minor: number;
  net_minor: number;
  vat_minor: number;
  total_minor: number;
  backordered_quantity: number;
}

export interface PaymentAttemptsTable {
  id: Generated<string>;
  order_id: string;
  outcome: 'succeeded' | 'failed';
  amount_minor: number;
  currency: Currency;
  failure_reason: string | null;
  idempotency_key: string;
  created_at: Timestamp;
}

export interface RefundsTable {
  id: Generated<string>;
  order_id: string;
  amount_minor: number;
  currency: Currency;
  status: 'pending' | 'succeeded';
  provider_reference: string | null;
  requested_at: Timestamp;
  completed_at: NullableTimestamp;
}

export interface OrderEventsTable {
  id: Generated<number>;
  order_id: string;
  type: string;
  data: ColumnType<Record<string, unknown>, string | undefined, string>;
  created_at: Timestamp;
}

export interface OutboxMessagesTable {
  id: Generated<number>;
  type: string;
  aggregate_id: string;
  payload: ColumnType<Record<string, unknown>, string, string>;
  status: OutboxStatus;
  attempts: ColumnType<number, number | undefined, number>;
  max_attempts: number;
  next_attempt_at: Timestamp;
  locked_until: NullableTimestamp;
  last_error: string | null;
  created_at: Timestamp;
  processed_at: NullableTimestamp;
}

export interface EmailsTable {
  id: Generated<string>;
  dedupe_key: string;
  order_id: string | null;
  to_address: string;
  subject: string;
  text_body: string;
  html_body: string;
  sent_at: Timestamp;
}

export interface SimulationSettingsTable {
  key: string;
  value: ColumnType<unknown, string, string>;
}

export interface DB {
  customers: CustomersTable;
  discount_coupons: DiscountCouponsTable;
  products: ProductsTable;
  orders: OrdersTable;
  order_lines: OrderLinesTable;
  payment_attempts: PaymentAttemptsTable;
  refunds: RefundsTable;
  order_events: OrderEventsTable;
  outbox_messages: OutboxMessagesTable;
  emails: EmailsTable;
  simulation_settings: SimulationSettingsTable;
}

export type Order = Selectable<OrdersTable>;
export type OrderLine = Selectable<OrderLinesTable>;
export type Product = Selectable<ProductsTable>;
export type Customer = Selectable<CustomersTable>;
export type Coupon = Selectable<DiscountCouponsTable>;
export type OutboxMessage = Selectable<OutboxMessagesTable>;
export type NewOrderLine = Insertable<OrderLinesTable>;
export type OrderUpdate = Updateable<OrdersTable>;
