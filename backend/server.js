require("dotenv").config();
const http = require("http");
const express = require("express");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const { WebSocketServer, WebSocket } = require("ws");
const pool = require("./db");
const { auth, requireRole, signToken, verifyToken, httpError } = require("./auth");

const app = express();
app.disable("x-powered-by");
const allowedOrigins = (process.env.CORS_ORIGIN || "http://localhost:5173,http://127.0.0.1:5173")
  .split(",").map((origin) => origin.trim()).filter(Boolean);
app.use(cors({ origin: allowedOrigins }));
app.use(express.json({ limit: "100kb" }));
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  next();
});

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const STAFF = ["usine", "admin"];
const publicUser = (u) => ({ id: u.id, username: u.username, full_name: u.full_name, role: u.role, city: u.city });
const emitRealtime = (type, data = {}) => pool.query("SELECT pg_notify('trace_events', $1)", [JSON.stringify({ type, ...data })]).catch((err) => console.error("Realtime event error:", err.message));

// ---- product photos + tag UID helpers ----
const rawImage = express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: "600kb" });
const cleanCategory = (c) => String(c ?? "").trim().replace(/\s+/g, " ").slice(0, 40) || "General";
function partId(req) {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) throw httpError(404, "Product not found");
  return id;
}
function checkPrice(price) {
  const n = Number(price);
  if (price === undefined || price === null || price === "" || !Number.isFinite(n) || n < 0) throw httpError(400, "Price must be a number >= 0");
  return n;
}
// Real file type from the first bytes (the Content-Type header alone can be faked).
function imageType(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length > 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}
// "02 60 2d 1f", "02-60-2D-1F" or "02602D1F" -> "02:60:2D:1F" (the format the ESP32 sends)
function normalizeUid(raw) {
  const hex = String(raw ?? "").replace(/[\s:\-]/g, "").toUpperCase();
  if (!/^([0-9A-F]{2}){4,10}$/.test(hex)) throw httpError(400, "Invalid tag UID (expected hex bytes like 02:60:2D:1F)");
  return hex.match(/../g).join(":");
}

app.get("/health", (_req, res) => res.json({ ok: true, service: "trace-api" }));

const internalKey = process.env.INTERNAL_KEY || (process.env.NODE_ENV === "production" ? null : "change-me-internal-key");
if (!internalKey) throw new Error("INTERNAL_KEY must be configured in production");

// ================= AUTH =================
app.post("/api/auth/login", wrap(async (req, res) => {
  const { username, password } = req.body || {};
  const { rows } = await pool.query("SELECT * FROM users WHERE username = $1", [username]);
  const u = rows[0];
  if (!u || !(await bcrypt.compare(password || "", u.password_hash))) throw httpError(401, "Invalid credentials");
  res.json({ token: signToken(u), user: publicUser(u) });
}));

// self-registration: always a CLIENT
app.post("/api/auth/register", wrap(async (req, res) => {
  const { username, password, full_name } = req.body || {};
  if (!username || !password || password.length < 6) throw httpError(400, "Username and password (min 6) required");
  const hash = await bcrypt.hash(password, 10);
  const { rows } = await pool.query(
    "INSERT INTO users (username, password_hash, full_name, role) VALUES ($1,$2,$3,'client') RETURNING *",
    [username, hash, full_name || ""]
  );
  res.status(201).json({ token: signToken(rows[0]), user: publicUser(rows[0]) });
}));

app.get("/api/me", auth, wrap(async (req, res) => {
  const { rows } = await pool.query("SELECT * FROM users WHERE id = $1", [req.user.id]);
  if (!rows[0]) throw httpError(401, "User no longer exists");
  res.json(publicUser(rows[0]));
}));

// ================= USERS (admin) =================
app.get("/api/users", auth, requireRole("admin"), wrap(async (req, res) => {
  const { rows } = await pool.query("SELECT id, username, full_name, role, city, created_at FROM users ORDER BY id");
  res.json(rows);
}));

