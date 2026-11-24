import { useEffect, useState } from "react";
import { api, setToken } from "./api";
import Login from "./pages/Login.jsx";
import Catalog from "./pages/Catalog.jsx";
import Orders from "./pages/Orders.jsx";
import Packs from "./pages/Packs.jsx";
import Tags from "./pages/Tags.jsx";
import Chain from "./pages/Chain.jsx";
import Parts from "./pages/Parts.jsx";
import Users from "./pages/Users.jsx";

const NAV = {
  client: [["catalog", "New order"], ["orders", "My orders & tracking"]],
  usine: [["orders", "Orders"], ["tags", "Tags"], ["chain", "Blockchain"]],
  transport: [["packs", "Packs"]],
  admin: [["orders", "Orders"], ["tags", "Tags"], ["chain", "Blockchain"], ["packs", "Transport"], ["parts", "Parts"], ["users", "Users"]],
};

export default function App() {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);
  const [page, setPage] = useState(null);

  useEffect(() => {
    api("/me").then(setUser).catch(() => setToken(null)).finally(() => setReady(true));
  }, []);

  if (!ready) return <p style={{ padding: 20 }}>Loading...</p>;
  if (!user) return <Login onLogin={setUser} />;

  const nav = NAV[user.role];
  const current = page || nav[0][0];
  const logout = () => { setToken(null); setUser(null); setPage(null); };

  const pages = {
    catalog: <Catalog onDone={() => setPage("orders")} />,
    orders: <Orders user={user} />,
    packs: <Packs />,
    tags: <Tags user={user} />,
    chain: <Chain />,
    parts: <Parts />,
    users: <Users me={user} />,
  };

  return (
    <>
      <header>
        <h1>Trace</h1>
        <nav>
          {nav.map(([key, label]) => (
            <button key={key} className={key === current ? "active" : ""} onClick={() => setPage(key)}>{label}</button>
          ))}
        </nav>
        <span>{user.full_name || user.username} ({user.role}{user.city ? " " + user.city : ""})</span>
        <button onClick={logout}>Logout</button>
      </header>
      <main>{pages[current]}</main>
    </>
  );
}
