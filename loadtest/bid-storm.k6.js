// k6 load test: many users bidding on the SAME auction at the same time.
// This is the worst case for an auction system: every request competes
// for one row lock. Run against a test deployment, never production.
//
//   k6 run -e API_URL=http://localhost:5000/api -e TOKENS_FILE=tokens.json -e AUCTION_ID=1 loadtest/bid-storm.k6.js
//
// Create TOKENS_FILE and the auction with: node backend/scripts/load-test.js --prepare-k6
// Afterwards check integrity with: node backend/scripts/consistency-check.js

import http from "k6/http";
import { check } from "k6";
import { Counter, Trend } from "k6/metrics";

const API = __ENV.API_URL || "http://localhost:5000/api";
const AUCTION = __ENV.AUCTION_ID;
const tokens = JSON.parse(open(__ENV.TOKENS_FILE || "tokens.json"));

const accepted = new Counter("bids_accepted");
const rejected = new Counter("bids_rejected_too_low");
const bidLatency = new Trend("bid_latency_ms", true);

export const options = {
  scenarios: {
    storm: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: "10s", target: Math.min(tokens.length, 200) },
        { duration: "30s", target: Math.min(tokens.length, 200) },
        { duration: "5s", target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"], // no 5xx or network errors
    bid_latency_ms: ["p(95)<1500"],
  },
};

export default function () {
  const token = tokens[(__VU - 1) % tokens.length];
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
  const current = http.get(`${API}/auctions/${AUCTION}`).json("auction");
  const amount = Number(current.current_highest_bid) + Number(current.min_increment) * (1 + Math.floor(Math.random() * 3));
  const res = http.post(`${API}/auctions/${AUCTION}/bids`, JSON.stringify({ amount }), {
    headers: { ...headers, "Idempotency-Key": `${__VU}-${__ITER}-${Date.now()}` },
    responseCallback: http.expectedStatuses(201, 409, 429),
  });
  bidLatency.add(res.timings.duration);
  if (res.status === 201) accepted.add(1);
  if (res.status === 409) rejected.add(1);
  check(res, { "no server error": (r) => r.status < 500 });
}