app.post("/api/users", auth, requireRole("admin"), wrap(async (req, res) => {
  const { username, password, full_name, role, city } = req.body || {};
  if (!username || !password || password.length < 6) throw httpError(400, "Username and password (min 6) required");
  if (!["admin", "usine", "usine_technicien", "transport", "client"].includes(role)) throw httpError(400, "Invalid role");
  if (role === "transport" && !city) throw httpError(400, "City required for transport users");
  const hash = await bcrypt.hash(password, 10);
  const { rows } = await pool.query(
    "INSERT INTO users (username, password_hash, full_name, role, city) VALUES ($1,$2,$3,$4,$5) RETURNING id",
    [username, hash, full_name || "", role, role === "transport" ? city.toUpperCase() : null]
  );
  res.status(201).json(rows[0]);
}));

app.delete("/api/users/:id", auth, requireRole("admin"), wrap(async (req, res) => {
  if (Number(req.params.id) === req.user.id) throw httpError(400, "You cannot delete yourself");
  await pool.query("DELETE FROM users WHERE id = $1", [req.params.id]);
  res.json({ ok: true });
}));

// ================= PARTS (catalog) =================
// usine and admin manage the catalog; every logged-in role can read it.
// "In stock" is never typed by hand: it is the number of working tags held by the factory stock
// and not reserved for an order (so it always matches the physical RFID tags).
app.get("/api/parts", auth, wrap(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT p.id, p.name, p.description, p.price, p.category,
            (p.image IS NOT NULL) AS has_image,
            CASE WHEN p.image IS NULL THEN NULL ELSE substr(md5(p.image), 1, 10) END AS image_v,
            (SELECT count(*) FROM tags t WHERE t.part_id = p.id AND t.order_id IS NULL
                  AND t.holder = 'USINE_STOCK' AND t.status = 'FONCTION')::int AS in_stock
     FROM parts p ORDER BY p.id`
  );
  res.json(rows);
}));

// Landing page (visitors who are not logged in): read-only catalog, no exact stock numbers.
app.get("/api/public/parts", wrap(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT p.id, p.name, p.description, p.price, p.category,
            (p.image IS NOT NULL) AS has_image,
            CASE WHEN p.image IS NULL THEN NULL ELSE substr(md5(p.image), 1, 10) END AS image_v,
            EXISTS (SELECT 1 FROM tags t WHERE t.part_id = p.id AND t.order_id IS NULL
                    AND t.holder = 'USINE_STOCK' AND t.status = 'FONCTION') AS available
     FROM parts p ORDER BY p.id`
  );
  res.json(rows);
}));

// Public on purpose: an <img> tag cannot send the login token, and product photos are not sensitive.
app.get("/api/parts/:id/image", wrap(async (req, res) => {
  const { rows } = await pool.query("SELECT image, image_type FROM parts WHERE id = $1", [partId(req)]);
  if (!rows[0] || !rows[0].image) throw httpError(404, "No image");
  res.set({ "Content-Type": rows[0].image_type || "image/jpeg", "Cache-Control": "public, max-age=86400" });
  res.send(rows[0].image);
}));

app.post("/api/parts", auth, requireRole(...STAFF), wrap(async (req, res) => {
  const { name, description, price, category } = req.body || {};
  if (!name || !String(name).trim()) throw httpError(400, "Name is required");
  const p = checkPrice(price);
  try {
    const { rows } = await pool.query(
      "INSERT INTO parts (name, description, price, category) VALUES ($1,$2,$3,$4) RETURNING id, name, description, price, category",
      [String(name).trim(), description || "", p, cleanCategory(category)]);
    emitRealtime("part.updated", { id: rows[0].id });
    res.status(201).json(rows[0]);
  } catch (e) {
    if (e.code === "23505") throw httpError(409, "A product with this name already exists");
    throw e;
  }
}));

