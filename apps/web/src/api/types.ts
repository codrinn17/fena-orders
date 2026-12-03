export type Currency = 'GBP' | 'EUR';
export type Category = 'furniture' | 'electronics' | null;
export type OrderStatus = 'pending_payment' | 'confirmed' | 'cancelled' | 'refunded';
export type PaymentStatus = 'pending' | 'failed' | 'paid' | 'expired' | 'refund_pending' | 'refunded';
export type OrderAction = 'pay' | 'refund';

export interface Product {
  id: string;
  name: string;
  shortDescription: string;
  category: Category;
  inStock: number;
  allowSellingWhenOutOfStock: boolean;
  availability: 'in_stock' | 'low_stock' | 'backorder' | 'out_of_stock';
  prices: Record<Currency, number | null>;
}

export interface OrderRequest {
  email: string;
  couponCode?: string;
  items: { productId: string; quantity: number }[];
}

export interface PriceLine {
  productId: string;
  productName: string;
  category: Category;
  unitPriceMinor: number;
  quantity: number;
  subtotalMinor: number;
  discountMinor: number;
  netMinor: number;
  vatMinor: number;
  totalMinor: number;
  couponApplied?: boolean;
  backorderedQuantity?: number;
}

export interface CouponInfo {
  code: string;
  discountPercent: number;
  category: Category;
}

export interface Quote {
  customer: { name: string; deliveryCountry: 'GB' | 'IE' };
  currency: Currency;
  vatRatePercent: number;
  coupon: CouponInfo | null;
  lines: PriceLine[];
  subtotalMinor: number;
  discountMinor: number;
  vatMinor: number;
  totalMinor: number;
}

export interface OrderSummary {
  id: string;
  orderNumber: number;
  customerEmail: string;
  customerName: string;
  currency: Currency;
  totalMinor: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  createdAt: string;
  expiresAt: string;
  availableActions: OrderAction[];
}

export interface BackgroundJob {
  id: number;
  type: string;
  status: 'pending' | 'processing' | 'done' | 'dead';
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: string;
  lastError: string | null;
}

export interface OrderDetail extends OrderSummary {
  serverTime: string;
  deliveryCountry: 'GB' | 'IE';
  vatRatePercent: number;
  coupon: CouponInfo | null;
  subtotalMinor: number;
  discountMinor: number;
  vatMinor: number;
  paidAt: string | null;
  expiredAt: string | null;
  refundedAt: string | null;
  lines: PriceLine[];
  paymentAttempts: {
    id: string;
    outcome: 'succeeded' | 'failed';
    amountMinor: number;
    failureReason: string | null;
    createdAt: string;
  }[];
  refund: {
    id: string;
    status: 'pending' | 'succeeded';
    amountMinor: number;
    providerReference: string | null;
    requestedAt: string;
    completedAt: string | null;
  } | null;
  timeline: { type: string; data: Record<string, unknown>; at: string }[];
  emails: { id: string; subject: string; to: string; sentAt: string; html: string }[];
  backgroundJobs: BackgroundJob[];
}

export interface OutboxMessage extends BackgroundJob {
  orderId: string;
  createdAt: string;
  processedAt: string | null;
}

export interface MailboxEmail {
  id: string;
  to: string;
  subject: string;
  sentAt: string;
  html: string;
  orderId: string;
  orderNumber: number;
}

export interface SimulationSettings {
  emailFailureRate: number;
  refundFailureRate: number;
}

export interface DemoCustomer {
  email: string;
  name: string;
  deliveryCountry: 'GB' | 'IE';
  orderCurrency: Currency;
  completedOrdersCount: number;
  abandonedOrdersCount: number;
  coupons: {
    code: string;
    discountPercent: number;
    category: Category;
    status: 'available' | 'reserved' | 'used' | 'expired';
  }[];
}
