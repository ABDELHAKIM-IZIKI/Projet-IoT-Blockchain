import { useState } from "react";
import { api, setToken } from "../api";

export default function Login({ onLogin, onBack }) {
  const [register, setRegister] = useState(false);
  const [f, setF] = useState({ username: "", password: "", full_name: "" });
  const [error, setError] = useState("");
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    try {
      const r = await api(register ? "/auth/register" : "/auth/login", "POST", f);
      setToken(r.token);
      onLogin(r.user);
    } catch (err) { setError(err.message); }
  };

  return (
    <div className="card login">
      <h2>{register ? "Create client account" : "Sign in"}</h2>
      <form onSubmit={submit}>
        {register && <input placeholder="Full name / company" value={f.full_name} onChange={set("full_name")} />}
        <input placeholder="Username" value={f.username} onChange={set("username")} />
        <input type="password" placeholder="Password (min 6)" value={f.password} onChange={set("password")} />
        <button className="btn" type="submit">{register ? "Register" : "Login"}</button>
        <button className="btn secondary" type="button" onClick={() => { setRegister(!register); setError(""); }}>
          {register ? "Back to login" : "I am a client: register"}
        </button>
      </form>
      {error && <p className="error">{error}</p>}
      {onBack && <p><button type="button" className="link-btn back-link" onClick={onBack}>Back to the home page</button></p>}
    </div>
  );
}
