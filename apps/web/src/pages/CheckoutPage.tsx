import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import type { OrderRequest, Quote } from '../api/types';
import { PriceBreakdown } from '../components/PriceBreakdown';
import { Card, ErrorBox } from '../components/ui';
import { useCart } from '../lib/cart';
import { money } from '../lib/format';

export function CheckoutPage() {
  const cart = useCart();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const products = useQuery({ queryKey: ['products'], queryFn: api.products });
  const demo = useQuery({ queryKey: ['demo-customers'], queryFn: api.demoCustomers, retry: false });

  const [email, setEmail] = useState('');
  const [couponCode, setCouponCode] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  // same key for retries of this checkout, new one when anything changes
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  const request: OrderRequest = {
    email: email.trim(),
    couponCode: couponCode.trim() || undefined,
    items: cart.items.map((i) => ({ productId: i.productId, quantity: i.quantity })),
  };
  const requestKey = JSON.stringify(request);

  const review = useMutation({ mutationFn: () => api.quote(request), onSuccess: setQuote });
  const place = useMutation({
    mutationFn: () => api.createOrder(request, idempotencyKey),
    onSuccess: (order) => {
      cart.clear();
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      navigate(`/orders/${order.id}`);
    },
  });

  useEffect(() => {
    setQuote(null);
    setIdempotencyKey(crypto.randomUUID());
    review.reset();
  }, [requestKey]);

  const productById = new Map(products.data?.map((p) => [p.id, p]));
  const onReview = (e: FormEvent) => {
    e.preventDefault();
    review.mutate();
  };

  if (cart.items.length === 0) {
    return (
      <Card title="Your cart is empty">
        <p className="muted">Add a few products first.</p>
        <Link className="btn btn-primary" to="/">
          Browse products
        </Link>
      </Card>
    );
  }

  return (
    <div className="two-col">
      <div className="stack">
        <Card title="1. Cart">
          <ul className="cart-list">
            {cart.items.map((item) => {
              const p = productById.get(item.productId);
              const price = p?.prices[cart.currency];
              const max = p ? (p.allowSellingWhenOutOfStock ? 99 : Math.max(p.inStock, 1)) : 99;
              return (
                <li key={item.productId}>
                  <div>
                    <strong>{p?.name ?? item.productId}</strong>
                    <div className="muted small">
                      {price != null ? `${money(price, cart.currency)} each + VAT` : `Not sold in ${cart.currency}`}
                    </div>
                  </div>
                  <div className="qty">
                    <button
                      aria-label="Decrease"
                      onClick={() => cart.setQuantity(item.productId, item.quantity - 1)}
                      disabled={item.quantity <= 1}
                    >
                      −
                    </button>
                    <span>{item.quantity}</span>
                    <button
                      aria-label="Increase"
                      onClick={() => cart.setQuantity(item.productId, item.quantity + 1)}
                      disabled={item.quantity >= max}
                    >
                      +
                    </button>
                    <button className="link danger" onClick={() => cart.remove(item.productId)}>
                      Remove
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>

        <Card title="2. Your details">
          <form onSubmit={onReview} className="form">
            <label>
              Email address
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
              />
            </label>
            <label>
              Discount coupon <span className="muted">(optional)</span>
              <input
                value={couponCode}
                onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                placeholder="e.g. WELCOME10"
              />
            </label>
            <button className="btn" type="submit" disabled={review.isPending || !email}>
              {review.isPending ? 'Calculating…' : 'Review order'}
            </button>
            <ErrorBox error={review.error} />
          </form>

          {demo.data && (
            <details className="demo">
              <summary>Demo accounts (seed data)</summary>
              <ul>
                {demo.data.map((c) => (
                  <li key={c.email}>
                    <button className="link" onClick={() => setEmail(c.email)}>
                      {c.email}
                    </button>{' '}
                    <span className="muted small">
                      {c.deliveryCountry} · {c.orderCurrency}
                    </span>
                    <div className="small">
                      {c.coupons.length === 0 && <span className="muted">no coupons</span>}
                      {c.coupons.map((k) => (
                        <button
                          key={k.code}
                          className={`coupon-chip ${k.status}`}
                          disabled={k.status !== 'available'}
                          title={k.status}
                          onClick={() => {
                            setEmail(c.email);
                            setCouponCode(k.code);
                          }}
                        >
                          {k.code} {k.discountPercent}%{k.category ? ` ${k.category}` : ''}
                          {k.status !== 'available' && ` (${k.status})`}
                        </button>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </Card>
      </div>

      <Card title="3. Review & place order">
        {!quote && (
          <p className="muted">
            Enter your email and press “Review order” to see the final price in your account currency, including VAT.
          </p>
        )}
        {quote && (
          <>
            <p className="small">
              Ordering as <strong>{quote.customer.name}</strong> · delivery to{' '}
              <strong>{quote.customer.deliveryCountry === 'GB' ? 'United Kingdom' : 'Ireland'}</strong> · paying in{' '}
              <strong>{quote.currency}</strong>
            </p>
            {quote.currency !== cart.currency && (
              <div className="alert alert-info small">
                Your account pays in {quote.currency}, so prices are shown in {quote.currency} here.
              </div>
            )}
            <PriceBreakdown {...quote} />
            <p className="muted small">
              After placing the order you have 10 minutes to pay; unpaid orders are cancelled automatically.
            </p>
            <button className="btn btn-primary btn-block" disabled={place.isPending} onClick={() => place.mutate()}>
              {place.isPending ? 'Placing order…' : `Place order · ${money(quote.totalMinor, quote.currency)}`}
            </button>
            <ErrorBox error={place.error} />
          </>
        )}
      </Card>
    </div>
  );
}
