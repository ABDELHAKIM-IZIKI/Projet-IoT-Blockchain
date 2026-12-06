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

// ---- product photos ----
// The photo is shrunk in the browser (max 640 px, JPEG) so each one weighs ~30-60 KB in the database.
export async function shrinkImage(file, max = 640) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error("This file is not an image the browser can read (use JPG, PNG or WebP)"); }
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";                       // PNG/WebP transparency becomes white, not black
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not process this image"))), "image/jpeg", 0.85));
}

export async function putImage(partId, blob) {
  const res = await fetch(`/api/parts/${partId}/image`, {
    method: "PUT",
    headers: { "Content-Type": blob.type, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: blob,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

// image_v changes whenever the photo changes, so the browser never shows an old cached photo.
export const partImage = (p) => (p.has_image ? `/api/parts/${p.id}/image?v=${p.image_v}` : null);

// Loads data on demand, on realtime events, and on a slower resilience poll.
export function usePoll(fn, deps = [], ms = 30000) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(async () => {
    try { setData(await fn()); setError(""); } catch (e) { setError(e.message); }
  }, deps);
  useEffect(() => {
    reload();
    const t = setInterval(reload, ms);
    const onRealtimeUpdate = () => reload();
    window.addEventListener("trace:update", onRealtimeUpdate);
    return () => {
      clearInterval(t);
      window.removeEventListener("trace:update", onRealtimeUpdate);
    };
  }, [reload, ms]);
  return { data, error, reload };
}

export const fmt = (d) => new Date(d).toLocaleString();
export const CITIES = ["AGADIR", "MARRAKECH", "CASA", "RABAT"];
