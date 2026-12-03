/** A business-rule violation that should be shown to the customer (4xx), never a 500. */
export class AppError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly httpStatus = 422,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const Errors = {
  customerNotFound: () =>
    new AppError('CUSTOMER_NOT_FOUND', 'We could not find a customer with this email address.', 422),
  productNotFound: (productId: string) =>
    new AppError('PRODUCT_NOT_FOUND', `Product ${productId} does not exist.`, 422, { productId }),
  productNotAvailableInCurrency: (productId: string, name: string, currency: string) =>
    new AppError('PRODUCT_NOT_AVAILABLE_IN_CURRENCY', `"${name}" cannot be ordered in ${currency}.`, 422, {
      productId,
      currency,
    }),
  outOfStock: (productId: string, name: string, available: number) =>
    new AppError('OUT_OF_STOCK', `Not enough stock for "${name}" (available: ${Math.max(available, 0)}).`, 409, {
      productId,
      available: Math.max(available, 0),
    }),
  couponNotFound: () => new AppError('COUPON_NOT_FOUND', 'This coupon code is not valid for your account.', 422),
  couponExpired: () => new AppError('COUPON_EXPIRED', 'This coupon has expired.', 422),
  couponAlreadyUsed: () => new AppError('COUPON_ALREADY_USED', 'This coupon has already been used.', 422),
  couponInUse: () =>
    new AppError(
      'COUPON_IN_USE',
      'This coupon is attached to another unpaid order. Pay or let that order expire to use it again.',
      409,
    ),
  couponNotApplicable: (category: string) =>
    new AppError('COUPON_NOT_APPLICABLE', `This coupon only applies to ${category} products.`, 422, { category }),
  orderNotFound: () => new AppError('ORDER_NOT_FOUND', 'Order not found.', 404),
  orderExpired: () => new AppError('ORDER_EXPIRED', 'The payment window for this order has expired.', 409),
  orderAlreadyPaid: () => new AppError('ORDER_ALREADY_PAID', 'This order has already been paid.', 409),
  notPayable: (status: string) =>
    new AppError('ORDER_NOT_PAYABLE', `Orders in status "${status}" cannot be paid.`, 409, { status }),
  notRefundable: (status: string) =>
    new AppError('ORDER_NOT_REFUNDABLE', `Orders in payment status "${status}" cannot be refunded.`, 409, {
      status,
    }),
  idempotencyConflict: () =>
    new AppError('IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used with a different request.', 409),
};
