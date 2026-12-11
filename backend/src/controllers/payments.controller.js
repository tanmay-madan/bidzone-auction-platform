// =============================================================================
// Payments: the winner pays for the item after the auction closes.
//
// With RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET set, a real Razorpay order is
// created and the payment is confirmed by checking Razorpay's HMAC
// signature on the server (the browser's word is never trusted).
// Without keys, the same flow runs in demo mode so the project can be
// shown end to end without a payment account.
//
// payments.auction_id is UNIQUE and confirmation is a conditional UPDATE,
// so an auction can only ever be paid once.
// =============================================================================

import crypto from "crypto";
import pool from "../db/pool.js";
import config from "../config.js";
import { createNotification, inr } from "../services/notifications.js";
import { publishEvent } from "../services/events.js";

const MODE = config.razorpay.keyId && config.razorpay.keySecret ? "razorpay" : "demo";

async function rollback(client) {
  await client.query("ROLLBACK").catch(() => {});
}

// The auction must be over, settled, and won by the caller.
async function loadWonAuction(db, auctionId, userId, lock = false) {
  const result = await db.query(
    `SELECT id, title, seller_id, current_highest_bidder_id, current_highest_bid, settled_at, removed_at
     FROM auctions WHERE id = $1 ${lock ? "FOR UPDATE" : ""}`,
    [auctionId]
  );
  const auction = result.rows[0];
  if (!auction) return { status: 404, body: { error: "NOT_FOUND", message: "Auction not found." } };
  if (auction.removed_at) return { status: 409, body: { error: "AUCTION_REMOVED", message: "This auction was removed." } };
  if (!auction.settled_at) {
    return { status: 409, body: { error: "NOT_SETTLED", message: "Payment opens once the auction has closed." } };
  }
  if (auction.current_highest_bidder_id !== userId) {
    return { status: 403, body: { error: "FORBIDDEN", message: "Only the winner can pay for this item." } };
  }
  return { auction };
}

async function createRazorpayOrder(amountPaise, receipt) {
  const auth = Buffer.from(`${config.razorpay.keyId}:${config.razorpay.keySecret}`).toString("base64");
  const response = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
    body: JSON.stringify({ amount: amountPaise, currency: "INR", receipt }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const reason = data?.error?.description || `HTTP ${response.status}`;
    throw Object.assign(new Error(`Razorpay order failed: ${reason}`), { userMessage: reason });
  }
  return data.id;
}

// GET /api/payments/config — tells the frontend which checkout to show.
export function paymentConfig(req, res) {
  res.json({ mode: MODE, key_id: MODE === "razorpay" ? config.razorpay.keyId : null });
}

// POST /api/auctions/:id/payment/order — creates (or reuses) the order.
export async function createOrder(req, res) {
  const auctionId = Number(req.params.id);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const check = await loadWonAuction(client, auctionId, req.user.id, true);
    if (!check.auction) {
      await rollback(client);
      return res.status(check.status).json(check.body);
    }
    const { auction } = check;
    const existing = await client.query("SELECT * FROM payments WHERE auction_id = $1", [auctionId]);
    let payment = existing.rows[0];
    if (payment?.status === "PAID") {
      await rollback(client);
      return res.status(409).json({ error: "ALREADY_PAID", message: "This item has already been paid for." });
    }

    // Reuse an open order in the same mode, so a refresh doesn't create
    // a second order at the payment provider.
    if (!payment || payment.provider !== MODE) {
      const amountPaise = Math.round(Number(auction.current_highest_bid) * 100);
      const orderId =
        MODE === "razorpay"
          ? await createRazorpayOrder(amountPaise, `auction_${auctionId}`)
          : `demo_order_${auctionId}_${crypto.randomBytes(6).toString("hex")}`;
      const saved = await client.query(
        `INSERT INTO payments (auction_id, buyer_id, seller_id, amount, provider, provider_order_id)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (auction_id) DO UPDATE
           SET provider = EXCLUDED.provider, provider_order_id = EXCLUDED.provider_order_id
         RETURNING *`,
        [auctionId, req.user.id, auction.seller_id, auction.current_highest_bid, MODE, orderId]
      );
      payment = saved.rows[0];
    }
    await client.query("COMMIT");

    res.json({
      mode: MODE,
      key_id: MODE === "razorpay" ? config.razorpay.keyId : null,
      order_id: payment.provider_order_id,
      amount: Number(payment.amount),
      amount_paise: Math.round(Number(payment.amount) * 100),
      currency: "INR",
      title: auction.title,
    });
  } catch (err) {
    await rollback(client);
    console.error("createOrder error:", err.message);
    res.status(502).json({
      error: "PAYMENT_PROVIDER_ERROR",
      message: err.userMessage ? `Payment provider: ${err.userMessage}` : "Could not start the payment.",
    });
  } finally {
    client.release();
  }
}

