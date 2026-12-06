import { useState } from "react";
import { api, usePoll, fmt } from "../api";

export default function Chain() {
  const { data: pending } = usePoll(() => api("/blockchain/pending"), [], 30000);
  const { data: blocks, error } = usePoll(() => api("/blocks?limit=30"), [], 30000);
  const [verify, setVerify] = useState(null);
  const [open, setOpen] = useState(null);

  const runVerify = async () => {
    setVerify({ loading: true });
    try { setVerify(await api("/blockchain/verify")); }
    catch (e) { setVerify({ error: e.message }); }
  };
  const toggle = async (idx) => {
    if (open && open.idx === idx) return setOpen(null);
    setOpen(await api("/blocks/" + idx));
  };

  return (
    <>
      <div className="card">
        <h2>Blockchain</h2>
        {pending && <p>Transactions waiting for the next block: <b>{pending.pending} / {pending.blockSize}</b></p>}
        <button className="btn" onClick={runVerify}>Verify chain integrity</button>
        {verify?.loading && <p>Checking...</p>}
        {verify?.error && <p className="error">{verify.error}</p>}
        {verify && verify.valid === true && <p className="success">Chain is valid ({verify.blocks_checked} blocks checked).</p>}
        {verify && verify.valid === false && <p className="error">Chain is BROKEN at block #{verify.first_bad_block}!</p>}
      </div>
      <div className="card">
        <h2>Blocks</h2>
        {error && <p className="error">{error}</p>}
        <table>
          <thead><tr><th>#</th><th>Time</th><th>Tx</th><th>Hash</th><th>Previous hash</th><th></th></tr></thead>
          <tbody>
            {(blocks || []).map((b) => (
              <tr key={b.idx}>
                <td>{b.idx}</td><td>{b.ts}</td><td>{b.tx_count}</td>
                <td><code>{b.hash.slice(0, 14)}...</code></td><td><code>{b.previous_hash.slice(0, 14)}...</code></td>
                <td><button className="btn secondary" onClick={() => toggle(b.idx)}>{open?.idx === b.idx ? "Hide" : "Open"}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open && (
        <div className="card">
          <h2>Block #{open.idx}</h2>
          <p className="muted">hash <code>{open.hash}</code><br />previous <code>{open.previous_hash}</code></p>
          <table>
            <thead><tr><th>Type</th><th>UID</th><th>From</th><th>To</th><th>ESP / source</th><th>Price</th><th>Time</th></tr></thead>
            <tbody>
              {open.transactions.map((t, i) => (
                <tr key={i}><td>{t.type}</td><td><code>{t.uid}</code></td><td>{t.from}</td><td>{t.to}</td><td>{t.uid_esp}</td><td>{t.price}</td><td>{fmt(t.time)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