app.put("/api/parts/:id", auth, requireRole(...STAFF), wrap(async (req, res) => {
  const { name, description, price, category } = req.body || {};
  if (!name || !String(name).trim()) throw httpError(400, "Name is required");
  const p = checkPrice(price);
  try {
    const { rows } = await pool.query(
      "UPDATE parts SET name=$1, description=$2, price=$3, category=$4 WHERE id=$5 RETURNING id, name, description, price, category",
      [String(name).trim(), description || "", p, cleanCategory(category), partId(req)]);
    if (!rows[0]) throw httpError(404, "Product not found");
    emitRealtime("part.updated", { id: rows[0].id });
    res.json(rows[0]);
  } catch (e) {
    if (e.code === "23505") throw httpError(409, "A product with this name already exists");
    throw e;
  }
}));

// Tags and orders keep a reference to their product (and tags have history on the blockchain),
// so a product that is in use cannot be deleted.
app.delete("/api/parts/:id", auth, requireRole(...STAFF), wrap(async (req, res) => {
  const id = partId(req);
  const { rows } = await pool.query(
    `SELECT (SELECT count(*) FROM tags WHERE part_id = $1)::int AS tags,
            (SELECT count(*) FROM order_items WHERE part_id = $1)::int AS order_lines`, [id]);
  const { tags, order_lines } = rows[0];
  if (tags || order_lines) {
    throw httpError(409, `This product cannot be deleted: it has ${tags} tag(s) and ${order_lines} order line(s). Its history must stay on the blockchain.`);
  }
  const r = await pool.query("DELETE FROM parts WHERE id = $1", [id]);
  if (!r.rowCount) throw httpError(404, "Product not found");
  emitRealtime("part.updated", { id });
  res.json({ ok: true });
}));

app.put("/api/parts/:id/image", auth, requireRole(...STAFF), rawImage, wrap(async (req, res) => {
  const id = partId(req);
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw httpError(400, "Send a JPG, PNG or WebP image");
  const type = imageType(req.body);
  if (!type) throw httpError(400, "This file is not a valid JPG, PNG or WebP image");
  const r = await pool.query("UPDATE parts SET image = $1, image_type = $2 WHERE id = $3", [req.body, type, id]);
  if (!r.rowCount) throw httpError(404, "Product not found");
  emitRealtime("part.updated", { id });
  res.json({ ok: true });
}));

app.delete("/api/parts/:id/image", auth, requireRole(...STAFF), wrap(async (req, res) => {
  const id = partId(req);
  const r = await pool.query("UPDATE parts SET image = NULL, image_type = NULL WHERE id = $1", [id]);
  if (!r.rowCount) throw httpError(404, "Product not found");
  emitRealtime("part.updated", { id });
  res.json({ ok: true });
}));

// ================= TAGS =================
app.get("/api/tags", auth, requireRole(...STAFF), wrap(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT t.uid, t.name, t.status, t.holder, t.order_id, t.part_id, p.name AS part_name
     FROM tags t LEFT JOIN parts p ON p.id = t.part_id ORDER BY t.created_at, t.uid`);
  res.json(rows);
}));

app.post("/api/tags", auth, requireRole(...STAFF), wrap(async (req, res) => {
  const { uid, part_id, name } = req.body || {};
  if (!uid || !part_id) throw httpError(400, "uid and part_id required");
  const cleanUid = normalizeUid(uid);
  let tagName = name;
  if (!tagName) {
    const p = (await pool.query("SELECT name FROM parts WHERE id = $1", [part_id])).rows[0];
    if (!p) throw httpError(400, "Unknown part");
    tagName = p.name;
  }
  try {
    await pool.query("INSERT INTO tags (uid, part_id, name) VALUES ($1,$2,$3)", [cleanUid, part_id, tagName]);
  } catch (e) {
    if (e.code === "23505") throw httpError(409, `Tag ${cleanUid} is already registered`);
    if (e.code === "23503") throw httpError(400, "Unknown part");
    throw e;
  }
  emitRealtime("tag.created", { uid: cleanUid });
  res.status(201).json({ uid: cleanUid });
}));

app.get("/api/tags/:uid/history", auth, requireRole("admin", "usine", "transport"), wrap(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, type, from_party, to_party, esp_id, price, block_idx, created_at
     FROM transactions_index WHERE uid = $1 ORDER BY id`, [req.params.uid]);
  res.json(rows);
}));

