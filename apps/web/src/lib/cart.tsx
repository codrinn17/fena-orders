import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Currency } from '../api/types';

export interface CartItem {
  productId: string;
  quantity: number;
}

interface CartState {
  items: CartItem[];
  currency: Currency;
  setCurrency: (c: Currency) => void;
  add: (productId: string, quantity?: number) => void;
  setQuantity: (productId: string, quantity: number) => void;
  remove: (productId: string) => void;
  clear: () => void;
  count: number;
}

const CartContext = createContext<CartState | null>(null);
const STORAGE_KEY = 'fena-cart-v1';

function load(): { items: CartItem[]; currency: Currency } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    /* no storage, start empty */
  }
  return { items: [], currency: 'GBP' };
}

export function CartProvider({ children }: { children: ReactNode }) {
  const initial = useMemo(load, []);
  const [items, setItems] = useState<CartItem[]>(initial.items);
  const [currency, setCurrency] = useState<Currency>(initial.currency);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ items, currency }));
    } catch {
      /* ignore */
    }
  }, [items, currency]);

  const value: CartState = {
    items,
    currency,
    setCurrency,
    add: (productId, quantity = 1) =>
      setItems((prev) => {
        const existing = prev.find((i) => i.productId === productId);
        if (existing)
          return prev.map((i) =>
            i.productId === productId ? { ...i, quantity: Math.min(99, i.quantity + quantity) } : i,
          );
        return [...prev, { productId, quantity }];
      }),
    setQuantity: (productId, quantity) =>
      setItems((prev) =>
        prev.map((i) => (i.productId === productId ? { ...i, quantity: Math.max(1, Math.min(99, quantity)) } : i)),
      ),
    remove: (productId) => setItems((prev) => prev.filter((i) => i.productId !== productId)),
    clear: () => setItems([]),
    count: items.reduce((a, i) => a + i.quantity, 0),
  };
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartState {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used inside CartProvider');
  return ctx;
}
