import pool from "../db/pool.js";
import config from "../config.js";
import { verifyToken } from "../utils/jwt.js";

// A valid JWT alone is not enough: the account may have been suspended,
// or the password reset since the token was issued. The account's status
// is read from the database and cached for a few seconds so busy
// endpoints (bidding) don't pay a query per request.
const STATUS_TTL_MS = 5000;
const statusCache = new Map();

export function invalidateUserStatus(userId) {
  statusCache.delete(Number(userId));
}

async function loadStatus(userId) {
  const cached = statusCache.get(userId);
  if (cached && cached.expires > Date.now()) return cached.value;
  const result = await pool.query(
    `SELECT id, role, is_banned, email_verified_at IS NOT NULL AS email_verified,
            EXTRACT(EPOCH FROM tokens_valid_after) AS valid_after
     FROM users WHERE id = $1`,
    [userId]
  );
  const value = result.rows[0] || null;
  statusCache.set(userId, { value, expires: Date.now() + STATUS_TTL_MS });
  if (statusCache.size > 10000) statusCache.clear();
  return value;
}

function deny(res, status, error, message) {
  return res.status(status).json({ error, message });
}

// Protects routes: expects "Authorization: Bearer <token>".
// On success attaches { id, email, role, email_verified } to req.user.
export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const [scheme, token] = header.split(" ");

  if (scheme !== "Bearer" || !token) {
    return deny(res, 401, "UNAUTHENTICATED", "Login required.");
  }

  let payload;
  try {
    payload = verifyToken(token);
  } catch {
    return deny(res, 401, "INVALID_TOKEN", "Session expired or invalid.");
  }

  try {
    const status = await loadStatus(Number(payload.id));
    if (!status) return deny(res, 401, "INVALID_TOKEN", "Session expired or invalid.");
    if (status.valid_after && payload.iat < Math.floor(Number(status.valid_after))) {
      return deny(res, 401, "INVALID_TOKEN", "Your session has ended. Please log in again.");
    }
    if (status.is_banned) {
      return deny(res, 403, "ACCOUNT_SUSPENDED", "This account has been suspended.");
    }
    req.user = { id: status.id, email: payload.email, role: status.role, email_verified: status.email_verified };
    next();
  } catch (err) {
    console.error("auth status error:", err.message);
    return deny(res, 500, "SERVER_ERROR", "Could not check your session.");
  }
}

export function requireAdmin(req, res, next) {
  if (req.user?.role !== "admin") {
    return deny(res, 403, "FORBIDDEN", "Admin access required.");
  }
  next();
}

// Optional rule (REQUIRE_EMAIL_VERIFICATION=true): unverified accounts
// can browse but cannot bid or list items.
export function requireVerifiedEmail(req, res, next) {
  if (config.requireEmailVerification && !req.user?.email_verified) {
    return deny(res, 403, "EMAIL_NOT_VERIFIED", "Please confirm your email address first.");
  }
  next();
}

// Best-effort auth: if a valid token is present, attaches req.user;
// otherwise proceeds unauthenticated.
export function optionalAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const [scheme, token] = header.split(" ");

  if (scheme === "Bearer" && token) {
    try {
      req.user = verifyToken(token);
    } catch {
      // ignore invalid token, treat as anonymous
    }
  }
  next();
}
