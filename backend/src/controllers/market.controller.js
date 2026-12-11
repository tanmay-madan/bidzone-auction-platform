import pool from "../db/pool.js";
import { CATEGORIES } from "./auctions.controller.js";
import { announceBids, resolveProxyBids } from "../services/proxyBidding.js";
import { createNotification } from "../services/notifications.js";

const MAX_AMOUNT = 9999999999.99;

function amountError(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return "max_amount must be a positive number.";
  if (n > MAX_AMOUNT) return "max_amount is too large.";
  if (Math.abs(Math.round(n * 100) - n * 100) > 1e-6) return "max_amount can have at most 2 decimal places.";
  return null;
}

async function rollback(client) {
  await client.query("ROLLBACK").catch(() => {});
}

export function listCategories(req, res) {
  res.json({ categories: CATEGORIES });
}

// -----------------------------------------------------------------------------
// Auto-bid (proxy bidding)
// -----------------------------------------------------------------------------

// PUT /api/auctions/:id/auto-bid { max_amount }
// Saves (or changes) the caller's maximum and immediately lets the system
// bid for them. Everything happens under the auction's row lock, exactly
// like a manual bid.
export async function setAutoBid(req, res) {
  const auctionId = Number(req.params.id);
  const userId = req.user.id;
  const error = amountError(req.body?.max_amount);
  if (error) return res.status(400).json({ error: "VALIDATION_ERROR", message: error, field: "max_amount" });
  const maxAmount = Number(req.body.max_amount);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `SELECT id, title, seller_id, current_highest_bid, current_highest_bidder_id, min_increment,
              starts_at, ends_at, status, removed_at
       FROM auctions WHERE id = $1 FOR UPDATE`,
      [auctionId]
    );
    const auction = result.rows[0];
    if (!auction) {
      await rollback(client);
      return res.status(404).json({ error: "NOT_FOUND", message: "Auction not found." });
    }
    // Time is checked with the database clock once the lock is held.
    const clock = await client.query(
      `SELECT clock_timestamp() < $1::timestamptz AS not_started,
              clock_timestamp() >= $2::timestamptz AS ended,
              EXTRACT(EPOCH FROM ($2::timestamptz - clock_timestamp())) * 1000 AS remaining_ms`,
      [auction.starts_at, auction.ends_at]
    );
    Object.assign(auction, clock.rows[0]);
    if (auction.seller_id === userId) {
      await rollback(client);
      return res.status(403).json({ error: "SELLER_CANNOT_BID", message: "You cannot bid on your own auction." });
    }
    if (auction.status === "CLOSED" || auction.ended || auction.removed_at) {
      await rollback(client);
      return res.status(409).json({ error: "AUCTION_CLOSED", message: "This auction has already ended." });
    }
    if (auction.not_started) {
      await rollback(client);
      return res.status(409).json({ error: "AUCTION_NOT_STARTED", message: "This auction has not started yet." });
    }

    const price = Number(auction.current_highest_bid);
    const step = Number(auction.min_increment);
    const isLeader = auction.current_highest_bidder_id === userId;
    const minimum = isLeader ? price : price + step;
    if (maxAmount < minimum || (isLeader && maxAmount <= price)) {
      await rollback(client);
      return res.status(409).json({
        error: "BID_TOO_LOW",
        message: isLeader
          ? `Your auto-bid limit must be higher than the current bid of ${price}.`
          : `Your auto-bid limit must be at least ${price + step}.`,
      });
    }

    await client.query(
      `INSERT INTO auto_bids (auction_id, bidder_id, max_amount)
       VALUES ($1, $2, $3)
       ON CONFLICT (auction_id, bidder_id)
       DO UPDATE SET max_amount = EXCLUDED.max_amount, updated_at = now()`,
      [auctionId, userId, maxAmount]
    );

    const proxy = await resolveProxyBids(client, auctionId, auction.seller_id);

    // Same anti-sniping rule as manual bids: a bid in the final 2 minutes
    // of a normal-length auction extends it by 2 minutes.
    let endsAt = auction.ends_at;
    let extended = false;
    const durationMs = new Date(auction.ends_at) - new Date(auction.starts_at);
    const remainingMs = Number(auction.remaining_ms);
    if (proxy.bidders.length && durationMs > 2 * 60 * 1000 && remainingMs > 0 && remainingMs <= 2 * 60 * 1000) {
      const ext = await client.query(
        "UPDATE auctions SET ends_at = ends_at + INTERVAL '2 minutes' WHERE id = $1 RETURNING ends_at",
        [auctionId]
      );
      endsAt = ext.rows[0].ends_at;
      extended = true;
    }

    if (proxy.bidders.length) {
      await announceBids(client, {
        auction,
        auctionId,
        involved: proxy.bidders,
        autoBidders: proxy.bidders,
        finalLeader: proxy.finalLeader,
        finalPrice: proxy.finalPrice,
        endsAt,
        extended,
      });
    }

    const mine = await client.query("SELECT max_amount FROM auto_bids WHERE auction_id = $1 AND bidder_id = $2", [
      auctionId,
      userId,
    ]);
    await client.query("COMMIT");

    const leading = proxy.finalLeader === userId;
    res.json({
      success: true,
      leading,
      message: leading
        ? "Auto-bid is on. We'll bid for you up to your limit."
        : "Another bidder's auto-bid is higher than your limit. Try a higher limit.",
      auto_bid: mine.rows[0] ? { max_amount: Number(mine.rows[0].max_amount) } : null,
      auction: {
        current_highest_bid: proxy.finalPrice,
        current_highest_bidder_id: proxy.finalLeader,
        ends_at: endsAt,
        anti_sniping_extended: extended,
      },
    });
  } catch (err) {
    await rollback(client);
    console.error("setAutoBid error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not save your auto-bid." });
  } finally {
    client.release();
  }
}

