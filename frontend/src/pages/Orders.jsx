import { useMemo, useState } from "react";
import { api, usePoll, fmt } from "../api";

function Detail({ id }) {
  const { data, error } = usePoll(() => api("/orders/" + id), [id], 30000);   // live tracking
  if (error) return <p className="error">{error}</p>;
  if (!data) return <p>Loading...</p>;
  const { order, items, tags, events } = data;
  return (
    <div className="card">
      <h2>Order #{order.id} <span className={"badge " + order.status}>{order.status}</span></h2>
      <p className="muted">Client: {order.client_name} - delivery to {order.delivery_city} - created {fmt(order.created_at)}</p>
      <p className="address-line"><b>Deliver to:</b> {order.delivery_address || "-"}, {order.delivery_city}{order.phone ? <> - <b>Tel</b> {order.phone}</> : null}</p>
      {order.note && <p className="muted">Note: {order.note}</p>}
      <table>
        <thead><tr><th>Piece</th><th>Qty</th><th>Unit price</th></tr></thead>
        <tbody>{items.map((i) => <tr key={i.part_id}><td>{i.name}</td><td>{i.quantity}</td><td>{Number(i.price).toFixed(2)}</td></tr>)}</tbody>
      </table>
      <h3>Tags (physical pieces)</h3>
      {tags.length === 0 ? <p className="muted">No tag reserved yet (the factory must approve the order).</p> : (
        <table>
          <thead><tr><th>UID</th><th>Name</th><th>Status</th><th>Currently at</th></tr></thead>
          <tbody>{tags.map((t) => <tr key={t.uid}><td><code>{t.uid}</code></td><td>{t.name}</td><td><span className={"badge " + t.status}>{t.status}</span></td><td>{t.holder}</td></tr>)}</tbody>
        </table>
      )}
      <h3>Tracking (from the blockchain)</h3>
      <div className="timeline">
        {events.length === 0 && <span className="muted">No movement yet.</span>}
        {events.map((e) => (
          <div key={e.id}>
            <b>{e.type}</b> - <code>{e.uid}</code>: {e.from_party} &rarr; {e.to_party}<br />
            <span className="muted">{fmt(e.created_at)} - {e.block_idx === null ? "waiting for the next block" : "block #" + e.block_idx}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function Orders({ user }) {
  const { data: orders, error, reload } = usePoll(() => api("/orders"), [], 30000);
  const [sel, setSel] = useState(null);
  const [msg, setMsg] = useState("");
  const staff = user.role !== "client";
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("All");

  const statuses = useMemo(() => ["All", ...[...new Set((orders || []).map((o) => o.status))]], [orders]);
  // Search: order number, client, city, status, product names and (staff only) tag UIDs
  const q = search.trim().toLowerCase().replace(/^#/, "");
  const qHex = q.replace(/[^0-9a-f]/g, "");
  const shown = (orders || []).filter((o) => (status === "All" || o.status === status) && (!q
    || String(o.id) === q
    || `${o.client_name || ""} ${o.delivery_city} ${o.delivery_address || ""} ${o.status} ${o.products || ""}`.toLowerCase().includes(q)
    || (staff && qHex.length >= 2 && /^[0-9a-f:\s-]+$/.test(q) && (o.tag_uids || "").replace(/:/g, "").toLowerCase().includes(qHex))));

  const act = async (id, action) => {
    try { await api(`/orders/${id}/${action}`, "POST"); setMsg(""); reload(); }
    catch (e) { setMsg(e.message); }
  };

  return (
    <>
      <div className="card">
        <h2>{staff ? "Orders" : "My orders"}</h2>
        {error && <p className="error">{error}</p>}
        {msg && <p className="error">{msg}</p>}
        <div className="search-row">
          <input type="search" className="search-input" placeholder={staff ? "Search by order #, client, city, address, product or tag UID" : "Search by order #, city or product"} value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search orders" />
          {search && <button className="btn secondary" type="button" onClick={() => setSearch("")}>Clear</button>}
        </div>
        {statuses.length > 2 && (
          <div className="chips" role="group" aria-label="Filter by status">
            {statuses.map((x) => <button key={x} type="button" className={"chip" + (x === status ? " active" : "")} aria-pressed={x === status} onClick={() => setStatus(x)}>{x}</button>)}
          </div>
        )}
        {orders && orders.length > 0 && shown.length === 0 && <p className="muted">No order matches your search.</p>}
        <table>
          <thead><tr><th>#</th>{staff && <th>Client</th>}<th>City</th><th>Address</th><th>Items</th><th>Status</th><th>Date</th><th></th></tr></thead>
          <tbody>
            {shown.map((o) => (
              <tr key={o.id}>
                <td>{o.id}</td>{staff && <td>{o.client_name}</td>}<td>{o.delivery_city}</td><td className="muted addr-cell" title={o.phone ? `${o.delivery_address} - Tel ${o.phone}` : o.delivery_address}>{o.delivery_address || "-"}</td><td>{o.total_items}</td>
                <td><span className={"badge " + o.status}>{o.status}</span></td><td>{fmt(o.created_at)}</td>
                <td>
                  <button className="btn secondary" onClick={() => setSel(o.id)}>View</button>
                  {staff && o.status === "PENDING" && <>
                    <button className="btn ok" onClick={() => act(o.id, "approve")}>Approve</button>
                    <button className="btn danger" onClick={() => act(o.id, "reject")}>Reject</button>
                  </>}
                  {!staff && o.status === "PENDING" && <button className="btn danger" onClick={() => act(o.id, "cancel")}>Cancel</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {orders && orders.length === 0 && <p className="muted">No orders yet.</p>}
      </div>
      {sel && <Detail id={sel} />}
    </>
  );
}
