import crypto from "crypto";
import nodemailer from "nodemailer";
import config from "../config.js";

// Sends email through any SMTP provider. Without SMTP settings the
// message is printed to the server log, so local development (and a
// free deployment without an email account) still shows every link.
const transport = config.smtp.host
  ? nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.port === 465,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
    })
  : null;

export const emailEnabled = Boolean(config.brevoApiKey || transport);

// "BidZone <hello@example.com>" -> { name: "BidZone", email: "hello@example.com" }
function parseFrom(from) {
  const match = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(from);
  return match ? { name: match[1] || "BidZone", email: match[2] } : { name: "BidZone", email: from.trim() };
}

// Brevo's email API runs over HTTPS (port 443), which free hosting plans
// allow even when they block the SMTP ports 25, 465 and 587.
async function sendWithBrevo({ to, subject, text, html }) {
  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": config.brevoApiKey, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ sender: parseFrom(config.smtp.from), to: [{ email: to }], subject, textContent: text, htmlContent: html }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Brevo API ${response.status}: ${detail.slice(0, 200)}`);
  }
}

function layout(heading, paragraphs, button) {
  const body = paragraphs.map((p) => `<p style="margin:0 0 14px;color:#334155;line-height:1.6">${p}</p>`).join("");
  const cta = button
    ? `<p style="margin:24px 0"><a href="${button.url}" style="background:#4f46e5;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:600">${button.label}</a></p>
       <p style="margin:0;color:#64748b;font-size:13px">Or paste this link into your browser:<br>${button.url}</p>`
    : "";
  return `<div style="font-family:Inter,Arial,sans-serif;max-width:520px;margin:auto;padding:28px">
    <h2 style="margin:0 0 18px;color:#0f172a">${heading}</h2>${body}${cta}
    <p style="margin-top:28px;color:#94a3b8;font-size:12px">BidZone · Every bid lands. Exactly once.</p></div>`;
}

export async function sendMail({ to, subject, heading, paragraphs, button }) {
  const text = [...paragraphs, button ? `${button.label}: ${button.url}` : ""].join("\n\n").replace(/<[^>]+>/g, "");
  if (!emailEnabled) {
    console.log(`\n[email] To: ${to}\n[email] Subject: ${subject}\n${text}\n`);
    return { delivered: false };
  }
  try {
    const html = layout(heading, paragraphs, button);
    if (config.brevoApiKey) await sendWithBrevo({ to, subject, text, html });
    else await transport.sendMail({ from: config.smtp.from, to, subject, text, html });
    return { delivered: true };
  } catch (err) {
    // Email problems must never break sign-up or password reset.
    console.error("email send error:", err.message);
    return { delivered: false };
  }
}

// --- Single-use tokens (verify email, reset password) ----------------------
// The raw token only ever exists in the emailed link; the database keeps
// its SHA-256 hash.
export function hashToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

export async function issueToken(db, userId, purpose, minutes) {
  const token = crypto.randomBytes(32).toString("hex");
  // A new link replaces any older unused link for the same purpose.
  await db.query(
    "UPDATE auth_tokens SET used_at = now() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL",
    [userId, purpose]
  );
  await db.query(
    `INSERT INTO auth_tokens (user_id, purpose, token_hash, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(mins => $4))`,
    [userId, purpose, hashToken(token), minutes]
  );
  return token;
}

// Marks the token used and returns its user id, or null if the token is
// unknown, expired or already used. The UPDATE ... RETURNING makes
// redemption atomic: two clicks on the same link cannot both succeed.
export async function redeemToken(db, token, purpose) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return null;
  const result = await db.query(
    `UPDATE auth_tokens SET used_at = now()
     WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()
     RETURNING user_id`,
    [hashToken(token), purpose]
  );
  return result.rows[0]?.user_id ?? null;
}

export async function sendVerificationEmail(db, user) {
  const token = await issueToken(db, user.id, "VERIFY_EMAIL", 24 * 60);
  return sendMail({
    to: user.email,
    subject: "Confirm your BidZone email",
    heading: `Welcome to BidZone, ${user.name.split(" ")[0]}!`,
    paragraphs: ["Please confirm your email address so we can send you bid alerts and receipts.", "This link is valid for 24 hours."],
    button: { label: "Confirm email", url: `${config.appUrl}/verify-email?token=${token}` },
  });
}

export async function sendPasswordResetEmail(db, user) {
  const token = await issueToken(db, user.id, "RESET_PASSWORD", 30);
  return sendMail({
    to: user.email,
    subject: "Reset your BidZone password",
    heading: "Reset your password",
    paragraphs: [
      "We received a request to reset your BidZone password.",
      "This link is valid for 30 minutes and can be used once. If you didn't ask for it, you can ignore this email.",
    ],
    button: { label: "Choose a new password", url: `${config.appUrl}/reset-password?token=${token}` },
  });
}