// DELETE /api/auctions/:id/auto-bid — bids already placed stay.
export async function cancelAutoBid(req, res) {
  try {
    await pool.query("DELETE FROM auto_bids WHERE auction_id = $1 AND bidder_id = $2", [
      Number(req.params.id),
      req.user.id,
    ]);
    res.json({ success: true, message: "Auto-bid turned off." });
  } catch (err) {
    console.error("cancelAutoBid error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not turn off auto-bid." });
  }
}

// GET /api/auctions/:id/me — everything personal about one auction in a
// single call: watching, auto-bid, payment and review state.
export async function viewerState(req, res) {
  const auctionId = Number(req.params.id);
  const userId = req.user.id;
  try {
    const result = await pool.query(
      `SELECT
         EXISTS (SELECT 1 FROM watchlist WHERE user_id = $2 AND auction_id = $1) AS watching,
         (SELECT max_amount FROM auto_bids WHERE auction_id = $1 AND bidder_id = $2) AS auto_bid_max,
         (SELECT row_to_json(p) FROM (
            SELECT status, amount, provider, paid_at FROM payments
            WHERE auction_id = $1 AND (buyer_id = $2 OR seller_id = $2)
          ) p) AS payment,
         (SELECT row_to_json(r) FROM (
            SELECT rating, comment, created_at FROM reviews WHERE auction_id = $1
          ) r) AS review`,
      [auctionId, userId]
    );
    const row = result.rows[0];
    res.json({
      watching: row.watching,
      auto_bid: row.auto_bid_max ? { max_amount: Number(row.auto_bid_max) } : null,
      payment: row.payment,
      review: row.review,
    });
  } catch (err) {
    console.error("viewerState error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not load your details for this auction." });
  }
}

// GET /api/auctions/:id/price-history — accepted bids, oldest first.
export async function priceHistory(req, res) {
  try {
    const result = await pool.query(
      `SELECT amount, created_at FROM bids
       WHERE auction_id = $1 AND status = 'ACCEPTED'
       ORDER BY created_at ASC, id ASC`,
      [Number(req.params.id)]
    );
    const start = await pool.query("SELECT starting_price, starts_at FROM auctions WHERE id = $1", [
      Number(req.params.id),
    ]);
    if (!start.rows[0]) return res.status(404).json({ error: "NOT_FOUND", message: "Auction not found." });
    res.json({
      starting_price: Number(start.rows[0].starting_price),
      starts_at: start.rows[0].starts_at,
      points: result.rows.map((r) => ({ amount: Number(r.amount), at: r.created_at })),
    });
  } catch (err) {
    console.error("priceHistory error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not load price history." });
  }
}

