import { useEffect, useMemo, useRef, useState } from "react";
import { api, usePoll, putImage, shrinkImage, partImage } from "../api";

const EMPTY = { name: "", description: "", price: "", category: "" };
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function Photo({ part }) {
  const src = partImage(part);
  return (
    <div className="product-photo">
      {src ? <img src={src} alt={part.name} loading="lazy" /> : <span className="no-photo">No photo</span>}
    </div>
  );
}

// ------------------------------------------------------------------ stock = RFID tags
// "In stock" is the number of working tags held by the factory stock and not reserved for an order.
// To change it, you add real tags (more stock) or mark tags as not working (less stock).
function StockPanel({ part, tags, reloadAll, onClose }) {
  const [uid, setUid] = useState("");
  const [target, setTarget] = useState("");
  const [msg, setMsg] = useState({ type: "", text: "" });
  const [busy, setBusy] = useState(false);
  const uidInput = useRef(null);

  useEffect(() => { uidInput.current?.focus(); }, []);

  const mine = (tags || []).filter((t) => t.part_id === part.id);
  const counted = (t) => t.holder === "USINE_STOCK" && t.status === "FONCTION" && !t.order_id;
  const sorted = [...mine].sort((a, b) => Number(counted(b)) - Number(counted(a)) || a.uid.localeCompare(b.uid));

  const wanted = target === "" ? null : Number.parseInt(target, 10);
  const diff = wanted === null || Number.isNaN(wanted) || wanted < 0 ? null : wanted - part.in_stock;
  const hint = diff === null ? "" : diff > 0 ? `Add ${plural(diff, "tag")} below to reach ${wanted}.`
    : diff < 0 ? `Mark ${plural(-diff, "tag")} as not working in the list to reach ${wanted}.` : `Stock is already ${wanted}.`;

  const addTag = async (e) => {
    e.preventDefault();
    if (!uid.trim()) return;
    setBusy(true);
    try {
      const r = await api("/tags", "POST", { uid, part_id: part.id });
      setMsg({ type: "success", text: `Tag ${r.uid} added to stock.` });
      setUid("");
      reloadAll();
    } catch (err) { setMsg({ type: "error", text: err.message }); }
    finally { setBusy(false); uidInput.current?.focus(); }
  };

  const setStatus = async (tagUid, status) => {
    try {
      await api(`/tags/${encodeURIComponent(tagUid)}/status`, "POST", { status });
      setMsg({ type: "success", text: status === "FONCTION" ? `Tag ${tagUid} is back in stock.` : `Tag ${tagUid} removed from stock.` });
      reloadAll();
    } catch (err) { setMsg({ type: "error", text: err.message }); }
  };

  return (
    <div className="card stock-panel">
      <div className="stock-head">
        <Photo part={part} />
        <div>
          <h2>{part.name}</h2>
          <p className="muted">{part.category} - {Number(part.price).toFixed(2)}</p>
        </div>
        <div className="stock-number" aria-live="polite">
          <b>{part.in_stock}</b>
          <span>in stock</span>
        </div>
        <button className="btn secondary" type="button" onClick={onClose}>Close</button>
      </div>

      <h3>Add stock</h3>
      <p className="muted">Need a new UID? On the ESP32, in USINE_STOCK mode, choose Menu &gt; Overwrite tag and put a rewritable (magic) tag on the reader: it gets a random unused UID and shows it on the LCD. Otherwise scan a tag in &quot;Read tag&quot; mode. Then type or paste the UID here. Each tag you add is one more piece in stock.</p>
      <form className="form-row" onSubmit={addTag}>
        <input ref={uidInput} placeholder="Tag UID e.g. 02:60:2D:1F" value={uid} onChange={(e) => setUid(e.target.value)} style={{ minWidth: 260 }} autoComplete="off" />
        <button className="btn" type="submit" disabled={busy || !uid.trim()}>Add tag</button>
      </form>

      <h3>Stock target</h3>
      <div className="form-row">
        <input type="number" min="0" placeholder="I want N in stock" value={target} onChange={(e) => setTarget(e.target.value)} style={{ width: 170 }} />
        {hint && <span className="muted">{hint}</span>}
      </div>

      {msg.text && <p className={msg.type}>{msg.text}</p>}

      <h3>Tags of this product ({mine.length})</h3>
      {mine.length === 0 ? <p className="muted">No tag yet. Add the first one above.</p> : (
        <table>
          <thead><tr><th>UID</th><th>Status</th><th>Held by</th><th>Order</th><th></th></tr></thead>
          <tbody>
            {sorted.map((t) => (
              <tr key={t.uid}>
                <td><code>{t.uid}</code>{counted(t) && <span className="badge FONCTION" style={{ marginLeft: 8 }}>counted</span>}</td>
                <td><span className={"badge " + t.status}>{t.status}</span></td>
                <td>{t.holder}</td>
                <td>{t.order_id ? "#" + t.order_id : "-"}</td>
                <td>
                  {counted(t) && <button className="btn danger" type="button" onClick={() => setStatus(t.uid, "PAS_FONCTION")}>Remove from stock</button>}
                  {t.holder === "USINE_STOCK" && t.status === "PAS_FONCTION" && !t.order_id &&
                    <button className="btn ok" type="button" onClick={() => setStatus(t.uid, "FONCTION")}>Put back in stock</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted">A tag is never deleted: its history stays on the blockchain. Removing it from stock only marks it as not working.</p>
    </div>
  );
}

// ------------------------------------------------------------------ products page
export default function Products() {
  const { data: parts, error, reload: reloadParts } = usePoll(() => api("/parts"), [], 15000);
  const { data: tags, reload: reloadTags } = usePoll(() => api("/tags"), [], 15000);

  const [form, setForm] = useState(EMPTY);
  const [editing, setEditing] = useState(null);      // product being edited, or null = adding
  const [file, setFile] = useState(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState({ type: "", text: "" });
  const [confirmDel, setConfirmDel] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [search, setSearch] = useState("");

  const formRef = useRef(null);
  const panelRef = useRef(null);
  const fileInput = useRef(null);

  const reloadAll = () => { reloadParts(); reloadTags(); };
  const categories = useMemo(() => [...new Set((parts || []).map((p) => p.category))].sort(), [parts]);
  const filePreview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (filePreview) URL.revokeObjectURL(filePreview); }, [filePreview]);

  const openPart = (parts || []).find((p) => p.id === openId) || null;
  const editedPart = (parts || []).find((p) => p.id === editing) || null;
  useEffect(() => { if (openId && panelRef.current) panelRef.current.scrollIntoView({ behavior: "smooth", block: "start" }); }, [openId]);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const resetForm = () => {
    setForm(EMPTY); setEditing(null); setFile(null); setRemovePhoto(false);
    if (fileInput.current) fileInput.current.value = "";
  };
  const startEdit = (p) => {
    setEditing(p.id); setForm({ name: p.name, description: p.description, price: String(p.price), category: p.category });
    setFile(null); setRemovePhoto(false); setMsg({ type: "", text: "" });
    if (fileInput.current) fileInput.current.value = "";
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const pickFile = (e) => {
    const f = e.target.files && e.target.files[0];
    setFile(f || null);
    if (f) setRemovePhoto(false);
  };

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setMsg({ type: "", text: "" });
    let id = editing;
    try {
      const body = { name: form.name, description: form.description, price: Number(form.price), category: form.category };
      if (editing) await api(`/parts/${editing}`, "PUT", body);
      else id = (await api("/parts", "POST", body)).id;
    } catch (err) {
      setMsg({ type: "error", text: err.message });
      setBusy(false);
      return;
    }
    // The product is saved. The photo is a separate step, so a photo problem never loses the product.
    let photoError = "";
    try {
      if (file) await putImage(id, await shrinkImage(file));
      else if (removePhoto && editing) await api(`/parts/${id}/image`, "DELETE");
    } catch (err) { photoError = err.message; }

    const wasEditing = Boolean(editing);
    const savedName = form.name.trim();
    resetForm();
    if (!wasEditing) setOpenId(id);                  // new product: go straight to adding its tags
    reloadAll();
    setMsg(photoError
      ? { type: "error", text: `"${savedName}" was saved, but the photo failed: ${photoError}. Use Edit to try the photo again.` }
      : { type: "success", text: wasEditing ? `"${savedName}" updated.` : `"${savedName}" added. Now add its RFID tags below.` });
    setBusy(false);
  };

  const remove = async (p) => {
    try {
      await api(`/parts/${p.id}`, "DELETE");
      setMsg({ type: "success", text: `"${p.name}" deleted.` });
      if (openId === p.id) setOpenId(null);
      if (editing === p.id) resetForm();
      reloadAll();
    } catch (err) { setMsg({ type: "error", text: err.message }); }
    setConfirmDel(null);
  };

  // Search: name / category / description, or a tag UID (partial, with or without colons)
  const q = search.trim().toLowerCase();
  const qHex = q.replace(/[^0-9a-f]/g, "");
  const uidHit = (t) => q.length > 0 && qHex.length >= 2 && t.uid.replace(/:/g, "").toLowerCase().includes(qHex) && /^[0-9a-f:\s-]+$/.test(q);
  const shownParts = (parts || []).filter((p) => !q
    || `${p.name} ${p.category} ${p.description || ""}`.toLowerCase().includes(q)
    || (tags || []).some((t) => t.part_id === p.id && uidHit(t)));

  const shownPhoto = filePreview || (editedPart && !removePhoto ? partImage(editedPart) : null);
  const canSave = form.name.trim() && form.price !== "" && Number(form.price) >= 0 && !busy;

  return (
    <>
      <div className="card" ref={formRef}>
        <h2>{editing ? `Edit product #${editing}` : "Add a product"}</h2>
        <form onSubmit={save} className="product-form">
          <div className="pf-fields">
            <input placeholder="Name" value={form.name} onChange={set("name")} maxLength={120} />
            <input placeholder="Category e.g. Bearings" list="category-list" value={form.category} onChange={set("category")} maxLength={40} />
            <datalist id="category-list">{categories.map((c) => <option key={c} value={c} />)}</datalist>
            <input placeholder="Price" type="number" step="0.01" min="0" value={form.price} onChange={set("price")} style={{ width: 130 }} />
            <input placeholder="Description" value={form.description} onChange={set("description")} className="pf-wide" />
          </div>
          <div className="pf-photo">
            <div className="product-photo">
              {shownPhoto ? <img src={shownPhoto} alt="Product preview" /> : <span className="no-photo">No photo</span>}
            </div>
            <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" onChange={pickFile} aria-label="Product photo" />
            {editing && editedPart?.has_image && !file && (
              <label className="muted"><input type="checkbox" checked={removePhoto} onChange={(e) => setRemovePhoto(e.target.checked)} /> Remove the current photo</label>
            )}
            <span className="muted">JPG, PNG or WebP. It is resized automatically.</span>
          </div>
          <div className="pf-actions">
            <button className="btn" type="submit" disabled={!canSave}>{editing ? "Save changes" : "Add product"}</button>
            {editing && <button className="btn secondary" type="button" onClick={resetForm}>Cancel</button>}
          </div>
        </form>
        {msg.text && <p className={msg.type}>{msg.text}</p>}
        {error && <p className="error">{error}</p>}
      </div>

      {openPart && (
        <div ref={panelRef}>
          <StockPanel key={openPart.id} part={openPart} tags={tags} reloadAll={reloadAll} onClose={() => setOpenId(null)} />
        </div>
      )}

      <div className="card">
        <h2>Products ({q ? `${shownParts.length} of ${(parts || []).length}` : (parts || []).length})</h2>
        <div className="search-row">
          <input type="search" className="search-input" placeholder="Search by name, category or tag UID (e.g. 02:60:2D:1F)" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search products" />
          {search && <button className="btn secondary" type="button" onClick={() => setSearch("")}>Clear</button>}
        </div>
        {parts && parts.length === 0 && <p className="muted">No product yet. Add the first one above.</p>}
        {parts && parts.length > 0 && shownParts.length === 0 && <p className="muted">No product or tag matches &quot;{search}&quot;.</p>}
        <div className="product-grid">
          {shownParts.map((p) => (
            <article key={p.id} className={"product-card" + (openId === p.id ? " selected" : "")}>
              <Photo part={p} />
              <div className="product-body">
                <div className="product-title"><h3>{p.name}</h3><span className="badge">{p.category}</span></div>
                <p className="muted product-desc">{p.description || "No description"}</p>
                {q && (tags || []).filter((t) => t.part_id === p.id && uidHit(t)).slice(0, 3).map((t) => (
                  <p key={t.uid} className="uid-hit">Tag <code>{t.uid}</code> - {t.status}, {t.holder}</p>
                ))}
                <div className="product-meta">
                  <b>{Number(p.price).toFixed(2)}</b>
                  <span className={"stock-chip " + (p.in_stock > 0 ? "ok" : "out")}>{p.in_stock > 0 ? `${p.in_stock} in stock` : "Out of stock"}</span>
                </div>
                {confirmDel === p.id ? (
                  <div className="confirm-row">
                    <span>Delete for good?</span>
                    <button className="btn danger" type="button" onClick={() => remove(p)}>Yes, delete</button>
                    <button className="btn secondary" type="button" onClick={() => setConfirmDel(null)}>Keep</button>
                  </div>
                ) : (
                  <div className="product-actions">
                    <button className="btn" type="button" onClick={() => setOpenId(openId === p.id ? null : p.id)}>Stock &amp; tags</button>
                    <button className="btn secondary" type="button" onClick={() => startEdit(p)}>Edit</button>
                    <button className="btn danger" type="button" onClick={() => setConfirmDel(p.id)}>Delete</button>
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      </div>
    </>
  );
}
