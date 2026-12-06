import { useState } from "react";
import { api, usePoll, fmt } from "../api";

const STATUSES = ["FONCTION", "PAS_FONCTION", "EN_MAINTENANCE"];

export default function Tags() {
  const { data: tags, error, reload } = usePoll(() => api("/tags"), [], 30000);
  const { data: parts } = usePoll(() => api("/parts"), [], 60000);
  const [hist, setHist] = useState(null);
  const [form, setForm] = useState({ uid: "", part_id: "", name: "" });
  const [msg, setMsg] = useState({ type: "", text: "" });

  const setStatus = async (uid, status) => {
    try { await api(`/tags/${encodeURIComponent(uid)}/status`, "POST", { status }); setMsg({ type: "", text: "" }); reload(); }
    catch (e) { setMsg({ type: "error", text: e.message }); }
  };
  const showHist = async (uid) => {
    try { setHist({ uid, rows: await api(`/tags/${encodeURIComponent(uid)}/history`) }); }
    catch (e) { setMsg({ type: "error", text: e.message }); }
  };
  const register = async (e) => {
    e.preventDefault();
    try {
      await api("/tags", "POST", { ...form, part_id: Number(form.part_id) });
      setForm({ uid: "", part_id: "", name: "" });
      setMsg({ type: "success", text: "Tag registered." });
      reload();
    } catch (err) { setMsg({ type: "error", text: err.message }); }
  };

  return (
    <>
      <div className="card">
        <h2>Register a new tag</h2>
        <form className="form-row" onSubmit={register}>
          <input placeholder="UID e.g. 02:60:2D:1F" value={form.uid} onChange={(e) => setForm({ ...form, uid: e.target.value })} />
          <select value={form.part_id} onChange={(e) => setForm({ ...form, part_id: e.target.value })}>
            <option value="">Piece...</option>
            {(parts || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <input placeholder="Name (optional)" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <button className="btn" type="submit" disabled={!form.uid || !form.part_id}>Add</button>
        </form>
        <p className="muted">Tip: scan the tag with the ESP32 in "Read tag": the UID is shown on the LCD even if unknown.</p>
        {msg.text && <p className={msg.type}>{msg.text}</p>}
      </div>

      <div className="card">
        <h2>Tags</h2>
        {error && <p className="error">{error}</p>}
        <table>
          <thead><tr><th>UID</th><th>Name</th><th>Status (change = blockchain transaction)</th><th>Held by</th><th>Order</th><th></th></tr></thead>
          <tbody>
            {(tags || []).map((t) => (
              <tr key={t.uid}>
                <td><code>{t.uid}</code></td><td>{t.name}</td>
                <td>
                  {t.holder === "CLIENT" ? (
                    <><span className={"badge " + t.status}>{t.status}</span> <span className="muted">Locked: delivered to the client</span></>
                  ) : (
                    <select value={t.status} onChange={(e) => setStatus(t.uid, e.target.value)}>
                      {STATUSES.map((s) => <option key={s}>{s}</option>)}
                    </select>
                  )}
                </td>
                <td>{t.holder}</td><td>{t.order_id ? "#" + t.order_id : "-"}</td>
                <td><button className="btn secondary" onClick={() => showHist(t.uid)}>History</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {hist && (
        <div className="card">
          <h2>History of <code>{hist.uid}</code></h2>
          <div className="timeline">
            {hist.rows.length === 0 && <span className="muted">No transaction yet.</span>}
            {hist.rows.map((r) => (
              <div key={r.id}>
                <b>{r.type}</b>: {r.from_party} &rarr; {r.to_party} (price {Number(r.price).toFixed(2)})<br />
                <span className="muted">{fmt(r.created_at)} - {r.esp_id} - {r.block_idx === null ? "waiting for the next block" : "block #" + r.block_idx}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
