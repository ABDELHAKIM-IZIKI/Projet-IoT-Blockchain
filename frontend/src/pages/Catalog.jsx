import { useEffect, useMemo, useState } from "react";
import { api, usePoll, CITIES, partImage } from "../api";

const CART_KEY = "trace_cart";
const loadCart = () => { try { return JSON.parse(localStorage.getItem(CART_KEY)) || {}; } catch { return {}; } };

function Stepper({ value, max, onChange, label }) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" aria-label="Remove one" onClick={() => onChange(value - 1)}>-</button>
      <span aria-live="polite">{value}</span>
      <button type="button" aria-label="Add one" disabled={value >= max} onClick={() => onChange(value + 1)}>+</button>
    </div>
  );
}

// Client shop: product cards + cart (panier) + checkout with the delivery address
export default function Catalog({ onDone }) {
  const { data: parts, error } = usePoll(() => api("/parts"), [], 15000);
  const [cart, setCart] = useState(loadCart);          // { partId: quantity }
  const [category, setCategory] = useState("All");
  const [search, setSearch] = useState("");
  const [form, setForm] = useState({ address: "", city: CITIES[0], phone: "", note: "" });
  const [msg, setMsg] = useState({ type: "", text: "" });
  const [busy, setBusy] = useState(false);

  useEffect(() => { try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch { /* storage unavailable */ } }, [cart]);

  const byId = useMemo(() => Object.fromEntries((parts || []).map((p) => [p.id, p])), [parts]);
  // keep only products that still exist, and never more than what is in stock
  const lines = useMemo(() => Object.entries(cart)
    .map(([id, q]) => ({ part: byId[id], qty: Math.min(Number(q), byId[id]?.in_stock ?? 0) }))
    .filter((l) => l.part && l.qty > 0), [cart, byId]);
  const count = lines.reduce((s, l) => s + l.qty, 0);
  const total = lines.reduce((s, l) => s + Number(l.part.price) * l.qty, 0);

  const setQty = (p, q) => {
    const next = Math.max(0, Math.min(q, p.in_stock));
    setCart((c) => { const n = { ...c }; if (next > 0) n[p.id] = next; else delete n[p.id]; return n; });
    setMsg({ type: "", text: "" });
  };

  const categories = useMemo(() => ["All", ...[...new Set((parts || []).map((p) => p.category))].sort()], [parts]);
  const q = search.trim().toLowerCase();
  const shown = (parts || []).filter((p) => (category === "All" || p.category === category)
    && (!q || `${p.name} ${p.category} ${p.description || ""}`.toLowerCase().includes(q)));

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const phoneOk = /^[+0-9 ()./-]{6,20}$/.test(form.phone.trim());
  const addressOk = form.address.trim().length >= 5;
  const canOrder = lines.length > 0 && phoneOk && addressOk && !busy;

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/orders", "POST", {
        delivery_city: form.city, delivery_address: form.address.trim(), phone: form.phone.trim(), note: form.note,
        items: lines.map((l) => ({ part_id: l.part.id, quantity: l.qty })),
      });
      setMsg({ type: "success", text: "Order sent to the factory." });
      setCart({});
      setForm({ ...form, note: "" });
      setTimeout(onDone, 800);
    } catch (err) { setMsg({ type: "error", text: err.message }); }
    setBusy(false);
  };

  return (
    <div className="shop">
      <div className="shop-main card">
        <h2>Shop</h2>
        {error && <p className="error">{error}</p>}
        <input type="search" className="search-input" placeholder="Search products by name or category" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search products" />
        {categories.length > 2 && (
          <div className="chips" role="group" aria-label="Filter by category">
            {categories.map((c) => (
              <button key={c} type="button" className={"chip" + (c === category ? " active" : "")} aria-pressed={c === category} onClick={() => setCategory(c)}>{c}</button>
            ))}
          </div>
        )}
        <div className="product-grid">
          {shown.map((p) => {
            const src = partImage(p);
            const inCart = Math.min(Number(cart[p.id] || 0), p.in_stock);
            return (
              <article key={p.id} className={"product-card" + (inCart > 0 ? " selected" : "")}>
                <div className="product-photo">
                  {src ? <img src={src} alt={p.name} loading="lazy" /> : <span className="no-photo">No photo</span>}
                </div>
                <div className="product-body">
                  <div className="product-title"><h3>{p.name}</h3><span className="badge">{p.category}</span></div>
                  <p className="muted product-desc">{p.description || "No description"}</p>
                  <div className="product-meta">
                    <b>{Number(p.price).toFixed(2)}</b>
                    <span className={"stock-chip " + (p.in_stock > 0 ? "ok" : "out")}>{p.in_stock > 0 ? `${p.in_stock} in stock` : "Out of stock"}</span>
                  </div>
                  {inCart > 0
                    ? <Stepper value={inCart} max={p.in_stock} onChange={(v) => setQty(p, v)} label={`Quantity of ${p.name}`} />
                    : <button className="btn add-cart" type="button" disabled={p.in_stock < 1} onClick={() => setQty(p, 1)}>{p.in_stock < 1 ? "Unavailable" : "Add to cart"}</button>}
                </div>
              </article>
            );
          })}
        </div>
        {parts && parts.length > 0 && shown.length === 0 && <p className="muted">No product matches your search.</p>}
      </div>

      <aside className="cart-panel card" aria-label="Cart">
        <h2>Your cart ({count})</h2>
        {lines.length === 0 && <p className="muted">Your cart is empty. Add products from the shop.</p>}
        <ul className="cart-lines">
          {lines.map(({ part, qty }) => (
            <li key={part.id}>
              <div className="cart-thumb">{partImage(part) ? <img src={partImage(part)} alt="" /> : <span />}</div>
              <div className="cart-info">
                <b>{part.name}</b>
                <span className="muted">{Number(part.price).toFixed(2)} each</span>
                <Stepper value={qty} max={part.in_stock} onChange={(v) => setQty(part, v)} label={`Quantity of ${part.name}`} />
              </div>
              <div className="cart-line-total">
                <b>{(Number(part.price) * qty).toFixed(2)}</b>
                <button type="button" className="link-btn" onClick={() => setQty(part, 0)} aria-label={`Remove ${part.name}`}>Remove</button>
              </div>
            </li>
          ))}
        </ul>
        <div className="cart-total"><span>Total</span><b>{total.toFixed(2)}</b></div>

        <form onSubmit={submit} className="checkout">
          <h3>Delivery</h3>
          <label>Address
            <textarea rows={2} placeholder="Street, number, district" value={form.address} onChange={set("address")} maxLength={300} />
          </label>
          <label>City
            <select value={form.city} onChange={set("city")}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select>
          </label>
          <label>Phone
            <input type="tel" placeholder="e.g. +212 6 12 34 56 78" value={form.phone} onChange={set("phone")} maxLength={20} />
          </label>
          <label>Note (optional)
            <input placeholder="Delivery instructions" value={form.note} onChange={set("note")} />
          </label>
          {lines.length > 0 && (!addressOk || !phoneOk) && <p className="muted">Enter the delivery address and a valid phone number to order.</p>}
          <button className="btn place-order" type="submit" disabled={!canOrder}>{busy ? "Sending..." : `Place order - ${total.toFixed(2)}`}</button>
        </form>
        {msg.text && <p className={msg.type}>{msg.text}</p>}
      </aside>
    </div>
  );
}