// status change goes through the Python service so it is written on the blockchain
app.post("/api/tags/:uid/status", auth, requireRole(...STAFF), wrap(async (req, res) => {
  const cur = await pool.query("SELECT holder FROM tags WHERE uid = $1", [req.params.uid]);
  if (!cur.rows[0]) throw httpError(404, "Tag not found");
  if (cur.rows[0].holder === "CLIENT") throw httpError(409, "Delivered to the client: the status can no longer be changed");
  const base = process.env.BLOCKCHAIN_URL || "http://127.0.0.1:8000";
  const r = await fetch(`${base}/internal/status`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Internal-Key": internalKey },
    body: JSON.stringify({ uid: req.params.uid, status: req.body.status, by: req.user.username }),
  }).catch(() => { throw httpError(502, "Blockchain service unreachable"); });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw httpError(r.status === 401 ? 502 : r.status, data.detail || "Blockchain service error");
  res.json({ ok: true });
}));

// ================= MAINTENANCE (usine_technicien) =================
// The technician only sees tags that are EN_MAINTENANCE and can close the repair:
// FONCTION (repaired) or PAS_FONCTION (cannot be repaired). The change goes through the blockchain service.
app.get("/api/maintenance", auth, requireRole("usine_technicien"), wrap(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT t.uid, t.name, t.holder, p.name AS part_name, p.category
     FROM tags t LEFT JOIN parts p ON p.id = t.part_id
     WHERE t.status = 'EN_MAINTENANCE' ORDER BY t.created_at, t.uid`);
  res.json(rows);
}));

app.post("/api/maintenance/:uid/repair", auth, requireRole("usine_technicien"), wrap(async (req, res) => {
  const status = req.body?.status;
  if (!["FONCTION", "PAS_FONCTION"].includes(status)) throw httpError(400, "Status must be FONCTION or PAS_FONCTION");
  const { rows } = await pool.query("SELECT status FROM tags WHERE uid = $1", [req.params.uid]);
  if (!rows[0]) throw httpError(404, "Tag not found");
  if (rows[0].status !== "EN_MAINTENANCE") throw httpError(409, "This tag is not in maintenance");
  if ((await pool.query("SELECT 1 FROM tags WHERE uid = $1 AND holder = 'CLIENT'", [req.params.uid])).rowCount) throw httpError(409, "Delivered to the client: the status can no longer be changed");
  const base = process.env.BLOCKCHAIN_URL || "http://127.0.0.1:8000";
  const r = await fetch(`${base}/internal/status`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Internal-Key": internalKey },
    body: JSON.stringify({ uid: req.params.uid, status, by: req.user.username }),
  }).catch(() => { throw httpError(502, "Blockchain service unreachable"); });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw httpError(r.status === 401 ? 502 : r.status, data.detail || "Blockchain service error");
  res.json({ ok: true });
}));

// ================= ORDERS =================
async function loadOrder(req, id) {
  const { rows } = await pool.query(
    `SELECT o.*, u.full_name AS client_name, u.username AS client_username
     FROM orders o JOIN users u ON u.id = o.client_id WHERE o.id = $1`, [id]);
  const o = rows[0];
  if (!o) throw httpError(404, "Order not found");
  if (req.user.role === "client" && o.client_id !== req.user.id) throw httpError(403, "Forbidden");
  return o;
}

app.get("/api/orders", auth, requireRole("client", ...STAFF), wrap(async (req, res) => {
  const own = req.user.role === "client";
  const { rows } = await pool.query(
    `SELECT o.*, u.full_name AS client_name,
            (SELECT COALESCE(SUM(quantity),0)::int FROM order_items WHERE order_id = o.id) AS total_items,
            (SELECT COALESCE(string_agg(p.name, ', ' ORDER BY p.name), '') FROM order_items oi JOIN parts p ON p.id = oi.part_id WHERE oi.order_id = o.id) AS products
            ${own ? "" : ", (SELECT COALESCE(string_agg(t.uid, ' '), '') FROM tags t WHERE t.order_id = o.id) AS tag_uids"}
     FROM orders o JOIN users u ON u.id = o.client_id
     ${own ? "WHERE o.client_id = $1" : ""} ORDER BY o.id DESC`,
    own ? [req.user.id] : []);
  res.json(rows);
}));

app.post("/api/orders", auth, requireRole("client"), wrap(async (req, res) => {
  const { delivery_city, items, note } = req.body || {};
  if (!delivery_city || !Array.isArray(items) || !items.length) throw httpError(400, "delivery_city and items required");
  const address = String(req.body.delivery_address || "").trim();
  const phone = String(req.body.phone || "").trim();
  if (address.length < 5 || address.length > 300) throw httpError(400, "Delivery address required (5 to 300 characters)");
  if (!/^[+0-9 ()./-]{6,20}$/.test(phone)) throw httpError(400, "A valid phone number is required");
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const o = await c.query(
      "INSERT INTO orders (client_id, delivery_city, delivery_address, phone, note) VALUES ($1,$2,$3,$4,$5) RETURNING id",
      [req.user.id, delivery_city.toUpperCase(), address, phone, note || ""]);
    for (const it of items) {
      const q = Number(it.quantity);
      if (!Number.isInteger(q) || q < 1) throw httpError(400, "Invalid quantity");
      await c.query("INSERT INTO order_items (order_id, part_id, quantity) VALUES ($1,$2,$3)", [o.rows[0].id, it.part_id, q]);
    }
    await c.query("COMMIT");
    emitRealtime("order.created", { id: o.rows[0].id });
    res.status(201).json({ id: o.rows[0].id });
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}));

// detail + tracking (tags and their blockchain events)
app.get("/api/orders/:id", auth, requireRole("client", ...STAFF), wrap(async (req, res) => {
  const order = await loadOrder(req, req.params.id);
  const items = (await pool.query(
    `SELECT oi.part_id, p.name, p.price, oi.quantity
     FROM order_items oi JOIN parts p ON p.id = oi.part_id WHERE oi.order_id = $1 ORDER BY oi.id`, [order.id])).rows;
  const tags = (await pool.query(
    "SELECT uid, name, status, holder FROM tags WHERE order_id = $1 ORDER BY uid", [order.id])).rows;
  const events = tags.length ? (await pool.query(
    `SELECT id, uid, type, from_party, to_party, esp_id, block_idx, created_at
     FROM transactions_index WHERE uid = ANY($1) AND created_at >= $2 ORDER BY id`,
    [tags.map((t) => t.uid), order.created_at])).rows : [];
  res.json({ order, items, tags, events });
}));

// approve = reserve tags from the factory stock (one tag per piece)
app.post("/api/orders/:id/approve", auth, requireRole(...STAFF), wrap(async (req, res) => {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const o = (await c.query("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [req.params.id])).rows[0];
    if (!o) throw httpError(404, "Order not found");
    if (o.status !== "PENDING") throw httpError(400, "Order is not pending");
    const items = (await c.query("SELECT part_id, quantity FROM order_items WHERE order_id = $1", [o.id])).rows;
    for (const it of items) {
      const free = await c.query(
        `SELECT uid FROM tags WHERE part_id = $1 AND order_id IS NULL AND holder = 'USINE_STOCK' AND status = 'FONCTION'
         ORDER BY created_at, uid LIMIT $2 FOR UPDATE SKIP LOCKED`, [it.part_id, it.quantity]);
      if (free.rows.length < it.quantity) throw httpError(409, `Not enough working tags in stock for part #${it.part_id}`);
      await c.query("UPDATE tags SET order_id = $1 WHERE uid = ANY($2)", [o.id, free.rows.map((r) => r.uid)]);
    }
    await c.query("UPDATE orders SET status = 'APPROVED', updated_at = now() WHERE id = $1", [o.id]);
    await c.query("COMMIT");
    emitRealtime("order.updated", { id: o.id, status: "APPROVED" });
    res.json({ ok: true });
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}));

