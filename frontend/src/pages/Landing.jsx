import { useEffect, useMemo, useState } from "react";
import { api, partImage } from "../api";

const STEPS = [
  ["1", "Order", "Fill your cart and enter your address and phone."],
  ["2", "Approval", "The factory confirms and reserves your pieces."],
  ["3", "On the road", "A driver scans your pack and takes it to your city."],
  ["4", "Delivered", "The delivery is confirmed and kept in the record."],
];

function Tile({ part, className }) {
  const src = part && partImage(part);
  return (
    <div className={"lp-tile " + className}>
      {src ? <img src={src} alt={part.name} /> : <span className="no-photo">{part ? "No photo" : ""}</span>}
      {part && <div className="lp-tile-label">{part.name} - {Number(part.price).toFixed(2)}</div>}
    </div>
  );
}

// Public home page. Real catalog from /api/public/parts; every "buy" action opens the login form.
export default function Landing({ onLogin }) {
  const [parts, setParts] = useState(null);
  const [category, setCategory] = useState("All");

  useEffect(() => { api("/public/parts").then(setParts).catch(() => setParts([])); }, []);

  const categories = useMemo(() => ["All", ...[...new Set((parts || []).map((p) => p.category))].sort()], [parts]);
  const shown = (parts || []).filter((p) => category === "All" || p.category === category);
  const withPhoto = (parts || []).filter((p) => p.has_image);
  const hero = [...withPhoto, ...(parts || []).filter((p) => !p.has_image)].slice(0, 3);
  const go = (id) => (e) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: "smooth" }); };

  return (
    <div className="lp">
      <header className="lp-nav">
        <div className="lp-brand"><span className="brand-mark">T</span><b>Trace</b></div>
        <nav>
          <a href="#parts" onClick={go("parts")}>Parts</a>
          <a href="#delivery" onClick={go("delivery")}>Delivery</a>
          <button type="button" className="lp-link" onClick={onLogin}>Log in</button>
          <button type="button" className="lp-dark" onClick={onLogin}>My cart</button>
        </nav>
      </header>

      <section className="lp-hero">
        <div className="lp-hero-text">
          <p className="lp-eyebrow">Industrial parts, tracked</p>
          <h1>Order the part. <mark>Follow it</mark> to your door.</h1>
          <p className="lp-lead">Pick your parts, fill your cart and give your delivery address. Every step of the trip is recorded, so you always know where your order is.</p>
          <div className="lp-cta">
            <button type="button" className="lp-dark big" onClick={go("parts")}>Shop parts</button>
            <button type="button" className="lp-outline big" onClick={onLogin}>Log in</button>
          </div>
        </div>
        <div className="lp-mosaic">
          <Tile part={hero[0]} className="tall" />
          <Tile part={hero[1]} className="" />
          <Tile part={hero[2]} className="" />
        </div>
      </section>

      <section id="parts" className="lp-parts">
        <div className="lp-parts-head">
          <h2>Parts in the shop</h2>
          {categories.length > 2 && (
            <div className="chips" role="group" aria-label="Filter by category">
              {categories.map((c) => <button key={c} type="button" className={"chip" + (c === category ? " active" : "")} aria-pressed={c === category} onClick={() => setCategory(c)}>{c}</button>)}
            </div>
          )}
        </div>
        {parts && parts.length === 0 && <p className="muted">The catalog is empty for now.</p>}
        <div className="lp-grid">
          {shown.map((p) => {
            const src = partImage(p);
            return (
              <article key={p.id} className="lp-card">
                {src ? <img src={src} alt={p.name} loading="lazy" /> : <div className="lp-card-noimg">No photo</div>}
                <div className="lp-card-body">
                  <div className="lp-card-title"><h3>{p.name}</h3><span className="badge">{p.category}</span></div>
                  <p className="muted">{p.description || "No description"}</p>
                  <div className="lp-card-meta"><b>{Number(p.price).toFixed(2)}</b><span className={"stock-chip " + (p.available ? "ok" : "out")}>{p.available ? "In stock" : "Out of stock"}</span></div>
                  <button type="button" className="lp-teal" onClick={onLogin}>Add to cart</button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section id="delivery" className="lp-steps">
        <h2>From your cart to your door</h2>
        <div className="lp-steps-grid">
          {STEPS.map(([n, title, text]) => <div key={n}><span className="lp-step-n">{n}</span><h3>{title}</h3><p>{text}</p></div>)}
        </div>
      </section>

      <section className="lp-band">
        <div><h2>Ready to place your first order?</h2><p>Log in and start filling your cart.</p></div>
        <button type="button" className="lp-lime" onClick={onLogin}>Log in to Trace</button>
      </section>

      <footer className="lp-footer"><span>Trace - industrial parts traceability</span><span>RFID, signed scans and a tamper-proof history</span></footer>
    </div>
  );
}
