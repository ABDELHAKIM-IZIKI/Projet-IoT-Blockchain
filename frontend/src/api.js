import { useCallback, useEffect, useState } from "react";

let token = localStorage.getItem("token");

export function setToken(t) {
  token = t;
  if (t) localStorage.setItem("token", t);
  else localStorage.removeItem("token");
}

export async function api(path, method = "GET", body) {
  const res = await fetch("/api" + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

// Loads data and refreshes it every `ms` (used for live tracking)
export function usePoll(fn, deps = [], ms = 5000) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(async () => {
    try { setData(await fn()); setError(""); } catch (e) { setError(e.message); }
  }, deps);
  useEffect(() => {
    reload();
    const t = setInterval(reload, ms);
    return () => clearInterval(t);
  }, [reload, ms]);
  return { data, error, reload };
}

export const fmt = (d) => new Date(d).toLocaleString();
export const CITIES = ["AGADIR", "MARRAKECH", "CASA", "RABAT"];
