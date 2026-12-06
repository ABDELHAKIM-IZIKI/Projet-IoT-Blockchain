import { useEffect, useState } from "react";
import { api, setToken } from "./api";
import Login from "./pages/Login.jsx";
import Landing from "./pages/Landing.jsx";
import Catalog from "./pages/Catalog.jsx";
import Orders from "./pages/Orders.jsx";
import Packs from "./pages/Packs.jsx";
import Tags from "./pages/Tags.jsx";
import Chain from "./pages/Chain.jsx";
import Products from "./pages/Products.jsx";
import Users from "./pages/Users.jsx";
import Maintenance from "./pages/Maintenance.jsx";

const NAV = {
  client: [["catalog", "New order"], ["orders", "My orders & tracking"]],
  usine: [["orders", "Orders"], ["products", "Products"], ["tags", "Tags"], ["chain", "Blockchain"]],
  usine_technicien: [["maintenance", "Maintenance"]],
  transport: [["packs", "Packs"]],
  admin: [["orders", "Orders"], ["products", "Products"], ["tags", "Tags"], ["chain", "Blockchain"], ["packs", "Transport"], ["users", "Users"]],
};

export default function App() {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);
  const [page, setPage] = useState(null);
  const [showLogin, setShowLogin] = useState(false);   // visitors see the landing page first

  useEffect(() => {
    api("/me").then(setUser).catch(() => setToken(null)).finally(() => setReady(true));
  }, []);

  useEffect(() => {
    if (!user) return undefined;
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(`${protocol}//${window.location.host}/api/live`);
    socket.addEventListener("open", () => socket.send(JSON.stringify({ type: "auth", token: localStorage.getItem("token") })));
    socket.addEventListener("message", (event) => {
      try {
        if (JSON.parse(event.data).type === "trace:update") window.dispatchEvent(new Event("trace:update"));
      } catch { /* Ignore malformed realtime messages. */ }
    });
    return () => socket.close();
  }, [user]);

  if (!ready) return <div className="loading-screen"><div className="brand-mark">T</div><p>Preparing your workspace…</p></div>;
  if (!user && !showLogin) return <Landing onLogin={() => setShowLogin(true)} />;
  if (!user) return <Login onLogin={setUser} onBack={() => setShowLogin(false)} />;

  const nav = NAV[user.role];
  const current = page || nav[0][0];
  const logout = () => { setToken(null); setUser(null); setPage(null); setShowLogin(false); };
  const currentLabel = nav.find(([key]) => key === current)?.[1] || "Workspace";

  const pages = {
    catalog: <Catalog onDone={() => setPage("orders")} />,
    orders: <Orders user={user} />,
    packs: <Packs />,
    tags: <Tags user={user} />,
    chain: <Chain />,
    products: <Products />,
    users: <Users me={user} />,
    maintenance: <Maintenance />,
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">T</span><span><b>Trace</b><small>chain of custody</small></span></div>
        <div className="workspace-label">Workspace</div>
        <nav className="side-nav" aria-label="Main navigation">
          {nav.map(([key, label]) => (
            <button key={key} className={key === current ? "active" : ""} onClick={() => setPage(key)}>
              <span className={`nav-dot nav-${key}`} aria-hidden="true" />{label}
            </button>
          ))}
        </nav>
        <div className="sidebar-footer"><span className="live-dot" /> Systems operational</div>
      </aside>
      <div className="app-main">
        <header className="topbar">
          <div><p className="eyebrow">Trace / {user.role}</p><h1>{currentLabel}</h1></div>
          <div className="profile"><span className="avatar">{(user.full_name || user.username).slice(0, 1).toUpperCase()}</span><span><b>{user.full_name || user.username}</b><small>{user.city || "Trace account"}</small></span><button className="logout" onClick={logout}>Log out</button></div>
        </header>
        <main className="page-content">{pages[current]}</main>
      </div>
    </div>
  );
}
