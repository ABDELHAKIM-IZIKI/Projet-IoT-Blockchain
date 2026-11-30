import { useState } from "react";
import { api, usePoll, CITIES } from "../api";

export default function Catalog({ onDone }) {
  const { data: parts, error } = usePoll(() => api("/parts"), [], 15000);
  const [qty, setQty] = useState({});
  const [city, setCity] = useState(CITIES[0]);
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState({ type: "", text: "" });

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
      <table>
        <thead><tr><th>Piece</th><th>Description</th><th>Price</th><th>In stock</th><th>Quantity</th></tr></thead>
        <tbody>
          {(parts || []).map((p) => (
            <tr key={p.id}>
              <td>{p.name}</td><td>{p.description}</td><td>{Number(p.price).toFixed(2)}</td><td>{p.in_stock}</td>
              <td><input type="number" min="0" style={{ width: 70 }} value={qty[p.id] || ""} onChange={(e) => setQty({ ...qty, [p.id]: e.target.value })} /></td>
            </tr>
          ))}
        </tbody>
      </table>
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
