// =============================================================================
// Marketplace feature suite: auto-bid (proxy bidding), watchlist and
// reminders, payments, reviews, admin moderation, email verification and
// password reset, categories and galleries.
//
// Needs a running API (API_URL) and direct database access (DB_* or
// DATABASE_URL) to mint email tokens, exactly like the CI suites.
//   node scripts/features-test.js
// =============================================================================

import pool from "../src/db/pool.js";
import { issueToken } from "../src/services/mailer.js";
import { sendEndingSoonReminders } from "../src/controllers/market.controller.js";

const API = process.env.API_URL || "http://localhost:5000/api";
const RUN = Date.now();
let passed = 0;
let failed = 0;

function check(condition, label, detail = "") {
  if (condition) {
    passed++;
    console.log(`  ✓ ${label}`);
  } else {
    failed++;
    console.log(`  ✗ ${label} ${detail}`);
  }
}

async function call(method, path, { token, body } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, body: data };
}

async function user(tag) {
  const email = `feat-${tag}-${RUN}@test.com`;
  const r = await call("POST", "/auth/register", { body: { name: `Feat ${tag}`, email, password: "password123" } });
  return { token: r.body.token, id: r.body.user.id, email };
}

async function login(email, password = "password123") {
  return call("POST", "/auth/login", { body: { email, password } });
}

async function auction(seller, { price = 1000, step = 100, endsInMs = 60 * 60 * 1000, ...extra } = {}) {
  const r = await call("POST", "/auctions", {
    token: seller.token,
    body: {
      title: `Feature test ${RUN} ${Math.random().toString(36).slice(2, 7)}`,
      description: "created by features-test",
      starting_price: price,
      min_increment: step,
      starts_at: new Date(Date.now() - 1000).toISOString(),
      ends_at: new Date(Date.now() + endsInMs).toISOString(),
      category: "electronics",
      ...extra,
    },
  });
  return r.body.id;
}

const state = async (id) => (await call("GET", `/auctions/${id}`)).body.auction;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function bidsOf(auctionId) {
  const r = await pool.query(
    "SELECT bidder_id, amount::float AS amount FROM bids WHERE auction_id = $1 AND status = 'ACCEPTED' ORDER BY created_at, id",
    [auctionId]
  );
  return r.rows;
}

async function autoBidSuite() {
  console.log("\n[1] Auto-bid (proxy bidding)");
  const [seller, a, b, c, d] = await Promise.all(["seller", "a", "b", "c", "d"].map(user));
  const id = await auction(seller);

  let r = await call("PUT", `/auctions/${id}/auto-bid`, { token: a.token, body: { max_amount: 2000 } });
  let s = await state(id);
  check(r.status === 200 && r.body.leading, "A's auto-bid takes the lead");
  check(Number(s.current_highest_bid) === 1100 && s.current_highest_bidder_id === a.id, "A pays only one increment (1100), not the maximum");

  r = await call("POST", `/auctions/${id}/bids`, { token: b.token, body: { amount: 1500 } });
  s = await state(id);
  check(r.status === 201 && r.body.outbid_by_auto_bid === true, "B's manual bid is accepted but flagged as outbid by an auto-bid");
  check(Number(s.current_highest_bid) === 1600 && s.current_highest_bidder_id === a.id, "A's auto-bid answers at 1600 inside the same transaction");

  r = await call("PUT", `/auctions/${id}/auto-bid`, { token: b.token, body: { max_amount: 1800 } });
  s = await state(id);
  check(r.status === 200 && r.body.leading === false, "B's lower auto-bid is told it is not leading");
  check(Number(s.current_highest_bid) === 1900 && s.current_highest_bidder_id === a.id, "A defends: B's max 1800 shown, A at 1900");

  r = await call("PUT", `/auctions/${id}/auto-bid`, { token: c.token, body: { max_amount: 3000 } });
  s = await state(id);
  check(Number(s.current_highest_bid) === 2100 && s.current_highest_bidder_id === c.id, "C's higher auto-bid wins at A's max plus one increment (2100)");
  const aAuto = await pool.query("SELECT 1 FROM auto_bids WHERE auction_id = $1 AND bidder_id = $2", [id, a.id]);
  check(aAuto.rowCount === 0, "A's used-up auto-bid is removed");

  r = await call("PUT", `/auctions/${id}/auto-bid`, { token: a.token, body: { max_amount: 2150 } });
  check(r.status === 409 && r.body.error === "BID_TOO_LOW", "an auto-bid limit below price + increment is rejected");

  r = await call("PUT", `/auctions/${id}/auto-bid`, { token: d.token, body: { max_amount: 3000 } });
  s = await state(id);
  check(Number(s.current_highest_bid) === 3000 && s.current_highest_bidder_id === c.id, "equal maximums: the earlier auto-bid (C) keeps the lead");

  r = await call("PUT", `/auctions/${id}/auto-bid`, { token: seller.token, body: { max_amount: 5000 } });
  check(r.status === 403, "the seller cannot set an auto-bid");

  const history = await bidsOf(id);
  const ordered = history.every((bid, i) => i === 0 || bid.amount >= history[i - 1].amount + 100);
  check(ordered, "every recorded bid is at least one increment above the previous one");

  const notes = await pool.query(
    "SELECT body FROM notifications WHERE user_id = $1 AND auction_id = $2 AND type = 'OUTBID' ORDER BY id DESC LIMIT 1",
    [a.id, id]
  );
  check(/auto-bid limit/.test(notes.rows[0]?.body || ""), "A is told their auto-bid limit was reached");

  r = await call("DELETE", `/auctions/${id}/auto-bid`, { token: c.token });
  const me = await call("GET", `/auctions/${id}/me`, { token: c.token });
  check(r.status === 200 && me.body.auto_bid === null, "auto-bid can be turned off");

  // Race: two auto-bids against 20 simultaneous manual bids.
  console.log("    racing 20 manual bids against 2 auto-bids...");
  const race = await auction(seller, { price: 10000, step: 100 });
  const [p1, p2] = await Promise.all(["p1", "p2"].map(user));
  await call("PUT", `/auctions/${race}/auto-bid`, { token: p1.token, body: { max_amount: 12000 } });
  await call("PUT", `/auctions/${race}/auto-bid`, { token: p2.token, body: { max_amount: 13050 } });
  const crowd = await Promise.all(Array.from({ length: 20 }, (_, i) => user(`crowd${i}`)));
  await Promise.all(crowd.map((u, i) => call("POST", `/auctions/${race}/bids`, { token: u.token, body: { amount: 12000 + i * 150 } })));
  const raced = await bidsOf(race);
  s = await state(race);
  const top = raced[raced.length - 1];
  check(raced.every((bid, i) => i === 0 || bid.amount >= raced[i - 1].amount + 100), "under contention, the bid sequence still respects the increment rule");
  check(Number(s.current_highest_bid) === top.amount && s.current_highest_bidder_id === top.bidder_id, "auction state matches the top recorded bid");
}

