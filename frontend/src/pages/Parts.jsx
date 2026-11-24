import { useState } from "react";
import { api, usePoll } from "../api";

export default function Parts() {
  const { data: parts, error, reload } = usePoll(() => api("/parts"), [], 15000);
  const [f, setF] = useState({ name: "", description: "", price: "" });
  const [msg, setMsg] = useState("");

  const add = async (e) => {
    e.preventDefault();
    try { await api("/parts", "POST", { ...f, price: Number(f.price) }); setF({ name: "", description: "", price: "" }); setMsg(""); reload(); }
    catch (err) { setMsg(err.message); }
  };
  const del = async (id) => {
    try { await api("/parts/" + id, "DELETE"); setMsg(""); reload(); } catch (err) { setMsg(err.message); }
  };

  return (
    <div className="card">
      <h2>Parts catalog</h2>
      <form className="form-row" onSubmit={add}>
        <input placeholder="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <input placeholder="Description" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        <input placeholder="Price" type="number" step="0.01" min="0" style={{ width: 110 }} value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} />
        <button className="btn" type="submit" disabled={!f.name || f.price === ""}>Add</button>
      </form>
      {(error || msg) && <p className="error">{error || msg}</p>}
      <table>
        <thead><tr><th>#</th><th>Name</th><th>Description</th><th>Price</th><th>In stock</th><th></th></tr></thead>
        <tbody>
          {(parts || []).map((p) => (
            <tr key={p.id}><td>{p.id}</td><td>{p.name}</td><td>{p.description}</td><td>{Number(p.price).toFixed(2)}</td><td>{p.in_stock}</td>
              <td><button className="btn danger" onClick={() => del(p.id)}>Delete</button></td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
