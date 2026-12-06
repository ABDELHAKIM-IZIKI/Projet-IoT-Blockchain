const jwt = require("jsonwebtoken");

const SECRET = process.env.JWT_SECRET || (process.env.NODE_ENV === "production" ? null : "change-me-jwt-secret");
if (!SECRET) throw new Error("JWT_SECRET must be configured in production");

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function signToken(u) {
  return jwt.sign({ id: u.id, username: u.username, role: u.role, city: u.city }, SECRET, { expiresIn: "8h" });
}

function verifyToken(token) {
  return jwt.verify(token, SECRET);
}

function auth(req, res, next) {
  const h = req.headers.authorization || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : null;
  if (!token) return next(httpError(401, "Not logged in"));
  try {
    req.user = verifyToken(token);
    next();
  } catch {
    next(httpError(401, "Invalid or expired token"));
  }
}

const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : next(httpError(403, "Forbidden"));

module.exports = { httpError, signToken, verifyToken, auth, requireRole };
