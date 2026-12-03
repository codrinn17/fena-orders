import { NavLink, Route, Routes } from 'react-router-dom';
import { useCart } from './lib/cart';
import { CheckoutPage } from './pages/CheckoutPage';
import { OrderDetailPage } from './pages/OrderDetailPage';
import { OrdersPage } from './pages/OrdersPage';
import { ShopPage } from './pages/ShopPage';
import { SystemPage } from './pages/SystemPage';

export function App() {
  const { count } = useCart();
  return (
    <div className="app">
      <header className="topbar">
        <NavLink to="/" className="brand">
          Fena<span>Shop</span>
        </NavLink>
        <nav>
          <NavLink to="/" end>
            Shop
          </NavLink>
          <NavLink to="/checkout">
            Checkout{count > 0 && <span className="pill">{count}</span>}
          </NavLink>
          <NavLink to="/orders">Orders</NavLink>
          <NavLink to="/system" title="Background jobs, simulated mailbox and failure simulation">
            System
          </NavLink>
        </nav>
      </header>
      <main className="container">
        <Routes>
          <Route path="/" element={<ShopPage />} />
          <Route path="/checkout" element={<CheckoutPage />} />
          <Route path="/orders" element={<OrdersPage />} />
          <Route path="/orders/:id" element={<OrderDetailPage />} />
          <Route path="/system" element={<SystemPage />} />
          <Route path="*" element={<p className="muted">Page not found.</p>} />
        </Routes>
      </main>
    </div>
  );
}
