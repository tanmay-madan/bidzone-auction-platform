import bcrypt from "bcrypt";
import pool from "../db/pool.js";
import { signToken } from "../utils/jwt.js";
import { invalidateUserStatus } from "../middleware/auth.middleware.js";
import { redeemToken, sendPasswordResetEmail, sendVerificationEmail } from "../services/mailer.js";

const SALT_ROUNDS = 10;

function publicUser(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role || "user",
    email_verified: Boolean(row.email_verified ?? row.email_verified_at),
  };
}

function validPassword(password) {
  // bcrypt only uses the first 72 bytes of a password.
  return typeof password === "string" && password.length >= 6 && Buffer.byteLength(password) <= 72;
}

export async function register(req, res) {
  const { name, email, password } = req.body || {};

  if (typeof name !== "string" || typeof email !== "string" || typeof password !== "string" || !name.trim() || !email.trim() || !password) {
    return res.status(400).json({
      error: "VALIDATION_ERROR",
      message: "name, email and password are all required.",
    });
  }
  if (name.trim().length < 2 || name.trim().length > 120) {
    return res.status(400).json({ error: "VALIDATION_ERROR", message: "Name must be between 2 and 120 characters.", field: "name" });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim()) || email.length > 255) {
    return res.status(400).json({ error: "VALIDATION_ERROR", message: "Enter a valid email address.", field: "email" });
  }
  // bcrypt only uses the first 72 bytes of a password.
  if (password.length < 6 || Buffer.byteLength(password) > 72) {
    return res.status(400).json({
      error: "VALIDATION_ERROR",
      message: "Password must be between 6 and 72 characters.",
      field: "password",
    });
  }

  try {
    const existing = await pool.query("SELECT id FROM users WHERE email = $1", [
      email.trim().toLowerCase(),
    ]);
    if (existing.rows.length > 0) {
      return res.status(409).json({
        error: "EMAIL_TAKEN",
        message: "An account with this email already exists.",
      });
    }

    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
    const result = await pool.query(
      `INSERT INTO users (name, email, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, name, email, role, email_verified_at`,
      [name.trim(), email.trim().toLowerCase(), passwordHash]
    );

    const user = result.rows[0];
    // Sent in the background: a slow or failing mail server never blocks sign-up.
    sendVerificationEmail(pool, user).catch((err) => console.error("verify email error:", err.message));
    const token = signToken(user);
    res.status(201).json({ user: publicUser(user), token });
  } catch (err) {
    console.error("register error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not register." });
  }
}

export async function login(req, res) {
  const { email, password } = req.body || {};

  if (typeof email !== "string" || typeof password !== "string" || !email || !password) {
    return res.status(400).json({
      error: "VALIDATION_ERROR",
      message: "email and password are required.",
    });
  }

  try {
    const result = await pool.query("SELECT * FROM users WHERE email = $1", [
      email.trim().toLowerCase(),
    ]);
    const user = result.rows[0];

    if (!user) {
      return res
        .status(401)
        .json({ error: "INVALID_CREDENTIALS", message: "Email or password is incorrect." });
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      return res
        .status(401)
        .json({ error: "INVALID_CREDENTIALS", message: "Email or password is incorrect." });
    }

    if (user.is_banned) {
      return res.status(403).json({ error: "ACCOUNT_SUSPENDED", message: "This account has been suspended." });
    }

    const token = signToken(user);
    res.json({ user: publicUser(user), token });
  } catch (err) {
    console.error("login error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not log in." });
  }
}

export async function me(req, res) {
  try {
    const result = await pool.query(
      `SELECT id, name, email, bio, location, phone, avatar_url, role,
              email_verified_at IS NOT NULL AS email_verified, created_at
       FROM users WHERE id = $1`,
      [req.user.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "NOT_FOUND", message: "User not found." });
    }
    res.json({ user: result.rows[0] });
  } catch (err) {
    console.error("me error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not load profile." });
  }
}

// POST /api/auth/verify-email { token } — confirms the address from the emailed link.
export async function verifyEmail(req, res) {
  try {
    const userId = await redeemToken(pool, req.body?.token, "VERIFY_EMAIL");
    if (!userId) {
      return res.status(400).json({ error: "INVALID_TOKEN", message: "This link is invalid or has expired." });
    }
    await pool.query("UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1", [userId]);
    invalidateUserStatus(userId);
    res.json({ success: true, message: "Email confirmed. Thanks!" });
  } catch (err) {
    console.error("verifyEmail error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not confirm email." });
  }
}

// POST /api/auth/resend-verification — sends a fresh link to the logged-in user.
export async function resendVerification(req, res) {
  try {
    const result = await pool.query(
      "SELECT id, name, email, email_verified_at FROM users WHERE id = $1",
      [req.user.id]
    );
    const user = result.rows[0];
    if (!user) return res.status(404).json({ error: "NOT_FOUND", message: "User not found." });
    if (user.email_verified_at) {
      return res.json({ success: true, message: "Your email is already confirmed." });
    }
    await sendVerificationEmail(pool, user);
    res.json({ success: true, message: `We've sent a new link to ${user.email}.` });
  } catch (err) {
    console.error("resendVerification error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not send the email." });
  }
}

// POST /api/auth/forgot-password { email }
// Always answers the same way, so it can't be used to find out which
// emails have accounts.
export async function forgotPassword(req, res) {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  if (!email) {
    return res.status(400).json({ error: "VALIDATION_ERROR", message: "Enter your email address.", field: "email" });
  }
  const answer = {
    success: true,
    message: "If an account exists for that email, we've sent a link to reset the password.",
  };
  try {
    const result = await pool.query("SELECT id, name, email, is_banned FROM users WHERE email = $1", [email]);
    const user = result.rows[0];
    if (user && !user.is_banned) await sendPasswordResetEmail(pool, user);
    res.json(answer);
  } catch (err) {
    console.error("forgotPassword error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not start the reset." });
  }
}

// POST /api/auth/reset-password { token, password }
export async function resetPassword(req, res) {
  const { token, password } = req.body || {};
  if (!validPassword(password)) {
    return res.status(400).json({
      error: "VALIDATION_ERROR",
      message: "Password must be between 6 and 72 characters.",
      field: "password",
    });
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const userId = await redeemToken(client, token, "RESET_PASSWORD");
    if (!userId) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "INVALID_TOKEN", message: "This reset link is invalid or has expired." });
    }
    const hash = await bcrypt.hash(password, SALT_ROUNDS);
    // Reading the email proves the inbox owner, so the address counts as
    // confirmed. Every existing session is signed out.
    await client.query(
      `UPDATE users
       SET password_hash = $1, tokens_valid_after = to_timestamp($3),
           email_verified_at = COALESCE(email_verified_at, now()), updated_at = now()
       WHERE id = $2`,
      [hash, userId, Math.floor(Date.now() / 1000)]
    );
    await client.query("COMMIT");
    invalidateUserStatus(userId);
    res.json({ success: true, message: "Password updated. You can log in now." });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("resetPassword error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not reset the password." });
  } finally {
    client.release();
  }
}
