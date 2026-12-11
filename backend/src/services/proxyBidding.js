// =============================================================================
// Auto-bid (proxy bidding)
//
// A bidder sets a private maximum; the system then bids for them, one
// minimum increment at a time, only as far as needed to stay on top.
//
// resolveProxyBids() runs INSIDE the same transaction that already holds
// the auction's row lock (SELECT ... FOR UPDATE), right after a bid is
// accepted or an auto-bid is saved. Because the lock is held, no other
// bid can interleave, so proxy bidding is exactly as race-free as a
// manual bid. Every bid it records still obeys the increment rule, so
// the database invariants checked by consistency-check.js keep holding.
//
// Money is handled in integer paise to avoid floating point errors.
// =============================================================================

import { publishEvent } from "./events.js";
import { createNotification, inr } from "./notifications.js";

const toPaise = (value) => Math.round(Number(value) * 100);
const toRupees = (paise) => (paise / 100).toFixed(2);

// Records one accepted bid and moves the auction's leader/price to it.
// clock_timestamp() (not now()) keeps bids from one transaction in order.
async function recordBid(db, auctionId, bidderId, paise) {
  await db.query(
    `INSERT INTO bids (auction_id, bidder_id, amount, status, created_at)
     VALUES ($1, $2, $3, 'ACCEPTED', clock_timestamp())`,
    [auctionId, bidderId, toRupees(paise)]
  );
  await db.query(
    `UPDATE auctions
     SET current_highest_bid = $1, current_highest_bidder_id = $2,
         version = version + 1, updated_at = now()
     WHERE id = $3`,
    [toRupees(paise), bidderId, auctionId]
  );
}

/**
 * Lets auto-bids answer each other until nobody can (or needs to) bid.
 * Returns the list of bidder ids that placed a bid during resolution.
 */
export async function resolveProxyBids(db, auctionId, sellerId) {
  const bidders = [];

  // Each round either moves the lead to a stronger auto-bid or ends, so
  // this terminates quickly; the cap is just a safety net.
  for (let round = 0; round < 50; round++) {
    const state = await db.query(
      "SELECT current_highest_bid, current_highest_bidder_id, min_increment FROM auctions WHERE id = $1",
      [auctionId]
    );
    const price = toPaise(state.rows[0].current_highest_bid);
    const step = toPaise(state.rows[0].min_increment);
    const leader = state.rows[0].current_highest_bidder_id;

    // Strongest auto-bid (earliest wins ties) that can still beat the price.
    const challengerRes = await db.query(
      `SELECT ab.bidder_id, ab.max_amount
       FROM auto_bids ab
       JOIN users u ON u.id = ab.bidder_id AND NOT u.is_banned
       WHERE ab.auction_id = $1 AND ab.bidder_id <> $2 AND ab.bidder_id <> $3
         AND ab.max_amount >= $4
       ORDER BY ab.max_amount DESC, ab.created_at ASC
       LIMIT 1`,
      [auctionId, leader ?? 0, sellerId, toRupees(price + step)]
    );
    const challenger = challengerRes.rows[0];
    if (!challenger) break;

    const challengerMax = toPaise(challenger.max_amount);
    let leaderMax = null;
    if (leader) {
      const own = await db.query("SELECT max_amount FROM auto_bids WHERE auction_id = $1 AND bidder_id = $2", [
        auctionId,
        leader,
      ]);
      if (own.rows[0]) leaderMax = toPaise(own.rows[0].max_amount);
    }

    if (leaderMax !== null && leaderMax >= challengerMax) {
      // The leader's auto-bid is at least as high, so the leader keeps the
      // lead (ties go to whoever led first). The challenger's maximum is
      // shown as their bid when the leader can still top it legally.
      if (leaderMax >= challengerMax + step) {
        await recordBid(db, auctionId, challenger.bidder_id, challengerMax);
        await recordBid(db, auctionId, leader, challengerMax + step);
        bidders.push(challenger.bidder_id, leader);
      } else {
        await recordBid(db, auctionId, leader, leaderMax);
        bidders.push(leader);
      }
      continue;
    }

    // The challenger's auto-bid is higher: it takes the lead, paying only
    // one increment more than the leader was willing to go.
    const leaderCeiling = leaderMax ?? price;
    if (leaderMax !== null && leaderMax >= price + step && challengerMax >= leaderMax + step) {
      await recordBid(db, auctionId, leader, leaderMax);
      await recordBid(db, auctionId, challenger.bidder_id, leaderMax + step);
      bidders.push(leader, challenger.bidder_id);
    } else {
      const newPrice = Math.min(challengerMax, Math.max(price + step, leaderCeiling + step));
      await recordBid(db, auctionId, challenger.bidder_id, newPrice);
      bidders.push(challenger.bidder_id);
    }
  }

  // Auto-bids that can no longer beat the price are used up.
  const final = await db.query(
    "SELECT current_highest_bid, current_highest_bidder_id, min_increment FROM auctions WHERE id = $1",
    [auctionId]
  );
  const { current_highest_bid: finalPrice, current_highest_bidder_id: finalLeader, min_increment: step } = final.rows[0];
  await db.query(
    `DELETE FROM auto_bids
     WHERE auction_id = $1 AND bidder_id <> $2 AND max_amount < $3::numeric + $4::numeric`,
    [auctionId, finalLeader ?? 0, finalPrice, step]
  );

  return { bidders, finalLeader, finalPrice: Number(finalPrice) };
}

/**
 * Sends the notifications and live event for everything that happened in
 * one bidding transaction (a manual bid plus any auto-bid replies).
 * Runs on the transaction's client, so it is delivered only on COMMIT.
 */
export async function announceBids(
  db,
  { auction, auctionId, involved, autoBidders = [], finalLeader, finalPrice, endsAt, extended }
) {
  const outbid = new Set([auction.current_highest_bidder_id, ...involved].filter(Boolean));
  outbid.delete(finalLeader);
  outbid.delete(auction.seller_id);

  for (const userId of outbid) {
    const hadAuto = await db.query("SELECT 1 FROM auto_bids WHERE auction_id = $1 AND bidder_id = $2", [
      auctionId,
      userId,
    ]);
    await createNotification(db, {
      userId,
      auctionId,
      type: "OUTBID",
      title: `You've been outbid on "${auction.title}"`,
      body:
        hadAuto.rowCount === 0 && autoBidders.includes(userId)
          ? `Your auto-bid limit was reached. The highest bid is now ${inr(finalPrice)}.`
          : `The new highest bid is ${inr(finalPrice)}. Bid again to take the lead.`,
    });
  }

  await createNotification(db, {
    userId: auction.seller_id,
    auctionId,
    type: "NEW_BID",
    title: `New bid on "${auction.title}"`,
    body: `The highest bid is now ${inr(finalPrice)}.`,
  });

  // Bidder names are already public in each auction's bid history.
  const leader = await db.query("SELECT name FROM users WHERE id = $1", [finalLeader]);
  await publishEvent(db, {
    kind: "bid",
    auction_id: auctionId,
    title: auction.title,
    bidder_name: leader.rows[0]?.name || "Someone",
    amount: finalPrice,
    bidder_id: finalLeader,
    ends_at: endsAt,
    extended: Boolean(extended),
  });
}