app.post("/api/orders/:id/reject", auth, requireRole(...STAFF), wrap(async (req, res) => {
  const r = await pool.query(
    "UPDATE orders SET status='REJECTED', updated_at=now() WHERE id=$1 AND status='PENDING' RETURNING id", [req.params.id]);
  if (!r.rowCount) throw httpError(400, "Order not found or not pending");
  emitRealtime("order.updated", { id: req.params.id, status: "REJECTED" });
  res.json({ ok: true });
}));

app.post("/api/orders/:id/cancel", auth, requireRole("client"), wrap(async (req, res) => {
  const r = await pool.query(
    "UPDATE orders SET status='CANCELLED', updated_at=now() WHERE id=$1 AND client_id=$2 AND status='PENDING' RETURNING id",
    [req.params.id, req.user.id]);
  if (!r.rowCount) throw httpError(400, "Only your pending orders can be cancelled");
  emitRealtime("order.updated", { id: req.params.id, status: "CANCELLED" });
  res.json({ ok: true });
}));

// ================= TRANSPORT: packs =================
// A "pack" = the tags of one order currently held by this transport.
app.get("/api/transport/packs", auth, requireRole("transport", "admin"), wrap(async (req, res) => {
  const isAdmin = req.user.role === "admin";
  const holder = "TRANSPORT_" + String(req.user.city || "").toUpperCase();
  const { rows } = await pool.query(
    `SELECT o.id AS order_id, o.delivery_city, o.delivery_address, o.phone, o.status AS order_status, u.full_name AS client_name,
            t.uid, t.name, t.status, t.holder
     FROM tags t JOIN orders o ON o.id = t.order_id JOIN users u ON u.id = o.client_id
     WHERE ${isAdmin ? "t.holder LIKE 'TRANSPORT\\_%'" : "t.holder = $1"}
     ORDER BY o.id, t.uid`,
    isAdmin ? [] : [holder]);
  const packs = {};
  for (const r of rows) {
    const key = `${r.order_id}|${r.holder}`;
    packs[key] ??= { order_id: r.order_id, holder: r.holder, delivery_city: r.delivery_city,
                     delivery_address: r.delivery_address, phone: r.phone,
                     order_status: r.order_status, client_name: r.client_name, tags: [] };
    packs[key].tags.push({ uid: r.uid, name: r.name, status: r.status });
  }
  res.json(Object.values(packs));
}));

