import { api, usePoll } from "../api";

export default function Packs() {
  const { data: packs, error } = usePoll(() => api("/transport/packs"), [], 30000);
  return (
    <div className="card">
      <h2>Packs to deliver</h2>
      <p className="muted">A pack = the tags of one order currently held by your transport. Deliveries are confirmed on the ESP32 (Delivery &rarr; scan &rarr; OK).</p>
      {error && <p className="error">{error}</p>}
      {packs && packs.length === 0 && <p className="muted">No pack at the moment. Scan a tag in "Assign tag" on the ESP32 to pick it up.</p>}
      {(packs || []).map((p) => (
        <div key={p.order_id + p.holder} className="card" style={{ background: "#f8fafc" }}>
          <h3 style={{ marginTop: 0 }}>Order #{p.order_id} &rarr; {p.delivery_city} <span className={"badge " + p.order_status}>{p.order_status}</span></h3>
          <p className="muted">Client: {p.client_name} - held by {p.holder} - {p.tags.length} piece(s)</p>
          <p className="address-line"><b>Deliver to:</b> {p.delivery_address || "-"}, {p.delivery_city}{p.phone ? <> - <b>Tel</b> {p.phone}</> : null}</p>
          <table>
            <thead><tr><th>UID</th><th>Piece</th><th>Status</th></tr></thead>
            <tbody>{p.tags.map((t) => <tr key={t.uid}><td><code>{t.uid}</code></td><td>{t.name}</td><td><span className={"badge " + t.status}>{t.status}</span></td></tr>)}</tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
