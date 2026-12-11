// =============================================================================
// Bid-storm load test (no extra tools needed).
//
// N users hammer ONE auction for D seconds: every request competes for the
// same row lock, which is the hardest case for an auction system. Then the
// auction's bids are checked in the database: strictly increasing by the
// minimum increment, and the auction's price/leader matching the top bid.
//
//   node scripts/load-test.js                      # 200 users, 20 seconds
//   node scripts/load-test.js --users 500 --seconds 30 --report ../docs/load-test-report.md
//   node scripts/load-test.js --prepare-k6         # writes tokens.json for loadtest/bid-storm.k6.js
// =============================================================================

import fs from "fs";
import os from "os";
import pool from "../src/db/pool.js";

const API = process.env.API_URL || "http://localhost:5000/api";
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const USERS = Number(opt("users", 200));
const SECONDS = Number(opt("seconds", 20));
const REPORT = opt("report", null);
const RUN = Date.now();

async function call(method, path, token, body, extraHeaders = {}) {
  const started = performance.now();
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extraHeaders },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, ms: performance.now() - started };
}

async function register(i) {
  const r = await call("POST", "/auth/register", null, {
    name: `Load ${i}`,
    email: `load-${RUN}-${i}@test.com`,
    password: "password123",
  });
  if (!r.data.token) throw new Error(`register failed (${r.status}): ${JSON.stringify(r.data)}`);
  return r.data.token;
}

async function inBatches(count, size, fn) {
  const out = [];
  for (let i = 0; i < count; i += size) {
    out.push(...(await Promise.all(Array.from({ length: Math.min(size, count - i) }, (_, j) => fn(i + j)))));
  }
  return out;
}

const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] || 0;

async function setup() {
  const seller = await register("seller");
  const auction = await call("POST", "/auctions", seller, {
    title: `Load test ${new Date(RUN).toISOString()}`,
    starting_price: 10000,
    min_increment: 100,
    starts_at: new Date(Date.now() - 1000).toISOString(),
    ends_at: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
    category: "other",
  });
  process.stdout.write(`Registering ${USERS} bidders… `);
  const tokens = await inBatches(USERS, 25, register);
  console.log("done");
  return { auctionId: auction.data.id, tokens };
}

async function storm(auctionId, tokens) {
  const latencies = [];
  const statuses = {};
  const deadline = Date.now() + SECONDS * 1000;
  // Two auto-bids join the fight, so proxy bidding is under load too.
  await call("PUT", `/auctions/${auctionId}/auto-bid`, tokens[0], { max_amount: 25000 });
  await call("PUT", `/auctions/${auctionId}/auto-bid`, tokens[1], { max_amount: 40000 });

  async function bidder(token, i) {
    let n = 0;
    while (Date.now() < deadline) {
      const state = await call("GET", `/auctions/${auctionId}`);
      const a = state.data.auction;
      const amount = Number(a.current_highest_bid) + Number(a.min_increment) * (1 + Math.floor(Math.random() * 3));
      const r = await call("POST", `/auctions/${auctionId}/bids`, token, { amount }, { "Idempotency-Key": `${i}-${n++}` });
      latencies.push(r.ms);
      statuses[r.status] = (statuses[r.status] || 0) + 1;
    }
  }

  const started = Date.now();
  console.log(`Storming auction #${auctionId} with ${USERS} users for ${SECONDS}s…`);
  await Promise.all(tokens.map((t, i) => bidder(t, i)));
  const elapsed = (Date.now() - started) / 1000;
  latencies.sort((x, y) => x - y);
  return { latencies, statuses, elapsed };
}

async function verify(auctionId) {
  const bids = await pool.query(
    `SELECT amount::float AS amount, bidder_id FROM bids
     WHERE auction_id = $1 AND status = 'ACCEPTED' ORDER BY created_at, id`,
    [auctionId]
  );
  const auction = await pool.query(
    "SELECT current_highest_bid::float AS price, current_highest_bidder_id AS leader, min_increment::float AS step FROM auctions WHERE id = $1",
    [auctionId]
  );
  const { price, leader, step } = auction.rows[0];
  const rows = bids.rows;
  const increasing = rows.every((b, i) => i === 0 || b.amount >= rows[i - 1].amount + step - 1e-9);
  const top = rows[rows.length - 1];
  const matches = top && top.amount === price && top.bidder_id === leader;
  const dupes = await pool.query(
    `SELECT COUNT(*)::int AS n FROM (SELECT amount FROM bids WHERE auction_id = $1 AND status = 'ACCEPTED'
     GROUP BY amount HAVING COUNT(*) > 1) d`,
    [auctionId]
  );
  return { accepted: rows.length, increasing, matches, duplicateAmounts: dupes.rows[0].n, finalPrice: price };
}

async function main() {
  if (args.includes("--prepare-k6")) {
    const { auctionId, tokens } = await setup();
    fs.writeFileSync("tokens.json", JSON.stringify(tokens));
    console.log(`Wrote tokens.json (${tokens.length} users). Auction id: ${auctionId}`);
    await pool.end();
    return;
  }

  const { auctionId, tokens } = await setup();
  const { latencies, statuses, elapsed } = await storm(auctionId, tokens);
  const check = await verify(auctionId);
  const total = latencies.length;
  const errors = Object.entries(statuses).filter(([s]) => Number(s) >= 500).reduce((n, [, c]) => n + c, 0);
  const passed = errors === 0 && check.increasing && check.matches && check.duplicateAmounts === 0;

  const lines = [
    "# Load test report",
    "",
    `${USERS} users bid on the same auction for ${SECONDS} seconds, all competing for one row lock.`,
    "",
    "| Metric | Result |",
    "| :--- | :--- |",
    `| Bid requests | ${total.toLocaleString("en-IN")} in ${elapsed.toFixed(1)} s (${(total / elapsed).toFixed(0)} per second) |`,
    `| Accepted bids | ${check.accepted.toLocaleString("en-IN")} |`,
    `| Rejected as too low (409, expected under contention) | ${(statuses[409] || 0).toLocaleString("en-IN")} |`,
    `| Rate limited (429) | ${(statuses[429] || 0).toLocaleString("en-IN")} |`,
    `| Server errors (5xx) | ${errors} |`,
    `| Latency p50 / p95 / p99 | ${pct(latencies, 50).toFixed(0)} / ${pct(latencies, 95).toFixed(0)} / ${pct(latencies, 99).toFixed(0)} ms |`,
    `| Every accepted bid at least one increment above the previous | ${check.increasing ? "Yes" : "**No**"} |`,
    `| Auction price and leader match the top bid | ${check.matches ? "Yes" : "**No**"} |`,
    `| Two accepted bids with the same amount | ${check.duplicateAmounts} |`,
    `| Final price | ₹${check.finalPrice.toLocaleString("en-IN")} |`,
    "",
    `Result: **${passed ? "PASSED" : "FAILED"}**`,
    "",
    `Environment: ${os.cpus().length} CPU cores, Node ${process.version}, API and PostgreSQL on the same machine, run on ${new Date().toISOString().slice(0, 10)}.`,
    "",
  ];
  const report = lines.join("\n");
  console.log(`\n${report}`);
  if (REPORT) {
    fs.writeFileSync(REPORT, report);
    console.log(`Saved ${REPORT}`);
  }
  console.log(passed ? ">>> LOAD TEST PASSED" : ">>> LOAD TEST FAILED");
  process.exitCode = passed ? 0 : 1;
  await pool.end();
}

main().catch(async (err) => {
  console.error(err);
  process.exitCode = 1;
  await pool.end().catch(() => {});
});