// ================= BLOCKCHAIN =================
app.get("/api/blocks", auth, requireRole(...STAFF), wrap(async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 20, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  const { rows } = await pool.query(
    `SELECT idx, ts, hash, previous_hash, jsonb_array_length(transactions)::int AS tx_count
     FROM blocks ORDER BY idx DESC LIMIT $1 OFFSET $2`, [limit, offset]);
  res.json(rows);
}));

app.get("/api/blocks/:idx", auth, requireRole(...STAFF), wrap(async (req, res) => {
  const { rows } = await pool.query("SELECT * FROM blocks WHERE idx = $1", [req.params.idx]);
  if (!rows[0]) throw httpError(404, "Block not found");
  res.json(rows[0]);
}));

// All transactions of one tag (or of every tag matching a partial UID), newest first.
// block_idx = null means the transaction is still waiting for the next block.
app.get("/api/blockchain/transactions", auth, requireRole(...STAFF), wrap(async (req, res) => {
  const hex = String(req.query.uid || "").toUpperCase().replace(/[^0-9A-F]/g, "");
  if (hex.length < 2) throw httpError(400, "Type at least 2 characters of the UID");
  const { rows } = await pool.query(
    `SELECT i.id, i.uid, i.type, i.from_party, i.to_party, i.esp_id, i.price, i.block_idx, i.created_at,
            i.tx->>'tag_status' AS tag_status, t.name AS tag_name
     FROM transactions_index i LEFT JOIN tags t ON t.uid = i.uid
     WHERE replace(i.uid, ':', '') LIKE $1 ORDER BY i.id DESC LIMIT 200`, ["%" + hex + "%"]);
  res.json(rows);
}));

