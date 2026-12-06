import { useMemo, useState } from "react";
import { api, usePoll, CITIES, partImage } from "../api";

export default function Catalog({ onDone }) {
  const { data: parts, error } = usePoll(() => api("/parts"), [], 15000);
  const [qty, setQty] = useState({});
  const [city, setCity] = useState(CITIES[0]);
  const [note, setNote] = useState("");
  const [category, setCategory] = useState("All");
  const [search, setSearch] = useState("");
  const [msg, setMsg] = useState({ type: "", text: "" });

  const categories = useMemo(() => ["All", ...[...new Set((parts || []).map((p) => p.category))].sort()], [parts]);
  const q = search.trim().toLowerCase();
  const shown = (parts || []).filter((p) => (category === "All" || p.category === category)
    && (!q || `${p.name} ${p.category} ${p.description || ""}`.toLowerCase().includes(q)));

  const items = Object.entries(qty).filter(([, q]) => Number(q) > 0).map(([part_id, q]) => ({ part_id: Number(part_id), quantity: Number(q) }));
  const total = (parts || []).reduce((s, p) => s + Number(p.price) * Number(qty[p.id] || 0), 0);

  const submit = async () => {
    try {
      await api("/orders", "POST", { delivery_city: city, items, note });
      setMsg({ type: "success", text: "Order sent to the factory." });
      setQty({});
      setTimeout(onDone, 800);
    } catch (e) { setMsg({ type: "error", text: e.message }); }
  };

  return (
    <div className="card">
      <h2>Pieces catalog - create an order</h2>
      {error && <p className="error">{error}</p>}
      <input type="search" className="search-input" placeholder="Search products by name or category" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search products" />
      {parts && parts.length > 0 && shown.length === 0 && <p className="muted">No product matches your search.</p>}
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
          return (
            <article key={p.id} className={"product-card" + (Number(qty[p.id]) > 0 ? " selected" : "")}>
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
                <label className="qty-row">
                  <span>Quantity</span>
                  <input type="number" min="0" style={{ width: 80 }} value={qty[p.id] || ""} onChange={(e) => setQty({ ...qty, [p.id]: e.target.value })} />
                </label>
              </div>
            </article>
          );
        })}
      </div>
      {parts && shown.length === 0 && <p className="muted">No piece in this category.</p>}
      <h3>Delivery</h3>
      <div className="form-row">
        <select value={city} onChange={(e) => setCity(e.target.value)}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select>
        <input placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} style={{ minWidth: 240 }} />
      </div>
      <p><b>Total: {total.toFixed(2)}</b></p>
      <button className="btn" disabled={!items.length} onClick={submit}>Send order</button>
      {msg.text && <p className={msg.type}>{msg.text}</p>}
    </div>
  );
}
