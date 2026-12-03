import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { Product } from '../api/types';
import { ProductArt } from '../components/ProductArt';
import { Badge, ErrorBox, Loading } from '../components/ui';
import { useCart } from '../lib/cart';
import { categoryLabel, money } from '../lib/format';

const availabilityBadge: Record<
  Product['availability'],
  { tone: 'ok' | 'warn' | 'info' | 'bad'; label: (p: Product) => string }
> = {
  in_stock: { tone: 'ok', label: () => 'In stock' },
  low_stock: { tone: 'warn', label: (p) => `Only ${p.inStock} left` },
  backorder: { tone: 'info', label: () => 'Made to order' },
  out_of_stock: { tone: 'bad', label: () => 'Sold out' },
};

export function ShopPage() {
  const cart = useCart();
  const products = useQuery({ queryKey: ['products'], queryFn: api.products, refetchInterval: 15_000 });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Furniture &amp; electronics</h1>
          <p className="muted">Prices exclude VAT. Your account decides the final currency and VAT rate at checkout.</p>
        </div>
        <div className="segmented" role="group" aria-label="Display currency">
          {(['GBP', 'EUR'] as const).map((c) => (
            <button key={c} className={cart.currency === c ? 'active' : ''} onClick={() => cart.setCurrency(c)}>
              {c}
            </button>
          ))}
        </div>
      </div>

      {products.isPending && <Loading />}
      <ErrorBox error={products.error} />

      <div className="grid">
        {products.data?.map((p) => {
          const price = p.prices[cart.currency];
          const inCart = cart.items.find((i) => i.productId === p.id)?.quantity ?? 0;
          const maxQty = p.allowSellingWhenOutOfStock ? 99 : p.inStock;
          const canAdd = price !== null && inCart < maxQty;
          const badge = availabilityBadge[p.availability];
          return (
            <article key={p.id} className="product">
              <ProductArt productId={p.id} category={p.category} />
              <div className="product-top">
                <span className="eyebrow">{categoryLabel(p.category)}</span>
                <Badge tone={badge.tone}>{badge.label(p)}</Badge>
              </div>
              <h3>{p.name}</h3>
              <p className="muted small">{p.shortDescription}</p>
              <div className="product-bottom">
                <div>
                  {price !== null ? (
                    <>
                      <span className="price">{money(price, cart.currency)}</span>{' '}
                      <span className="muted small">+ VAT</span>
                    </>
                  ) : (
                    <span className="muted small">Not sold in {cart.currency}</span>
                  )}
                </div>
                <button className="btn btn-small" disabled={!canAdd} onClick={() => cart.add(p.id)}>
                  {inCart > 0 ? `In cart · ${inCart}` : 'Add'}
                </button>
              </div>
            </article>
          );
        })}
      </div>

      {cart.count > 0 && (
        <div className="sticky-cta">
          <span>
            {cart.count} item{cart.count === 1 ? '' : 's'} in cart
          </span>
          <Link to="/checkout" className="btn btn-primary">
            Go to cart
          </Link>
        </div>
      )}
    </>
  );
}