async function watchlistSuite() {
  console.log("\n[2] Watchlist and ending-soon reminders");
  const [seller, w] = await Promise.all(["wseller", "watcher"].map(user));
  const id = await auction(seller, { endsInMs: 10 * 60 * 1000 });

  let r = await call("POST", `/auctions/${id}/watch`, { token: w.token });
  const me = await call("GET", `/auctions/${id}/me`, { token: w.token });
  const list = await call("GET", "/watchlist", { token: w.token });
  check(r.status === 200 && me.body.watching === true, "watching an auction works");
  check(list.body.auctions.some((x) => x.id === id), "it appears in the watchlist");
  check((await state(id)).watch_count === 1, "watch count is shown on the auction");

  await sendEndingSoonReminders(15);
  await sendEndingSoonReminders(15);
  const notes = await pool.query(
    "SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1 AND auction_id = $2 AND type = 'ENDING_SOON'",
    [w.id, id]
  );
  check(notes.rows[0].n === 1, "the watcher gets exactly one 'ending soon' reminder");

  r = await call("DELETE", `/auctions/${id}/watch`, { token: w.token });
  check(r.status === 200 && r.body.watching === false, "unwatching works");
}

async function paymentSuite() {
  console.log("\n[3] Payments and reviews");
  const [seller, winner, other] = await Promise.all(["pseller", "winner", "other"].map(user));
  const id = await auction(seller, { endsInMs: 3000 });
  await call("POST", `/auctions/${id}/bids`, { token: winner.token, body: { amount: 1100 } });

  let r = await call("POST", `/auctions/${id}/payment/order`, { token: winner.token });
  check(r.status === 409 && r.body.error === "NOT_SETTLED", "payment opens only after the auction closes");

  await sleep(3500);
  await call("POST", `/auctions/${id}/settle`, { token: seller.token });

  r = await call("POST", `/auctions/${id}/payment/order`, { token: other.token });
  check(r.status === 403, "only the winner can pay");

  r = await call("POST", `/auctions/${id}/review`, { token: winner.token, body: { rating: 5 } });
  check(r.status === 403, "reviews need a completed payment");

  const order = await call("POST", `/auctions/${id}/payment/order`, { token: winner.token });
  const again = await call("POST", `/auctions/${id}/payment/order`, { token: winner.token });
  check(order.status === 200 && order.body.amount === 1100, "the winner gets an order for the winning amount");
  check(again.body.order_id === order.body.order_id, "a repeated request reuses the same order");

  if (order.body.mode === "demo") {
    r = await call("POST", `/auctions/${id}/payment/verify`, { token: winner.token, body: {} });
    check(r.status === 200 && r.body.status === "PAID", "demo payment completes");
    r = await call("POST", `/auctions/${id}/payment/verify`, { token: winner.token, body: {} });
    check(r.status === 200 && /Already paid/.test(r.body.message), "paying twice is a no-op");
    r = await call("POST", `/auctions/${id}/payment/order`, { token: winner.token });
    check(r.status === 409 && r.body.error === "ALREADY_PAID", "no new order after payment");
  } else {
    r = await call("POST", `/auctions/${id}/payment/verify`, {
      token: winner.token,
      body: { razorpay_order_id: order.body.order_id, razorpay_payment_id: "pay_fake", razorpay_signature: "0".repeat(64) },
    });
    check(r.status === 400 && r.body.error === "INVALID_SIGNATURE", "a forged Razorpay signature is rejected");
    await pool.query("UPDATE payments SET status = 'PAID', paid_at = now() WHERE auction_id = $1", [id]);
  }

  const sellerNote = await pool.query(
    "SELECT 1 FROM notifications WHERE user_id = $1 AND auction_id = $2 AND type = 'PAYMENT_RECEIVED'",
    [seller.id, id]
  );
  check(order.body.mode !== "demo" || sellerNote.rowCount === 1, "the seller is notified of the payment");

  r = await call("POST", `/auctions/${id}/review`, { token: winner.token, body: { rating: 6 } });
  check(r.status === 400, "ratings outside 1 to 5 are rejected");
  r = await call("POST", `/auctions/${id}/review`, { token: winner.token, body: { rating: 5, comment: "Great seller, fast delivery." } });
  check(r.status === 201, "the winner can review the seller");
  r = await call("POST", `/auctions/${id}/review`, { token: winner.token, body: { rating: 1 } });
  check(r.status === 409, "only one review per purchase");

  const profile = await call("GET", `/users/${seller.id}`);
  check(profile.body.stats?.rating === 5 && profile.body.reviews.length === 1, "the public profile shows the rating and review");
  check(profile.body.user && !("email" in profile.body.user), "the public profile never exposes the email");
}

