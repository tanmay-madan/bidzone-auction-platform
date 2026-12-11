# Load test report

200 users bid on the same auction for 20 seconds, all competing for one row lock.

| Metric | Result |
| :--- | :--- |
| Bid requests | 6,291 in 20.4 s (308 per second) |
| Accepted bids | 138 |
| Rejected as too low (409, expected under contention) | 6,214 |
| Rate limited (429) | 0 |
| Server errors (5xx) | 0 |
| Latency p50 / p95 / p99 | 351 / 524 / 661 ms |
| Every accepted bid at least one increment above the previous | Yes |
| Auction price and leader match the top bid | Yes |
| Two accepted bids with the same amount | 0 |
| Final price | ₹42,300 |

Result: **PASSED**

Environment: 2 CPU cores, Node v22.23.4, API and PostgreSQL on the same machine, run on 2026-11-23.
