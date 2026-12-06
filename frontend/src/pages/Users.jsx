import { useState } from "react";
import { api, usePoll, CITIES } from "../api";

export default function Users({ me }) {
  const { data: users, error, reload } = usePoll(() => api("/users"), [], 15000);
  const [f, setF] = useState({ username: "", password: "", full_name: "", role: "client", city: CITIES[0] });
  const [msg, setMsg] = useState("");
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const add = async (e) => {
    e.preventDefault();
    try { await api("/users", "POST", f); setF({ ...f, username: "", password: "", full_name: "" }); setMsg(""); reload(); }
    catch (err) { setMsg(err.message); }
  };
  const del = async (id) => {
    try { await api("/users/" + id, "DELETE"); setMsg(""); reload(); } catch (err) { setMsg(err.message); }
  };

  return (
    <div className="card">
      <h2>Users</h2>
      <form className="form-row" onSubmit={add}>
        <input placeholder="Username" value={f.username} onChange={set("username")} />
        <input placeholder="Password (min 6)" type="password" value={f.password} onChange={set("password")} />
        <input placeholder="Full name" value={f.full_name} onChange={set("full_name")} />
        <select value={f.role} onChange={set("role")}>
          <option value="client">client</option><option value="usine">usine</option>
          <option value="usine_technicien">usine_technicien</option>
          <option value="transport">transport</option><option value="admin">admin</option>
        </select>
        {f.role === "transport" && <select value={f.city} onChange={set("city")}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select>}
        <button className="btn" type="submit" disabled={!f.username || f.password.length < 6}>Create</button>
      </form>
      {(error || msg) && <p className="error">{error || msg}</p>}
      <table>
        <thead><tr><th>#</th><th>Username</th><th>Name</th><th>Role</th><th>City</th><th></th></tr></thead>
        <tbody>
          {(users || []).map((u) => (
            <tr key={u.id}><td>{u.id}</td><td>{u.username}</td><td>{u.full_name}</td><td>{u.role}</td><td>{u.city || "-"}</td>
              <td>{u.id !== me.id && <button className="btn danger" onClick={() => del(u.id)}>Delete</button>}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
