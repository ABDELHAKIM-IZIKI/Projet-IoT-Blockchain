import { useState } from "react";
import { api, usePoll } from "../api";

// Technician view: only the tags that are EN_MAINTENANCE. After the repair, mark them FONCTION or PAS_FONCTION.
export default function Maintenance() {
  const { data: tags, error, reload } = usePoll(() => api("/maintenance"), [], 15000);
  const [search, setSearch] = useState("");
  const [asking, setAsking] = useState(null);   // { uid, status }
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState({ type: "", text: "" });

  const q = search.trim().toLowerCase();
  const shown = (tags || []).filter((t) => !q || `${t.uid} ${t.name} ${t.part_name || ""} ${t.category || ""}`.toLowerCase().includes(q));

  const close = async (t, status) => {
    setBusy(true);
    try {
      await api(`/maintenance/${encodeURIComponent(t.uid)}/repair`, "POST", { status });
      setMsg({ type: "success", text: `${t.name || t.uid}: ${status === "FONCTION" ? "repaired, back in service" : "marked as not working"}.` });
      reload();
    } catch (e) { setMsg({ type: "error", text: e.message }); }
    setAsking(null); setBusy(false);
  };

  return (
    <div className="card">
      <h2>Tags in maintenance ({(tags || []).length})</h2>
      <p className="muted">When a repair is finished, mark the tag as working or as not working. The change is recorded on the blockchain.</p>
      <div className="search-row">
        <input type="search" className="search-input" placeholder="Search by tag UID, name or product" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search tags" />
      </div>
      {error && <p className="error">{error}</p>}
      {msg.text && <p className={msg.type}>{msg.text}</p>}
      {tags && tags.length === 0 && <p className="muted">Nothing to repair right now.</p>}
      {tags && tags.length > 0 && shown.length === 0 && <p className="muted">No tag matches your search.</p>}
      {shown.length > 0 && (
        <table>
          <thead><tr><th>UID</th><th>Name</th><th>Product</th><th>Held by</th><th>After the repair</th></tr></thead>
          <tbody>
            {shown.map((t) => (
              <tr key={t.uid}>
                <td><code>{t.uid}</code></td><td>{t.name}</td><td>{t.part_name || "-"}</td><td>{t.holder}</td>
                <td>
                  {asking?.uid === t.uid ? (
                    <>
                      <span>{asking.status === "FONCTION" ? "Mark as working?" : "Mark as not working?"} </span>
                      <button className="btn" disabled={busy} onClick={() => close(t, asking.status)}>Yes</button>{" "}
                      <button className="btn secondary" disabled={busy} onClick={() => setAsking(null)}>No</button>
                    </>
                  ) : (
                    <>
                      <button className="btn" onClick={() => setAsking({ uid: t.uid, status: "FONCTION" })}>Repaired (FONCTION)</button>{" "}
                      <button className="btn danger" onClick={() => setAsking({ uid: t.uid, status: "PAS_FONCTION" })}>Not repairable (PAS_FONCTION)</button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