async function adminSuite() {
  console.log("\n[4] Admin moderation");
  const admin = (await login("demo@bidzone.local")).body.token;
  const [plain, target, seller] = await Promise.all(["plain", "target", "aseller"].map(user));

  let r = await call("GET", "/admin/stats", { token: plain.token });
  check(r.status === 403, "regular users cannot open the admin API");
  r = await call("GET", "/admin/stats", { token: admin });
  check(r.status === 200 && typeof r.body.stats.users === "number", "admins see platform statistics");

  r = await call("POST", `/admin/users/${target.id}/ban`, { token: admin, body: { banned: true } });
  check(r.status === 200, "admin suspends an account");
  r = await call("GET", "/auth/me", { token: target.token });
  check(r.status === 403 && r.body.error === "ACCOUNT_SUSPENDED", "the suspended user's existing session stops working at once");
  r = await login(target.email);
  check(r.status === 403, "the suspended user cannot log in");
  await call("POST", `/admin/users/${target.id}/ban`, { token: admin, body: { banned: false } });
  r = await call("GET", "/auth/me", { token: target.token });
  check(r.status === 200, "restoring the account brings the session back");

  const adminId = (await call("GET", "/auth/me", { token: admin })).body.user.id;
  r = await call("POST", `/admin/users/${adminId}/ban`, { token: admin, body: { banned: true } });
  check(r.status === 400, "admins cannot suspend themselves");

  const id = await auction(seller);
  await call("POST", `/auctions/${id}/bids`, { token: target.token, body: { amount: 1100 } });
  r = await call("POST", `/admin/auctions/${id}/remove`, { token: admin, body: { reason: "Counterfeit item" } });
  check(r.status === 200, "admin removes a listing");
  const removed = await state(id);
  check(removed.status === "REMOVED" && removed.removed_reason === "Counterfeit item", "the listing shows as removed with the reason");
  r = await call("POST", `/auctions/${id}/bids`, { token: target.token, body: { amount: 1300 } });
  check(r.status === 409 && r.body.code === "AUCTION_CLOSED", "bidding stops on a removed listing");
  const listing = await call("GET", "/auctions");
  check(!listing.body.auctions.some((x) => x.id === id), "removed listings are hidden from browsing");

  const unsold = await auction(seller, { endsInMs: 2000 });
  const withBid = await auction(seller, { endsInMs: 2000 });
  await call("POST", `/auctions/${withBid}/bids`, { token: target.token, body: { amount: 1100 } });
  await sleep(2500);
  r = await call("POST", "/admin/auctions/relist-unsold", { token: plain.token });
  check(r.status === 403, "only admins can relist auctions");
  r = await call("POST", "/admin/auctions/relist-unsold", { token: admin });
  const reopened = await state(unsold);
  const kept = await state(withBid);
  check(r.status === 200 && reopened.status === "ACTIVE" && new Date(reopened.ends_at) > new Date(), "ended auctions with no bids are relisted");
  check(kept.status === "CLOSED", "auctions that received bids are never relisted");
  check((await state(id)).status === "REMOVED", "removed listings are never relisted");
}