// -----------------------------------------------------------------------------
// Watchlist
// -----------------------------------------------------------------------------
export async function watch(req, res) {
  try {
    const exists = await pool.query("SELECT removed_at FROM auctions WHERE id = $1", [Number(req.params.id)]);
    if (!exists.rows[0] || exists.rows[0].removed_at) {
      return res.status(404).json({ error: "NOT_FOUND", message: "Auction not found." });
    }
    await pool.query(
      "INSERT INTO watchlist (user_id, auction_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
      [req.user.id, Number(req.params.id)]
    );
    res.json({ watching: true });
  } catch (err) {
    console.error("watch error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not update your watchlist." });
  }
}

export async function unwatch(req, res) {
  try {
    await pool.query("DELETE FROM watchlist WHERE user_id = $1 AND auction_id = $2", [
      req.user.id,
      Number(req.params.id),
    ]);
    res.json({ watching: false });
  } catch (err) {
    console.error("unwatch error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not update your watchlist." });
  }
}

export async function myWatchlist(req, res) {
  try {
    const result = await pool.query(
      `SELECT a.id, a.title, a.image_url, a.category, a.current_highest_bid, a.current_highest_bidder_id,
              a.starts_at, a.ends_at, a.seller_id, u.name AS seller_name, w.created_at AS watched_at,
              CASE
                WHEN a.removed_at IS NOT NULL THEN 'REMOVED'
                WHEN a.status = 'CLOSED' OR now() >= a.ends_at THEN 'CLOSED'
                WHEN now() < a.starts_at THEN 'UPCOMING'
                ELSE 'ACTIVE'
              END AS status,
              (SELECT COUNT(*) FROM bids b WHERE b.auction_id = a.id AND b.status = 'ACCEPTED') AS bid_count
       FROM watchlist w
       JOIN auctions a ON a.id = w.auction_id
       JOIN users u ON u.id = a.seller_id
       WHERE w.user_id = $1
       ORDER BY (a.ends_at > now()) DESC, a.ends_at ASC`,
      [req.user.id]
    );
    res.json({ auctions: result.rows });
  } catch (err) {
    console.error("myWatchlist error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not load your watchlist." });
  }
}

// -----------------------------------------------------------------------------
// Reviews and public seller profiles
// -----------------------------------------------------------------------------

// POST /api/auctions/:id/review { rating, comment } — the winner reviews
// the seller once, after paying.
export async function createReview(req, res) {
  const auctionId = Number(req.params.id);
  const rating = Number(req.body?.rating);
  const comment = req.body?.comment == null ? "" : String(req.body.comment).trim();
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return res.status(400).json({ error: "VALIDATION_ERROR", message: "Choose a rating from 1 to 5 stars.", field: "rating" });
  }
  if (comment.length > 1000) {
    return res.status(400).json({ error: "VALIDATION_ERROR", message: "Your review can be at most 1000 characters.", field: "comment" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `SELECT a.title, a.seller_id, p.buyer_id, p.status AS payment_status
       FROM auctions a LEFT JOIN payments p ON p.auction_id = a.id
       WHERE a.id = $1`,
      [auctionId]
    );
    const row = result.rows[0];
    if (!row) {
      await rollback(client);
      return res.status(404).json({ error: "NOT_FOUND", message: "Auction not found." });
    }
    if (row.buyer_id !== req.user.id || row.payment_status !== "PAID") {
      await rollback(client);
      return res.status(403).json({ error: "FORBIDDEN", message: "Only the winner can review, after paying." });
    }
    const inserted = await client.query(
      `INSERT INTO reviews (auction_id, reviewer_id, seller_id, rating, comment)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (auction_id) DO NOTHING
       RETURNING rating, comment, created_at`,
      [auctionId, req.user.id, row.seller_id, rating, comment]
    );
    if (!inserted.rows[0]) {
      await rollback(client);
      return res.status(409).json({ error: "ALREADY_REVIEWED", message: "You've already reviewed this purchase." });
    }
    await createNotification(client, {
      userId: row.seller_id,
      auctionId,
      type: "NEW_REVIEW",
      title: `New ${rating}-star review for "${row.title}"`,
      body: comment ? comment.slice(0, 140) : "The buyer rated your sale.",
    });
    await client.query("COMMIT");
    res.status(201).json({ review: inserted.rows[0] });
  } catch (err) {
    await rollback(client);
    console.error("createReview error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not save your review." });
  } finally {
    client.release();
  }
}

