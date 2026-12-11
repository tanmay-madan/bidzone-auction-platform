import pool from "../db/pool.js";
import { invalidateUserStatus } from "../middleware/auth.middleware.js";
import { createNotification } from "../services/notifications.js";
import { publishEvent } from "../services/events.js";

async function rollback(client) {
  await client.query("ROLLBACK").catch(() => {});
}

// GET /api/admin/stats — platform overview.
export async function adminStats(req, res) {
  try {
    const result = await pool.query(`
      SELECT
        (SELECT COUNT(*) FROM users)::int AS users,
        (SELECT COUNT(*) FROM users WHERE created_at > now() - INTERVAL '7 days')::int AS new_users_7d,
        (SELECT COUNT(*) FROM users WHERE is_banned)::int AS banned_users,
        (SELECT COUNT(*) FROM auctions WHERE removed_at IS NULL AND status <> 'CLOSED'
           AND now() BETWEEN starts_at AND ends_at)::int AS live_auctions,
        (SELECT COUNT(*) FROM auctions WHERE removed_at IS NULL AND now() < starts_at)::int AS upcoming_auctions,
        (SELECT COUNT(*) FROM auctions WHERE removed_at IS NULL
           AND (status = 'CLOSED' OR now() >= ends_at))::int AS ended_auctions,
        (SELECT COUNT(*) FROM auctions WHERE removed_at IS NOT NULL)::int AS removed_auctions,
        (SELECT COUNT(*) FROM bids WHERE status = 'ACCEPTED')::int AS accepted_bids,
        (SELECT COUNT(*) FROM bids WHERE status = 'ACCEPTED' AND created_at > now() - INTERVAL '24 hours')::int AS bids_24h,
        (SELECT COUNT(*) FROM bids WHERE status = 'REJECTED')::int AS rejected_bids,
        (SELECT COUNT(*) FROM auto_bids)::int AS active_auto_bids,
        (SELECT COUNT(*) FROM payments WHERE status = 'PAID')::int AS paid_orders,
        (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE status = 'PAID') AS paid_volume,
        (SELECT COUNT(*) FROM auctions a WHERE a.settled_at IS NOT NULL AND a.removed_at IS NULL
           AND a.current_highest_bidder_id IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.auction_id = a.id AND p.status = 'PAID'))::int AS awaiting_payment
    `);
    const categories = await pool.query(
      `SELECT category, COUNT(*)::int AS count FROM auctions WHERE removed_at IS NULL
       GROUP BY category ORDER BY count DESC`
    );
    res.json({ stats: { ...result.rows[0], paid_volume: Number(result.rows[0].paid_volume) }, categories: categories.rows });
  } catch (err) {
    console.error("adminStats error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not load statistics." });
  }
}

// GET /api/admin/users?search=
export async function adminUsers(req, res) {
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  try {
    const params = [];
    let where = "";
    if (search) {
      params.push(`%${search}%`);
      where = "WHERE u.name ILIKE $1 OR u.email ILIKE $1";
    }
    const result = await pool.query(
      `SELECT u.id, u.name, u.email, u.role, u.is_banned, u.created_at,
              u.email_verified_at IS NOT NULL AS email_verified,
              (SELECT COUNT(*) FROM auctions a WHERE a.seller_id = u.id)::int AS auctions,
              (SELECT COUNT(*) FROM bids b WHERE b.bidder_id = u.id AND b.status = 'ACCEPTED')::int AS bids
       FROM users u ${where}
       ORDER BY u.created_at DESC
       LIMIT 200`,
      params
    );
    res.json({ users: result.rows });
  } catch (err) {
    console.error("adminUsers error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not load users." });
  }
}

// POST /api/admin/users/:id/ban { banned: true|false }
export async function setBan(req, res) {
  const userId = Number(req.params.id);
  const banned = req.body?.banned === true;
  if (typeof req.body?.banned !== "boolean") {
    return res.status(400).json({ error: "VALIDATION_ERROR", message: "banned must be true or false." });
  }
  if (userId === req.user.id) {
    return res.status(400).json({ error: "VALIDATION_ERROR", message: "You can't suspend your own account." });
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query("SELECT role FROM users WHERE id = $1 FOR UPDATE", [userId]);
    if (!found.rows[0]) {
      await rollback(client);
      return res.status(404).json({ error: "NOT_FOUND", message: "User not found." });
    }
    if (found.rows[0].role === "admin") {
      await rollback(client);
      return res.status(403).json({ error: "FORBIDDEN", message: "Admins can't be suspended." });
    }
    await client.query("UPDATE users SET is_banned = $1, updated_at = now() WHERE id = $2", [banned, userId]);
    // A suspended user's auto-bids stop bidding for them.
    if (banned) await client.query("DELETE FROM auto_bids WHERE bidder_id = $1", [userId]);
    await client.query("COMMIT");
    invalidateUserStatus(userId);
    res.json({ success: true, banned, message: banned ? "Account suspended." : "Account restored." });
  } catch (err) {
    await rollback(client);
    console.error("setBan error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not update the account." });
  } finally {
    client.release();
  }
}