async function authSuite() {
  console.log("\n[5] Email verification and password reset");
  const u = await user("auth");

  let r = await call("GET", "/auth/me", { token: u.token });
  check(r.body.user.email_verified === false, "new accounts start unverified");
  const verify = await issueToken(pool, u.id, "VERIFY_EMAIL", 60);
  r = await call("POST", "/auth/verify-email", { body: { token: verify } });
  check(r.status === 200, "the emailed link confirms the address");
  r = await call("POST", "/auth/verify-email", { body: { token: verify } });
  check(r.status === 400, "a confirmation link works only once");

  r = await call("POST", "/auth/forgot-password", { body: { email: `nobody-${RUN}@test.com` } });
  const known = await call("POST", "/auth/forgot-password", { body: { email: u.email } });
  check(r.status === 200 && r.body.message === known.body.message, "forgot-password answers the same for unknown emails");

  // Sessions are cut off by the second; wait so the old token is older.
  await sleep(1100);
  const reset = await issueToken(pool, u.id, "RESET_PASSWORD", 30);
  r = await call("POST", "/auth/reset-password", { body: { token: reset, password: "short" } });
  check(r.status === 400, "weak new passwords are rejected");
  r = await call("POST", "/auth/reset-password", { body: { token: reset, password: "newpassword456" } });
  check(r.status === 200, "the reset link sets a new password");
  r = await call("GET", "/auth/me", { token: u.token });
  check(r.status === 401, "every old session is signed out after a reset");
  r = await login(u.email, "newpassword456");
  check(r.status === 200, "login works with the new password");
  r = await call("POST", "/auth/reset-password", { body: { token: reset, password: "another789" } });
  check(r.status === 400, "a reset link works only once");

  const fresh = r.status === 400 ? (await login(u.email, "newpassword456")).body.token : null;
  await sleep(1100);
  r = await call("PUT", "/profile/password", { token: fresh, body: { current_password: "newpassword456", new_password: "finalpass999" } });
  check(r.status === 200 && typeof r.body.token === "string", "changing the password returns a fresh token");
  const meNew = await call("GET", "/auth/me", { token: r.body.token });
  const meOld = await call("GET", "/auth/me", { token: fresh });
  check(meNew.status === 200 && meOld.status === 401, "the new token works and the old one is revoked");
}

async function catalogueSuite() {
  console.log("\n[6] Categories and photo galleries");
  const seller = await user("cat");
  const base = {
    title: "Gallery item",
    starting_price: 500,
    min_increment: 50,
    starts_at: new Date().toISOString(),
    ends_at: new Date(Date.now() + 3600e3).toISOString(),
  };
  let r = await call("POST", "/auctions", { token: seller.token, body: { ...base, category: "spaceships" } });
  check(r.status === 400, "unknown categories are rejected");
  r = await call("POST", "/auctions", { token: seller.token, body: { ...base, gallery: Array(5).fill("https://example.com/a.jpg") } });
  check(r.status === 400, "more than 4 extra photos are rejected");
  r = await call("POST", "/auctions", { token: seller.token, body: { ...base, gallery: ["javascript:alert(1)"] } });
  check(r.status === 400, "gallery links must be http(s)");
  r = await call("POST", "/auctions", {
    token: seller.token,
    body: { ...base, category: "art", gallery: ["https://example.com/a.jpg", "https://example.com/b.jpg"] },
  });
  const created = await state(r.body.id);
  check(created.category === "art" && created.gallery.length === 2, "category and gallery are saved");
  const filtered = await call("GET", "/auctions?category=art");
  check(filtered.body.auctions.every((x) => x.category === "art"), "browsing by category returns only that category");
}

async function main() {
  console.log(`BidZone feature suite against ${API}`);
  for (const suite of [autoBidSuite, watchlistSuite, paymentSuite, adminSuite, authSuite, catalogueSuite]) {
    try {
      await suite();
    } catch (err) {
      failed++;
      console.log(`  ✗ ${suite.name} crashed: ${err.stack}`);
    }
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  console.log(failed ? ">>> FEATURE TESTS FAILED" : ">>> ALL FEATURE TESTS PASSED!");
  await pool.end();
  process.exitCode = failed ? 1 : 0;
}

main();