// GET /api/users/:id — public seller profile. Never exposes email or phone.
export async function publicProfile(req, res) {
  const userId = Number(req.params.id);
  try {
    const user = await pool.query(
      `SELECT id, name, bio, location, avatar_url, created_at,
              email_verified_at IS NOT NULL AS verified
       FROM users WHERE id = $1 AND NOT is_banned`,
      [userId]
    );
    if (!user.rows[0]) return res.status(404).json({ error: "NOT_FOUND", message: "User not found." });

    const [stats, reviews, listings] = await Promise.all([
      pool.query(
        `SELECT
           (SELECT ROUND(AVG(rating), 1) FROM reviews WHERE seller_id = $1) AS rating,
           (SELECT COUNT(*) FROM reviews WHERE seller_id = $1)::int AS review_count,
           (SELECT COUNT(*) FROM payments WHERE seller_id = $1 AND status = 'PAID')::int AS completed_sales,
           (SELECT COUNT(*) FROM auctions WHERE seller_id = $1 AND removed_at IS NULL)::int AS listings`,
        [userId]
      ),
      pool.query(
        `SELECT r.rating, r.comment, r.created_at, u.name AS reviewer_name, a.title AS auction_title
         FROM reviews r
         JOIN users u ON u.id = r.reviewer_id
         JOIN auctions a ON a.id = r.auction_id
         WHERE r.seller_id = $1
         ORDER BY r.created_at DESC
         LIMIT 20`,
        [userId]
      ),
      pool.query(
        `SELECT id, title, image_url, category, starting_price, current_highest_bid, starts_at, ends_at,
                (SELECT COUNT(*) FROM bids b WHERE b.auction_id = auctions.id AND b.status = 'ACCEPTED') AS bid_count,
                CASE WHEN status = 'CLOSED' OR now() >= ends_at THEN 'CLOSED'
                     WHEN now() < starts_at THEN 'UPCOMING' ELSE 'ACTIVE' END AS status
         FROM auctions
         WHERE seller_id = $1 AND removed_at IS NULL
         ORDER BY (ends_at > now()) DESC, ends_at ASC
         LIMIT 12`,
        [userId]
      ),
    ]);
    const s = stats.rows[0];
    res.json({
      user: user.rows[0],
      stats: {
        rating: s.rating === null ? null : Number(s.rating),
        review_count: s.review_count,
        completed_sales: s.completed_sales,
        listings: s.listings,
      },
      reviews: reviews.rows,
      listings: listings.rows,
    });
  } catch (err) {
    console.error("publicProfile error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not load this profile." });
  }
}

// -----------------------------------------------------------------------------
// "Ending soon" reminders for watchers. Called by the scheduler. Claiming
// auctions with an UPDATE ... RETURNING makes each reminder go out once,
// even with several API instances running.
// -----------------------------------------------------------------------------
export async function sendEndingSoonReminders(minutes = 15) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const claimed = await client.query(
      `UPDATE auctions SET ending_soon_notified_at = now()
       WHERE ending_soon_notified_at IS NULL AND settled_at IS NULL AND removed_at IS NULL
         AND ends_at > now() AND ends_at <= now() + make_interval(mins => $1)
       RETURNING id, title, seller_id, current_highest_bidder_id`,
      [minutes]
    );
    let sent = 0;
    for (const a of claimed.rows) {
      const watchers = await client.query(
        "SELECT user_id FROM watchlist WHERE auction_id = $1 AND user_id <> $2",
        [a.id, a.seller_id]
      );
      for (const { user_id: userId } of watchers.rows) {
        await createNotification(client, {
          userId,
          auctionId: a.id,
          type: "ENDING_SOON",
          title: `"${a.title}" ends in under ${minutes} minutes`,
          body:
            userId === a.current_highest_bidder_id
              ? "You're the highest bidder. Stay close!"
              : "Place your bid before it closes.",
        });
        sent++;
      }
    }
    await client.query("COMMIT");
    return sent;
  } catch (err) {
    await rollback(client);
    throw err;
  } finally {
    client.release();
  }
}