// GET /api/admin/auctions?search=&status=
export async function adminAuctions(req, res) {
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  try {
    const params = [];
    const conditions = [];
    if (search) {
      params.push(`%${search}%`);
      conditions.push(`a.title ILIKE $${params.length}`);
    }
    if (req.query.status === "REMOVED") conditions.push("a.removed_at IS NOT NULL");
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const result = await pool.query(
      `SELECT a.id, a.title, a.category, a.current_highest_bid, a.ends_at, a.created_at, a.removed_reason,
              u.name AS seller_name, u.id AS seller_id,
              CASE WHEN a.removed_at IS NOT NULL THEN 'REMOVED'
                   WHEN a.status = 'CLOSED' OR now() >= a.ends_at THEN 'CLOSED'
                   WHEN now() < a.starts_at THEN 'UPCOMING' ELSE 'ACTIVE' END AS status,
              (SELECT COUNT(*) FROM bids b WHERE b.auction_id = a.id AND b.status = 'ACCEPTED')::int AS bid_count,
              (SELECT status FROM payments p WHERE p.auction_id = a.id) AS payment_status
       FROM auctions a JOIN users u ON u.id = a.seller_id
       ${where}
       ORDER BY a.created_at DESC
       LIMIT 200`,
      params
    );
    res.json({ auctions: result.rows });
  } catch (err) {
    console.error("adminAuctions error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not load auctions." });
  }
}

// POST /api/admin/auctions/relist-unsold
// Reopens every ended auction that received no bids, with new dates, so
// the site always has live auctions to show. Auctions with bids, payments
// or a moderator removal are never touched.
export async function relistUnsold(req, res) {
  try {
    const result = await pool.query(`
      UPDATE auctions a
      SET starts_at = now() - INTERVAL '1 minute',
          ends_at = now() + (2 + a.id % 5) * INTERVAL '1 day' + (a.id % 8) * INTERVAL '3 hours',
          status = 'ACTIVE', settled_at = NULL, ending_soon_notified_at = NULL, updated_at = now()
      WHERE a.removed_at IS NULL
        AND (a.status = 'CLOSED' OR a.ends_at <= now())
        AND NOT EXISTS (SELECT 1 FROM bids b WHERE b.auction_id = a.id AND b.status = 'ACCEPTED')
        AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.auction_id = a.id)
      RETURNING a.id`);
    const n = result.rowCount;
    res.json({
      success: true,
      relisted: n,
      message: n ? `Relisted ${n} auction${n === 1 ? "" : "s"} for 2 to 7 more days.` : "No ended auctions without bids to relist.",
    });
  } catch (err) {
    console.error("relistUnsold error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not relist auctions." });
  }
}

// POST /api/admin/auctions/:id/remove { reason }
// Takes a listing down: bidding stops at once (same row lock as bids),
// the auction is marked settled so no winner is declared, and the seller
// and bidders are told why.
export async function removeAuction(req, res) {
  const auctionId = Number(req.params.id);
  const reason = String(req.body?.reason || "").trim();
  if (reason.length < 3 || reason.length > 300) {
    return res.status(400).json({ error: "VALIDATION_ERROR", message: "Give a reason between 3 and 300 characters.", field: "reason" });
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query(
      "SELECT id, title, seller_id, removed_at FROM auctions WHERE id = $1 FOR UPDATE",
      [auctionId]
    );
    const auction = found.rows[0];
    if (!auction) {
      await rollback(client);
      return res.status(404).json({ error: "NOT_FOUND", message: "Auction not found." });
    }
    if (auction.removed_at) {
      await rollback(client);
      return res.status(409).json({ error: "ALREADY_REMOVED", message: "This auction was already removed." });
    }
    const paid = await client.query("SELECT 1 FROM payments WHERE auction_id = $1 AND status = 'PAID'", [auctionId]);
    if (paid.rowCount) {
      await rollback(client);
      return res.status(409).json({ error: "ALREADY_PAID", message: "This item has been paid for and can't be removed." });
    }

    await client.query(
      `UPDATE auctions
       SET removed_at = now(), removed_reason = $2, status = 'CLOSED',
           settled_at = COALESCE(settled_at, now()), updated_at = now()
       WHERE id = $1`,
      [auctionId, reason]
    );
    await client.query("DELETE FROM auto_bids WHERE auction_id = $1", [auctionId]);
    await client.query("DELETE FROM payments WHERE auction_id = $1", [auctionId]);

    await createNotification(client, {
      userId: auction.seller_id,
      auctionId,
      type: "AUCTION_REMOVED",
      title: `"${auction.title}" was removed by moderators`,
      body: `Reason: ${reason}`,
    });
    const bidders = await client.query(
      "SELECT DISTINCT bidder_id FROM bids WHERE auction_id = $1 AND status = 'ACCEPTED' AND bidder_id <> $2",
      [auctionId, auction.seller_id]
    );
    for (const { bidder_id: bidderId } of bidders.rows) {
      await createNotification(client, {
        userId: bidderId,
        auctionId,
        type: "AUCTION_REMOVED",
        title: `"${auction.title}" was removed`,
        body: "This listing was taken down by moderators. No payment is due.",
      });
    }
    await publishEvent(client, { kind: "closed", auction_id: auctionId, winner_id: null, removed: true });
    await client.query("COMMIT");
    res.json({ success: true, message: "Auction removed." });
  } catch (err) {
    await rollback(client);
    console.error("removeAuction error:", err.message);
    res.status(500).json({ error: "SERVER_ERROR", message: "Could not remove the auction." });
  } finally {
    client.release();
  }
}