function validRazorpaySignature(orderId, paymentId, signature) {
  if (typeof signature !== "string" || !/^[a-f0-9]{64}$/.test(signature)) return false;
  const expected = crypto
    .createHmac("sha256", config.razorpay.keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
}

// POST /api/auctions/:id/payment/verify
//   razorpay: { razorpay_order_id, razorpay_payment_id, razorpay_signature }
//   demo:     {}
export async function verifyPayment(req, res) {
  const auctionId = Number(req.params.id);
  const body = req.body || {};
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const check = await loadWonAuction(client, auctionId, req.user.id, true);
    if (!check.auction) {
      await rollback(client);
      return res.status(check.status).json(check.body);
    }
    const { auction } = check;
    const found = await client.query("SELECT * FROM payments WHERE auction_id = $1 FOR UPDATE", [auctionId]);
    const payment = found.rows[0];
    if (!payment) {
      await rollback(client);
      return res.status(409).json({ error: "NO_ORDER", message: "Start the payment first." });
    }
    if (payment.status === "PAID") {
      await rollback(client);
      return res.json({ success: true, status: "PAID", message: "Already paid. Thank you!" });
    }

    let providerPaymentId;
    if (payment.provider === "razorpay") {
      const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = body;
      if (MODE !== "razorpay" || orderId !== payment.provider_order_id || typeof paymentId !== "string" || paymentId.length > 100) {
        await rollback(client);
        return res.status(400).json({ error: "INVALID_PAYMENT", message: "Payment details don't match this order." });
      }
      if (!validRazorpaySignature(orderId, paymentId, signature)) {
        await rollback(client);
        return res.status(400).json({ error: "INVALID_SIGNATURE", message: "Payment could not be verified." });
      }
      providerPaymentId = paymentId;
    } else {
      if (MODE !== "demo") {
        await rollback(client);
        return res.status(400).json({ error: "INVALID_PAYMENT", message: "Demo payments are turned off." });
      }
      providerPaymentId = `demo_pay_${crypto.randomBytes(6).toString("hex")}`;
    }

    await client.query(
      `UPDATE payments SET status = 'PAID', provider_payment_id = $1, paid_at = now()
       WHERE auction_id = $2 AND status <> 'PAID'`,
      [providerPaymentId, auctionId]
    );
    await createNotification(client, {
      userId: auction.seller_id,
      auctionId,
      type: "PAYMENT_RECEIVED",
      title: `Payment received for "${auction.title}"`,
      body: `The buyer paid ${inr(payment.amount)}. Please arrange delivery.`,
    });
    await createNotification(client, {
      userId: req.user.id,
      auctionId,
      type: "PAYMENT_CONFIRMED",
      title: `Payment confirmed for "${auction.title}"`,
      body: `You paid ${inr(payment.amount)}. Reference ${providerPaymentId}.`,
    });
    await publishEvent(client, { kind: "paid", auction_id: auctionId });
    await client.query("COMMIT");

    res.json({ success: true, status: "PAID", reference: providerPaymentId, message: "Payment successful. Thank you!" });
  } catch (err) {
    await rollback(client);
    console.error("verifyPayment error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not confirm the payment." });
  } finally {
    client.release();
  }
}

// GET /api/payments/mine — purchases and sales with their payment state.
export async function myPayments(req, res) {
  try {
    const result = await pool.query(
      `SELECT p.auction_id, a.title, p.amount, p.status, p.provider, p.paid_at, p.created_at,
              CASE WHEN p.buyer_id = $1 THEN 'purchase' ELSE 'sale' END AS kind
       FROM payments p JOIN auctions a ON a.id = p.auction_id
       WHERE p.buyer_id = $1 OR p.seller_id = $1
       ORDER BY p.created_at DESC`,
      [req.user.id]
    );
    res.json({ payments: result.rows });
  } catch (err) {
    console.error("myPayments error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not load payments." });
  }
}