app.get("/api/blockchain/pending", auth, requireRole(...STAFF), wrap(async (req, res) => {
  const { rows } = await pool.query("SELECT count(*)::int AS pending FROM transactions_index WHERE block_idx IS NULL");
  res.json({ pending: rows[0].pending, blockSize: Number(process.env.BLOCK_SIZE) || 5 });
}));

app.get("/api/blockchain/verify", auth, requireRole(...STAFF), wrap(async (req, res) => {
  const base = process.env.BLOCKCHAIN_URL || "http://127.0.0.1:8000";
  const r = await fetch(`${base}/verify`, {
    headers: { "X-Internal-Key": internalKey },
  }).catch(() => { throw httpError(502, "Blockchain service unreachable"); });
  if (!r.ok) throw httpError(502, "Blockchain service error");
  res.json(await r.json());
}));

// ================= ERRORS =================
app.use((err, req, res, next) => {
  const pgMap = { "23505": [409, "Already exists"], "23503": [400, "Invalid reference or item in use"], "23514": [400, "Invalid value"] };
  const [status, message] = err.status ? [err.status, err.message] : pgMap[err.code] || [500, "Server error"];
  if (status === 500) console.error(err);
  res.status(status).json({ error: message });
});
app.use((_req, res) => res.status(404).json({ error: "Route not found" }));

// ================= REALTIME =================
function configureRealtime(server) {
  const clients = new Set();
  const wss = new WebSocketServer({ server, path: "/api/live" });
  wss.on("connection", (socket) => {
    let authenticated = false;
    const timeout = setTimeout(() => socket.close(1008, "Authentication required"), 5000);
    socket.on("message", (raw) => {
      try {
        const message = JSON.parse(raw.toString());
        if (message.type !== "auth" || typeof message.token !== "string") throw new Error("Invalid auth message");
        socket.user = verifyToken(message.token);
        authenticated = true;
        clearTimeout(timeout);
        clients.add(socket);
        socket.send(JSON.stringify({ type: "ready" }));
      } catch {
        socket.close(1008, "Invalid token");
      }
    });
    socket.on("close", () => { clearTimeout(timeout); clients.delete(socket); });
  });

  const broadcast = (event) => {
    const message = JSON.stringify({ type: "trace:update", event });
    for (const socket of clients) {
      if (socket.readyState === WebSocket.OPEN) socket.send(message);
    }
  };
  pool.connect().then((listener) => {
    listener.on("notification", (notification) => {
      try { broadcast(JSON.parse(notification.payload)); } catch { /* Ignore malformed notifications. */ }
    });
    listener.on("error", (err) => console.error("Realtime listener error:", err.message));
    return listener.query("LISTEN trace_events");
  }).catch((err) => console.error("Realtime listener unavailable:", err.message));
}

// ================= START =================
async function seedAdmin() {
  const { rows } = await pool.query("SELECT 1 FROM users LIMIT 1");
  if (rows.length) return;
  const password = process.env.ADMIN_PASSWORD;
  if (!password && process.env.NODE_ENV === "production") {
    throw new Error("ADMIN_PASSWORD must be configured in production");
  }
  const hash = await bcrypt.hash(password || "admin123", 10);
  await pool.query("INSERT INTO users (username, password_hash, full_name, role) VALUES ('admin', $1, 'Administrator', 'admin')", [hash]);
  console.log("Default admin created. Set ADMIN_PASSWORD before deploying.");
}

const PORT = process.env.PORT || 3000;
seedAdmin()
  .then(() => {
    const server = http.createServer(app);
    configureRealtime(server);
    server.listen(PORT, () => console.log(`API on http://localhost:${PORT}`));
  })
  .catch((e) => { console.error("Cannot start:", e.message); process.exit(1); });
