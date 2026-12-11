<p align="center">
  <img src="frontend/public/favicon.svg" alt="BidZone logo" width="96" />
</p>

<h1 align="center">BidZone</h1>

<p align="center"><b>High-Concurrency Real-Time Auction Platform</b><br/>Every bid lands. Exactly once.</p>
<p align="center">
  <a href="https://bidzone-auction-platform.vercel.app"><b>🔴 Live Demo</b></a> ·
  Login: <code>demo@bidzone.local</code> / <code>password123</code>
</p>

<p align="center">

[![Live Demo](https://img.shields.io/badge/Live%20Demo-Open%20BidZone-ff4d4d?style=flat&logo=vercel)](https://bidzone-auction-platform.vercel.app)
[![BidZone Automated CI](https://github.com/tanmay-madan/bidzone-auction-platform/actions/workflows/ci.yml/badge.svg)](https://github.com/tanmay-madan/bidzone-auction-platform/actions/workflows/ci.yml)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16%2B-blue.svg)
![Node.js](https://img.shields.io/badge/Node.js-20%2B-green.svg)
![React](https://img.shields.io/badge/React-19-61dafb.svg)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ed.svg)
[![Render](https://img.shields.io/badge/API-Render-46e3b7.svg)](https://bidzone-api.onrender.com/api/health)
[![Vercel](https://img.shields.io/badge/Frontend-Vercel-000000.svg)](https://bidzone-auction-platform.vercel.app)
![Neon](https://img.shields.io/badge/Database-Neon-00e599.svg)
![Brevo](https://img.shields.io/badge/Email-Brevo-0b996e.svg)
[![Swagger](https://img.shields.io/badge/API%20Docs-Swagger-85ea2d.svg)](https://bidzone-api.onrender.com/api/docs)

</p>

> A full-stack, real-time auction platform engineered to guarantee state consistency under high-frequency concurrent bidding, using database-level concurrency control, transaction-scoped event delivery, advisory-lock settlement and empirical performance benchmarking.

![BidZone home page](docs/screenshots/home-dark.jpg)

### Try It Live

| | Link |
| :--- | :--- |
| 🌐 **Web app** | [bidzone-auction-platform.vercel.app](https://bidzone-auction-platform.vercel.app) |
| 📘 **Interactive API docs** | [bidzone-api.onrender.com/api/docs](https://bidzone-api.onrender.com/api/docs) |
| 💓 **Health check** | [bidzone-api.onrender.com/api/health](https://bidzone-api.onrender.com/api/health) |

| Role | Email | Password |
| :--- | :--- | :--- |
| Admin / evaluator | `demo@bidzone.local` | `password123` |
| Seller | `alice@bidzone.local` | `password123` |
| Bidders | `bob@bidzone.local`, `charlie@bidzone.local` | `password123` |

> **Tip:** open the site in two browsers as `bob` and `charlie` and bid on the same item to watch prices update live. The free API sleeps when idle, so the first load can take about 50 seconds.

---

## Table of Contents

1. [Problem Statement & Technical Highlights](#1-problem-statement--technical-highlights)
2. [Feature Overview](#2-feature-overview)
3. [Screenshots](#3-screenshots)
4. [Technology Stack](#4-technology-stack)
5. [Architecture & Data Model](#5-architecture--data-model)
6. [Concurrency Control Design](#6-concurrency-control-design)
7. [One-Command Setup (Docker Compose)](#7-one-command-setup-docker-compose)
8. [Local Development Setup (Manual)](#8-local-development-setup-manual)
9. [Verification & Test Suite Execution](#9-verification--test-suite-execution)
10. [Empirical Findings & Benchmarks](#10-empirical-findings--benchmarks)
11. [API Specification & Error Contract](#11-api-specification--error-contract)
12. [Project Structure](#12-project-structure)
13. [Security Considerations](#13-security-considerations)
14. [Deployment](#14-deployment)

---

## 1. Problem Statement & Technical Highlights

In auction platforms, naive application-level checks (`SELECT current_bid` followed by `UPDATE ...`) produce **lost-update race conditions** when concurrent users bid in the same millisecond. Multiple bids at identical prices get accepted, or a lower bid overwrites a higher one.

BidZone solves this at the database layer:

* **Pessimistic Concurrency (`SELECT ... FOR UPDATE`):** Exclusive row-level locking inside explicit PostgreSQL transactions serializes all bids on the same auction.
* **Dual-Engine Architecture & OCC Benchmark:** An **Optimistic Concurrency Control** engine (`version` column + jittered exponential backoff) benchmarked against pessimistic locking at N = 10, 50 and 200 concurrent bidders.
* **Database-Clock Validation:** Bid eligibility (`starts_at <= now() < ends_at`) is evaluated against PostgreSQL's clock, never the client's or application server's.
* **Anti-Sniping Engine:** Bids submitted within the final 2 minutes extend the auction by 2 minutes inside the same atomic transaction, preventing double-extension races.
* **Exactly-Once Settlement:** A scheduled settlement worker guarded by **PostgreSQL transaction-level advisory locks** (`pg_try_advisory_xact_lock`) and a `settled_at` marker, preventing duplicate winner processing across multi-replica deployments.
* **Idempotency Protection:** Client-generated `Idempotency-Key` headers cache and replay the original response on network retries.
* **Commit-Safe Real-Time Delivery:** Bid and settlement events are emitted with `pg_notify` inside the transaction and delivered to browsers over **Server-Sent Events** only after `COMMIT`, so rolled-back bids are never broadcast.
* **Race-Free Seller Actions:** Editing or deleting an auction locks the same row as bidding, so a seller's change can never overwrite or erase a bid that lands at the same moment.
* **Race-Free Proxy Bidding:** Auto-bids answer each other inside the same row-locked transaction as the bid that triggered them, so automatic bidding is exactly as safe as manual bidding and every recorded bid still respects the minimum increment.
* **End-to-End Marketplace:** Winners pay through Razorpay (signature verified on the server, one payment per auction enforced by the database), then review the seller; admins can suspend accounts and take listings down instantly.
* **Production Hardening:** Strict configuration checks, CORS allow-listing, rate limiting, input validation against database limits and benchmark-only modes that are disabled in production, so the row lock can never be bypassed.

---

## 2. Feature Overview

### Bidding & Auction Lifecycle
| Feature | Description |
| :--- | :--- |
| Concurrency-safe bidding | Row-locked transactions with minimum-increment validation |
| Bid audit trail | Every bid is recorded as `ACCEPTED` or `REJECTED` with a reason code |
| Anti-sniping | Automatic 2-minute extension for late bids |
| Automatic settlement | Expired auctions are closed every 15 seconds (configurable) |
| Winner determination | Highest accepted bid wins; winner, seller and other bidders are notified |
| Safe seller edits | Edits and deletions are allowed only before the first bid, checked under a row lock |
| Auto-bid (proxy bidding) | Set a private maximum; BidZone bids for you one increment at a time, only when someone outbids you |
| Price history | Step chart of every accepted bid with the price lift since opening |

### Real-Time Experience
| Feature | Description |
| :--- | :--- |
| Live price updates | Prices, bid history and countdowns update without a page refresh |
| Notifications | In-app notification centre with unread count for *outbid*, *new bid*, *won*, *sold*, *ended*, *ending soon*, *payment* and *review* events |
| Watchlist reminders | Watchers are reminded once, 15 minutes before an auction closes |
| Live activity feed | Site-wide stream of the latest accepted bids, filled on page load and updated live |
| Urgency signals | *Ending soon* badge in the final hour and *Popular* badge for auctions with three or more bids |
| Live countdowns | Second-by-second timers that turn red in the final two minutes |
| Winner screen | Winner banner and celebration on auction close |

### Marketplace & Accounts
| Feature | Description |
| :--- | :--- |
| Auction management | Create auctions with a live preview; edit or delete before the first bid |
| Photo uploads | Cover photo plus up to 4 more; drag and drop, browse or take a photo on mobile; resized and compressed in the browser, then stored in PostgreSQL |
| Categories | Nine categories with one-tap filters on the Browse page |
| Discovery | Search, status and category filters, sorting by end time, newest, price or popularity, and `Ctrl / ⌘ + K` quick search |
| Watchlist | Save auctions with one tap and see them on a dedicated page |
| Payments | Winners pay with Razorpay (UPI, cards, netbanking); a test checkout runs when no keys are configured |
| Reviews & seller profiles | Winners rate the seller after paying; public seller pages show rating, reviews and listings |
| Admin moderation | Platform statistics, account suspension, listing removal with a reason sent to everyone involved, and one-click relisting of unsold auctions |
| Dashboards | *My Bids* (Winning / Outbid / Won / Lost) and *My Auctions* (seller statistics) |
| Authentication | bcrypt password hashing and JWT-based sessions |
| Account recovery | Email confirmation, forgot password and single-use reset links; a password change signs out other devices |
| Transactional email | Branded HTML emails delivered through Brevo; without an email key, links are written to the server log |
| User profile | Edit name, email, phone, location, bio and profile photo; change password; personal activity statistics |

### Interface
| Feature | Description |
| :--- | :--- |
| Brand identity | Original bidding-paddle logo with a hover animation, favicon, app icons and an installable web manifest |
| Design system | Glassmorphism UI built on Tailwind CSS and CSS variables |
| Motion | Animated background, price count-ups, card spotlight and tilt, scroll reveals and an animated bidding example on sign-in |
| Theming | Light and dark modes, following the system preference by default |
| Responsive layout | Desktop layout and a mobile layout with bottom tab navigation |
| Accessibility | Animations are disabled when the operating system requests reduced motion |
| Error states | Friendly 404 page, inline form validation and automatic sign-out when a session expires |

---

## 3. Screenshots

| Live Bidding (Outbid Notification) | Auction Settlement (Winner View) |
| :---: | :---: |
| ![Live outbid notification](docs/screenshots/auction-live-outbid.jpg) | ![Winner view](docs/screenshots/winner-confetti.jpg) |
| **Auction Page (Light Theme)** | **Browse Auctions** |
| ![Auction page, light theme](docs/screenshots/auction-light.jpg) | ![Browse auctions](docs/screenshots/browse-light.jpg) |
| **Notification Centre** | **Quick Search** |
| ![Notification centre](docs/screenshots/notifications.jpg) | ![Quick search](docs/screenshots/search-ctrl-k.jpg) |
| **Auto-Bid, Gallery & Price History** | **Payment & Review** |
| ![Auto-bid, photo gallery and price chart](docs/screenshots/auto-bid-gallery.jpg) | ![Payment and review](docs/screenshots/payment-review.jpg) |
| **Admin Moderation** | **Seller Profile** |
| ![Admin overview](docs/screenshots/admin-overview.jpg) | ![Seller profile](docs/screenshots/seller-profile.jpg) |
| **Listing an Item (Photos & Categories)** | **User Profile** |
| ![Create listing with photo gallery](docs/screenshots/create-listing.jpg) | ![User profile](docs/screenshots/profile.jpg) |

### Emails & Mobile

Real emails delivered by the live deployment through Brevo, and the mobile layout.

| Confirmation Email | Password Reset Email | Mobile Layout |
| :---: | :---: | :---: |
| <img src="docs/screenshots/email-brevo.jpg" alt="Confirmation email sent through Brevo" width="260" /> | <img src="docs/screenshots/email-reset.jpg" alt="Password reset email sent through Brevo" width="260" /> | <img src="docs/screenshots/mobile.jpg" alt="Mobile layout" width="230" /> |
| Sent on sign-up; the link confirms the address and expires after 24 hours | Sent from *Forgot password*; the link works once and expires after 30 minutes | Responsive layout with bottom tab bar |

*Product images in the app screenshots are generated placeholders. Personal details in the email screenshots are blurred.*

---

## 4. Technology Stack

| Layer | Technology | Responsibility |
| :--- | :--- | :--- |
| Presentation | React 19, Vite, React Router | User interface and client-side routing |
| Styling | Tailwind CSS 3, CSS custom properties | Design system and light/dark theming |
| Application | Node.js 20, Express 4 | REST API, authentication, business rules |
| Data | PostgreSQL 16, `pg` connection pool | Persistence, transactions, locking, `LISTEN/NOTIFY` |
| Real-Time | Server-Sent Events, `pg_notify` | Live bids, settlements and notifications |
| Security | bcrypt, JSON Web Tokens, SHA-256 email tokens | Password hashing, sessions, single-use email links |
| Email | Brevo transactional API (HTTPS) | Confirmation and password reset emails |
| Payments | Razorpay (test mode) with a built-in test checkout | Paying for won auctions |
| API Docs | OpenAPI 3, Swagger UI | Interactive documentation at `/api/docs` |
| Testing | Node test suites, Playwright, k6 | Concurrency, features, load and browser tests |
| Infrastructure | Docker Compose, Nginx, GitHub Actions | Containerised setup, static serving, CI |
| Hosting | Vercel (frontend), Render (API), Neon (PostgreSQL) | Free-tier production deployment |

---

## 5. Architecture & Data Model

### System Architecture
```mermaid
flowchart TD
    Client["React Vite Frontend<br/>(Port 5173 / Nginx)"]
    API["Express.js REST API<br/>(Port 5000)"]
    Hub["Live Events Hub<br/>(LISTEN bidzone_events)"]
    Worker["Settlement Scheduler<br/>(Advisory Locks)"]
    DB[("PostgreSQL 16<br/>(Port 5432)")]

    Client -->|"HTTP + JWT + Idempotency-Key"| API
    API -->|"SELECT ... FOR UPDATE<br/>(Pessimistic Engine)"| DB
    API -->|"UPDATE ... WHERE version = v<br/>(Optimistic Engine)"| DB
    Worker -->|"pg_try_advisory_xact_lock"| DB
    DB -->|"NOTIFY (after COMMIT)"| Hub
    Hub -->|"Server-Sent Events"| Client
```

### Production Deployment
```mermaid
flowchart LR
    User(("User"))
    Vercel["Vercel<br/>React frontend"]
    Render["Render<br/>Express API + SSE<br/>+ settlement scheduler"]
    Neon[("Neon<br/>PostgreSQL")]
    Brevo["Brevo<br/>Transactional email"]
    Inbox(("User's inbox"))

    User -->|"HTTPS"| Vercel
    Vercel -->|"REST + JWT"| Render
    Render -->|"Server-Sent Events"| Vercel
    Render -->|"Direct connection<br/>(LISTEN/NOTIFY)"| Neon
    Render -->|"HTTPS API"| Brevo
    Brevo -->|"Confirm email,<br/>reset password"| Inbox
```

All four services run on free plans. Email goes through Brevo's HTTPS API because Render's free plan blocks the SMTP ports, and the database uses Neon's direct (non-pooled) connection because live updates rely on `LISTEN/NOTIFY`.

### Bid Processing Sequence
```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant A as Express API
    participant D as PostgreSQL
    participant O as Other Clients

    C->>A: POST /api/auctions/:id/bids (JWT, Idempotency-Key)
    A->>D: Look up Idempotency-Key
    alt Key previously processed
        D-->>A: Stored response
        A-->>C: Replay original response
    else New request
        A->>D: BEGIN
        A->>D: SELECT ... FROM auctions WHERE id = :id FOR UPDATE
        Note over D: Row lock acquired. Concurrent bids<br/>on this auction wait in order.
        A->>D: Validate time window (now()) and minimum increment
        A->>D: INSERT bid · UPDATE auction · INSERT notifications · pg_notify
        A->>D: COMMIT
        D-->>O: NOTIFY delivered → SSE (new price, outbid alert)
        A-->>C: 201 Created
    end
```

### Entity-Relationship (ER) Diagram
```mermaid
erDiagram
    USERS ||--o{ AUCTIONS : "creates (seller)"
    USERS ||--o{ BIDS : "places (bidder)"
    AUCTIONS ||--o{ BIDS : "contains"
    USERS ||--o{ NOTIFICATIONS : "receives"
    AUCTIONS ||--o{ NOTIFICATIONS : "references"
    USERS ||--o{ IDEMPOTENCY_KEYS : "holds"
    AUCTIONS ||--o{ IDEMPOTENCY_KEYS : "targets"
    USERS ||--o{ IMAGES : "uploads"
    AUCTIONS ||--o{ AUTO_BIDS : "has"
    USERS ||--o{ AUTO_BIDS : "sets"
    USERS ||--o{ WATCHLIST : "watches"
    AUCTIONS ||--o{ WATCHLIST : "watched in"
    AUCTIONS ||--o| PAYMENTS : "paid by"
    AUCTIONS ||--o| REVIEWS : "reviewed in"
    USERS ||--o{ REVIEWS : "writes / receives"
    USERS ||--o{ AUTH_TOKENS : "owns"

    USERS {
        int id PK
        string name
        string email UK
        string password_hash
        string bio
        string location
        string phone
        string avatar_url
        string role "user | admin"
        boolean is_banned
        timestamptz email_verified_at
        timestamptz tokens_valid_after "session cut-off"
        timestamptz created_at
        timestamptz updated_at
    }

    AUCTIONS {
        int id PK
        int seller_id FK
        string title
        string category
        text_array gallery "extra photos"
        numeric starting_price
        numeric current_highest_bid
        int current_highest_bidder_id FK
        numeric min_increment
        timestamptz starts_at
        timestamptz ends_at
        string status "ACTIVE | CLOSED"
        int version "OCC counter"
        timestamptz settled_at "exactly-once marker"
        timestamptz removed_at "admin takedown"
        timestamptz created_at
        timestamptz updated_at
    }

    BIDS {
        int id PK
        int auction_id FK
        int bidder_id FK
        numeric amount
        string status "ACCEPTED | REJECTED"
        string reason "BID_TOO_LOW | AUCTION_CLOSED"
        timestamptz created_at
    }

    NOTIFICATIONS {
        int id PK
        int user_id FK
        int auction_id FK
        string type "OUTBID | NEW_BID | AUCTION_WON | ENDING_SOON | PAYMENT_RECEIVED | ..."
        string title
        string body
        boolean is_read
        timestamptz created_at
    }

    IDEMPOTENCY_KEYS {
        int id PK
        string idem_key
        int bidder_id FK
        int auction_id FK
        int status_code
        jsonb response
        timestamptz created_at
    }

    IMAGES {
        int id PK
        int uploader_id FK
        string mime_type "image/jpeg | image/png | image/webp"
        int size_bytes
        bytea data
        timestamptz created_at
    }

    AUTO_BIDS {
        int auction_id PK
        int bidder_id PK
        numeric max_amount
        timestamptz created_at "earlier wins ties"
    }

    WATCHLIST {
        int user_id PK
        int auction_id PK
        timestamptz created_at
    }

    PAYMENTS {
        int id PK
        int auction_id UK "one payment per auction"
        int buyer_id FK
        int seller_id FK
        numeric amount
        string provider "razorpay | demo"
        string provider_order_id
        string provider_payment_id
        string status "CREATED | PAID"
        timestamptz paid_at
    }

    REVIEWS {
        int id PK
        int auction_id UK
        int reviewer_id FK
        int seller_id FK
        smallint rating "1 to 5"
        text comment
    }

    AUTH_TOKENS {
        int id PK
        int user_id FK
        string purpose "VERIFY_EMAIL | RESET_PASSWORD"
        string token_hash UK "SHA-256, raw token only in the email"
        timestamptz expires_at
        timestamptz used_at "single use"
    }
```

### Database Migrations
| Migration | Purpose |
| :--- | :--- |
| `001_add_idempotency_keys.sql` | Duplicate-request protection |
| `002_add_version_column.sql` | `version` column for optimistic concurrency control |
| `003_add_active_auctions_index.sql` | Partial index for active auctions ordered by end time |
| `004_add_notifications_and_settlement.sql` | `notifications` table and `settled_at` settlement marker |
| `005_add_user_profile_fields.sql` | User profile fields (bio, location, phone, avatar) |
| `006_add_images.sql` | `images` table for uploaded listing photos |
| `007_marketplace_features.sql` | Roles, bans, email verification, categories, galleries, auto-bids, watchlist, payments, reviews and email tokens |

All migrations are additive and idempotent (`IF NOT EXISTS`). `database/schema.sql` already includes every migration for fresh installations.

---

## 6. Concurrency Control Design

| Mechanism | Implementation | Guarantee |
| :--- | :--- | :--- |
| Pessimistic locking | `SELECT ... FOR UPDATE` inside `BEGIN ... COMMIT` | Bids on the same auction are serialized; no lost updates |
| Optimistic locking | `UPDATE ... WHERE id = $1 AND version = $2` with jittered backoff | Compare-and-swap correctness; used for benchmarking |
| Time authority | `starts_at <= now() < ends_at` evaluated in PostgreSQL | No dependence on client or server clock skew |
| Idempotency | `UNIQUE (idem_key, bidder_id, auction_id)` with stored response | A retried request never creates a second bid |
| Anti-sniping | `ends_at` extended within the locked transaction | Late bids cannot double-extend an auction |
| Settlement | `pg_try_advisory_xact_lock` + `settled_at` | Each auction is settled and announced exactly once |
| Event delivery | `pg_notify` inside the transaction | Only committed state is broadcast to clients |
| Seller edits | `SELECT ... FOR UPDATE` before the "no bids yet" check | An edit or deletion can never race a bid |
| Auto-bid resolution | Proxy replies computed in integer paise inside the bid's locked transaction, timestamped with `clock_timestamp()` | Automatic bids keep the increment rule and their real order |
| Payments | `UNIQUE (auction_id)` plus a conditional `UPDATE ... WHERE status <> 'PAID'` | An item can be paid for once, even with double clicks |
| Reminders and tokens | `UPDATE ... RETURNING` to claim work atomically | Each reminder is sent once; each email link works once |
| Moderation | Listing removal takes the same row lock as bidding | No bid can slip in while a listing is taken down |
| Production safety | Benchmark modes (`?strategy=`, `?anti_sniping=`) disabled when `NODE_ENV=production` | Clients cannot bypass the row lock |

**Running several API instances.** Bidding, settlement, reminders and live events already coordinate through PostgreSQL (row locks, advisory locks and `LISTEN/NOTIFY`), so they stay correct with any number of instances. Two small pieces are kept in each instance's memory for speed: the rate limiter and a 5-second cache of account status. Behind a load balancer these would move to a shared store such as Redis.

---

## 7. One-Command Setup (Docker Compose)

Run the entire platform (PostgreSQL + Express Backend + React Frontend + Seed Data) in one command:

```bash
docker compose up --build
```

* **Frontend:** `http://localhost:5173`
* **Backend API:** `http://localhost:5000/api`
* **Health Check:** `http://localhost:5000/api/health`

The backend container applies the schema automatically on every start (`npm run migrate` is idempotent), so existing Docker volumes are upgraded without manual steps. The Docker stack runs the API with `NODE_ENV=production`; set `ALLOW_TEST_MODES=true` to run the benchmark and evidence scripts against it.

### Demo Credentials (Pre-seeded)
| Role | Email | Password |
| :--- | :--- | :--- |
| **Seller** | `alice@bidzone.local` | `password123` |
| **Bidder 1** | `bob@bidzone.local` | `password123` |
| **Bidder 2** | `charlie@bidzone.local` | `password123` |
| **Evaluator (Admin)** | `demo@bidzone.local` | `password123` |

To observe real-time behaviour, sign in as two different bidders in separate browser sessions, open the same auction and place a bid from one session.

---

## 8. Local Development Setup (Manual)

**Prerequisites:** Node.js 20+, PostgreSQL 16+

### 1. Database
```bash
createdb bidzone
```

### 2. Backend
```bash
cd backend
cp .env.example .env      # set DB_PASSWORD and JWT_SECRET
npm install
npm run migrate           # apply schema (safe to re-run)
npm run seed              # demo users and auctions (safe to re-run)
npm run dev
```

On successful start-up the server reports:
```text
BidZone API listening on http://localhost:5000
Live events: listening on PostgreSQL channel bidzone_events
Settlement scheduler running every 15s
```

### 3. Frontend
```bash
cd frontend
cp .env.example .env
npm install
npm run dev
```

### Environment Variables
| Variable | Scope | Default | Description |
| :--- | :--- | :--- | :--- |
| `PORT` | Backend | `5000` | API port |
| `NODE_ENV` | Backend | `development` | `production` enables strict checks (see Section 13) |
| `DATABASE_URL` | Backend | Not set | Full connection string (hosted databases); overrides `DB_*` |
| `DB_HOST`, `DB_PORT` | Backend | `localhost`, `5432` | PostgreSQL host and port |
| `DB_USER`, `DB_PASSWORD` | Backend | `postgres`, not set | PostgreSQL credentials |
| `DB_NAME` | Backend | `bidzone` | Database name |
| `DB_SSL` | Backend | SSL on | Set to `false` when `DATABASE_URL` points to a database without SSL |
| `JWT_SECRET` | Backend | Required | Secret used to sign JWTs; at least 32 characters in production |
| `CORS_ORIGIN` | Backend | any origin | Comma-separated frontend URLs allowed to call the API |
| `ALLOW_TEST_MODES` | Backend | on in dev, off in prod | Enables `?strategy=naive\|optimistic` and `?anti_sniping=` for benchmarks |
| `SETTLEMENT_SCHEDULER` | Backend | `on` | Set to `off` to disable automatic settlement |
| `SETTLEMENT_INTERVAL_MS` | Backend | `15000` | Settlement sweep interval |
| `PUBLIC_API_URL` | Backend | Detected | Public API address used in photo links, only needed if a proxy reports the wrong host |
| `APP_URL` | Backend | First `CORS_ORIGIN` | Frontend address used in email links |
| `BREVO_API_KEY`, `MAIL_FROM` | Backend | Not set | Outgoing email through Brevo's HTTPS API (works where SMTP ports are blocked); without it, emails are written to the server log |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Backend | Not set | Alternative SMTP email, for hosts that allow SMTP ports |
| `REQUIRE_EMAIL_VERIFICATION` | Backend | `false` | When `true`, unconfirmed accounts cannot bid or list items |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Backend | Not set | Razorpay keys; without them, payments run in demo mode |
| `SENTRY_DSN` | Backend | Not set | Optional error monitoring |
| `VITE_API_URL` | Frontend | `http://localhost:5000/api` | Backend base URL |

For production hosting (Render, Neon, Vercel), see [`DEPLOYMENT.md`](DEPLOYMENT.md).

---

## 9. Verification & Test Suite Execution

All test suites run against the live PostgreSQL database and output reproducible verification logs. The suites also run on every push via GitHub Actions.

```bash
cd backend

# 1. Database relational & invariant consistency check
node scripts/consistency-check.js

# 2. 5-Scenario Concurrency Suite (50 simultaneous bids, closing time, idempotency)
node scripts/concurrency-test.js

# 3. Naive failure vs. Fixed pessimistic evidence generation
node scripts/generate-evidence.js

# 4. Dual-Engine Benchmark: Optimistic vs Pessimistic (N=10, 50, 200)
node scripts/benchmark-concurrency.js

# 5. Scale Seeding (50,000+ rows) & EXPLAIN ANALYZE query plan speedup
node scripts/scale-seed-and-analyze.js

# 6. Security, Shill Bidding & IDOR Authorization Suite
node scripts/security-idor-test.js

# 7. Exactly-Once Settlement (Advisory Locks) & Anti-Sniping Test
node scripts/settlement-and-sniping-test.js

# 8. Marketplace features: auto-bid duels and races, watchlist reminders,
#    payments, reviews, admin moderation, email verification and password reset (62 checks)
node scripts/features-test.js

# 9. Bid-storm load test: N users on ONE auction, then integrity checks
node scripts/load-test.js --users 200 --seconds 20

# 10. End-to-end browser tests (Playwright, desktop and mobile)
cd ../frontend && npx playwright test
```

A [k6](https://k6.io) version of the bid storm is in [`loadtest/bid-storm.k6.js`](loadtest/bid-storm.k6.js). Interactive API documentation (Swagger UI) is served at `/api/docs`.

> **Note:** `settlement-and-sniping-test.js` intentionally moves an auction's end time into the past. Running `consistency-check.js` afterwards on the same database will report that test auction as a time-window violation; this is expected test data.

Recorded outputs are available in [`docs/evidence/`](docs/evidence/). A Postman collection is provided at [`docs/BidZone.postman_collection.json`](docs/BidZone.postman_collection.json).

---

## 10. Empirical Findings & Benchmarks

### A. Naive Failure vs. Fixed Invariant
* **Naive Unshielded Run:** Firing 50 simultaneous bids of ₹11,000 accepted **48 duplicate bids** at the same price level due to uncoordinated reads.
* **Pessimistic `FOR UPDATE` Run:** The identical 50 concurrent bids accepted **exactly 1 bid** and rejected **49 bids** with `HTTP 409 BID_TOO_LOW`.

### B. Concurrency Benchmark: Pessimistic vs. Optimistic OCC

| Strategy | Concurrency (N) | Total Time | Throughput | p50 Latency | p95 Latency | Retries |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **PESSIMISTIC** | 10 | 357 ms | 28.0 req/s | 282 ms | 355 ms | 0 |
| **OPTIMISTIC** | 10 | 162 ms | **61.7 req/s** | 108 ms | **159 ms** | 20 |
| **PESSIMISTIC** | 50 | 401 ms | **124.7 req/s** | 248 ms | **385 ms** | 0 |
| **OPTIMISTIC** | 50 | 499 ms | 100.2 req/s | 205 ms | 410 ms | 96 |
| **PESSIMISTIC** | 200 | 1328 ms | 150.6 req/s | 960 ms | 1266 ms | 0 |
| **OPTIMISTIC** | 200 | 638 ms | 313.5 req/s | 560 ms | 613 ms | 347 |

> **Architectural Takeaway:** Optimistic concurrency achieves lower latency at low contention by avoiding lock bookkeeping. At high contention (N ≥ 50), collisions force hundreds of backoff retries (347 retries at N = 200), whereas pessimistic row locking queues requests inside PostgreSQL with zero retries. Pessimistic locking is therefore the default engine for live bidding.

Full report: [`docs/evidence/03-concurrency-benchmark.md`](docs/evidence/03-concurrency-benchmark.md)

### C. Scale Seeding & `EXPLAIN ANALYZE` Query Optimization
* **Dataset Scale:** 1,000 users, 6,000 auctions, 50,000 bids.
* **Target Query:** Active auctions ending soonest (`WHERE status = 'ACTIVE' AND ends_at > now() ORDER BY ends_at ASC LIMIT 20`).
* **Before Partial Index:** Full `Seq Scan` + Top-N Heapsort = **5.217 ms**
* **After Partial Index:** Direct B-Tree `Index Scan` = **0.098 ms** (**53.2x speedup**).

Full plan: [`docs/evidence/04-explain-analyze.txt`](docs/evidence/04-explain-analyze.txt)

### D. Bid-Storm Load Test
200 users bid on **the same auction** for 20 seconds (two of them through auto-bids), so every request competes for one row lock:

| Metric | Result |
| :--- | :--- |
| Bid requests | 6,291 in 20.4 s (308 per second) |
| Accepted bids | 138 (each at least one increment above the previous) |
| Server errors | 0 |
| Latency p50 / p95 / p99 | 351 / 524 / 661 ms |
| Duplicate or out-of-order accepted bids | 0 |

Most requests are correctly rejected as `BID_TOO_LOW` because everyone races to beat the same price. Measured on 2 CPU cores with the API and PostgreSQL on one machine. Full report: [`docs/load-test-report.md`](docs/load-test-report.md)

---

## 11. API Specification & Error Contract

Base URL: `http://localhost:5000/api`. Endpoints marked *Authenticated* require `Authorization: Bearer <token>`. Try every endpoint in the browser with Swagger UI at **`/api/docs`** (OpenAPI spec at `/api/openapi.json`).

### Authentication & Profile
| Method | Endpoint | Description | Status Codes |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/register` | Register new user | `201`, `400`, `409`, `429` |
| `POST` | `/api/auth/login` | Login user & issue JWT | `200`, `400`, `401`, `429` |
| `GET` | `/api/auth/me` | Current user (Authenticated) | `200`, `401`, `403`, `404` |
| `POST` | `/api/auth/verify-email` | Confirm an email with the emailed token | `200`, `400`, `429` |
| `POST` | `/api/auth/resend-verification` | Send a new confirmation email (Authenticated) | `200`, `401`, `429` |
| `POST` | `/api/auth/forgot-password` | Email a reset link (same answer for unknown emails) | `200`, `400`, `429` |
| `POST` | `/api/auth/reset-password` | Set a new password with the emailed token; signs out all sessions | `200`, `400`, `429` |
| `GET` | `/api/profile` | Profile details & activity statistics (Authenticated) | `200`, `401`, `404` |
| `PATCH` | `/api/profile` | Update name, email, phone, location, bio, avatar (Authenticated) | `200`, `400`, `401`, `409` |
| `PUT` | `/api/profile/password` | Change password; requires current password (Authenticated) | `200`, `400`, `401` |

### Auctions & Bidding
| Method | Endpoint | Description | Status Codes |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/auctions` | Browse auctions (`search`, `status`, `category`, `sort`) | `200` |
| `GET` | `/api/categories` | List categories | `200` |
| `GET` | `/api/auctions/:id` | Get auction details & highest bid | `200`, `404` |
| `POST` | `/api/auctions` | Create new auction (Authenticated) | `201`, `400`, `401` |
| `PUT` | `/api/auctions/:id` | Update auction (Owner only) | `200`, `400`, `403`, `404`, `409` |
| `DELETE` | `/api/auctions/:id` | Delete auction (Owner only) | `200`, `403`, `404`, `409` |
| `POST` | `/api/auctions/:id/bids` | Place concurrency-safe bid (Authenticated, supports `Idempotency-Key`) | `201`, `400`, `403`, `404`, `409`, `429` |
| `GET` | `/api/auctions/:id/bids` | View bid history | `200` |
| `PUT` | `/api/auctions/:id/auto-bid` | Set or change my auto-bid maximum (Authenticated, row-locked) | `200`, `400`, `403`, `404`, `409`, `429` |
| `DELETE` | `/api/auctions/:id/auto-bid` | Turn off my auto-bid (Authenticated) | `200`, `401` |
| `GET` | `/api/auctions/:id/price-history` | Accepted bids in time order | `200`, `404` |
| `GET` | `/api/auctions/:id/me` | My watching, auto-bid, payment and review state (Authenticated) | `200`, `401` |
| `POST` / `DELETE` | `/api/auctions/:id/watch` | Watch or unwatch (Authenticated) | `200`, `401`, `404` |
| `GET` | `/api/watchlist` | My watchlist (Authenticated) | `200`, `401` |
| `GET` | `/api/my-auctions` | Auctions listed by the current user (Authenticated) | `200`, `401` |
| `GET` | `/api/my-bids` | Auctions the current user has bid on (Authenticated) | `200`, `401` |
| `POST` | `/api/auctions/:id/settle` | Manually settle an expired auction (Seller only, Advisory Lock) | `200`, `401`, `403`, `404`, `500` |
| `POST` | `/api/auctions/settle-expired` | Run the settlement sweep manually (Authenticated) | `200`, `401`, `500` |

### Real-Time & Notifications
| Method | Endpoint | Description | Status Codes |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/activity` | Latest accepted bids across all auctions (activity feed) | `200` |
| `GET` | `/api/stream?token=<jwt>` | Server-Sent Events stream (`bid`, `closed`, `paid`, `notification`) | `200` |
| `GET` | `/api/notifications` | Latest notifications & unread count (Authenticated) | `200`, `401` |
| `POST` | `/api/notifications/:id/read` | Mark a notification as read (Authenticated) | `200`, `401`, `404` |
| `POST` | `/api/notifications/read-all` | Mark all notifications as read (Authenticated) | `200`, `401` |
| `GET` | `/api/health` | API and database health check | `200` |

### Payments, Reviews & Profiles
| Method | Endpoint | Description | Status Codes |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/payments/config` | Payment mode (`razorpay` or `demo`) | `200` |
| `POST` | `/api/auctions/:id/payment/order` | Start paying for a won auction (Winner only) | `200`, `403`, `409`, `502` |
| `POST` | `/api/auctions/:id/payment/verify` | Confirm the payment; Razorpay signature checked on the server | `200`, `400`, `403`, `409` |
| `GET` | `/api/payments/mine` | My purchases and sales (Authenticated) | `200`, `401` |
| `POST` | `/api/auctions/:id/review` | Review the seller (Winner only, after paying) | `201`, `400`, `403`, `409` |
| `GET` | `/api/users/:id` | Public seller profile with rating, reviews and listings | `200`, `404` |

### Admin (Admin role only)
| Method | Endpoint | Description | Status Codes |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/admin/stats` | Platform statistics | `200`, `403` |
| `GET` | `/api/admin/users` | List and search users | `200`, `403` |
| `POST` | `/api/admin/users/:id/ban` | Suspend or restore an account (takes effect immediately) | `200`, `400`, `403`, `404` |
| `GET` | `/api/admin/auctions` | List and search all listings | `200`, `403` |
| `POST` | `/api/admin/auctions/relist-unsold` | Reopen ended auctions that got no bids, with new dates | `200`, `403` |
| `POST` | `/api/admin/auctions/:id/remove` | Take a listing down with a reason | `200`, `400`, `403`, `404`, `409` |

### Photos
| Method | Endpoint | Description | Status Codes |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/images` | Upload a listing photo as raw JPEG, PNG or WebP bytes, up to 3 MB (Authenticated) | `201`, `400`, `401`, `413`, `429` |
| `GET` | `/api/images/:id` | Serve a photo with long-term caching | `200`, `404` |

### Error Contract
Bidding endpoints return a consistent, machine-readable JSON error format:
```json
{
  "success": false,
  "code": "BID_TOO_LOW",
  "message": "Your bid must be at least 12000."
}
```

Other endpoints return the error code in an `error` field, with an optional `field` for validation errors:
```json
{
  "error": "VALIDATION_ERROR",
  "message": "Enter a valid email address.",
  "field": "email"
}
```

Error codes handled by clients: `BID_TOO_LOW`, `AUCTION_CLOSED`, `AUCTION_NOT_STARTED`, `SELLER_CANNOT_BID`, `AUCTION_HAS_BIDS`, `INVALID_CREDENTIALS`, `ACCOUNT_SUSPENDED`, `EMAIL_NOT_VERIFIED`, `INVALID_TOKEN`, `EMAIL_TAKEN`, `WRONG_PASSWORD`, `NOT_SETTLED`, `ALREADY_PAID`, `INVALID_SIGNATURE`, `ALREADY_REVIEWED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_ERROR`, `RATE_LIMITED`, `SERVER_ERROR`.

---

## 12. Project Structure

```text
bidzone-auction-platform/
├── backend/
│   ├── scripts/            # Concurrency, consistency, security, settlement, feature & load test suites
│   └── src/
│       ├── controllers/    # auth, profile, auctions, bids, market, payments, admin, notifications
│       ├── docs/           # OpenAPI description (Swagger UI at /api/docs)
│       ├── db/             # PostgreSQL connection pool
│       ├── middleware/     # JWT authentication, security headers, rate limiting
│       ├── routes/         # REST and Server-Sent Events routes
│       ├── services/       # Live events hub, notifications, proxy bidding, email, monitoring
│       ├── utils/          # JWT helpers
│       ├── workers/        # Settlement worker and scheduler (advisory locks)
│       ├── config.js       # Environment loading and production checks
│       ├── app.js
│       └── server.js
├── database/
│   ├── schema.sql          # Complete schema (includes all migrations)
│   ├── seed.sql            # Demo users and auctions
│   └── migrations/         # 001 to 007
├── frontend/
│   ├── e2e/                # Playwright end-to-end tests
│   ├── public/             # Logo, favicon, app icons, web manifest
│   └── src/
│       ├── components/     # UI primitives, navigation, auction cards, notifications, search
│       ├── context/        # Authentication, live events and theme providers
│       ├── hooks/          # Live countdown hook
│       ├── layouts/        # Application shell
│       ├── pages/          # Home, Browse, Auction, Create, Dashboards, Watchlist, Seller, Admin, Profile, Auth
│       ├── services/       # API client
│       └── utils/          # Formatting helpers
├── docs/
│   ├── evidence/           # Recorded test and benchmark outputs
│   └── screenshots/
├── loadtest/               # k6 bid-storm script
├── .github/workflows/      # CI: database, concurrency, feature, load and browser tests
├── docker-compose.yml      # One-command local stack
├── render.yaml             # Render blueprint (API + PostgreSQL)
└── DEPLOYMENT.md           # Step-by-step production deployment guide
```

---

## 13. Security Considerations

* **Password storage:** Passwords are hashed with bcrypt and never returned by the API.
* **SQL injection:** All queries use parameterized statements.
* **Authorization:** Auction edits and deletions are restricted to the owner, sellers cannot bid on their own auctions, and manual settlement is restricted to the seller. Notification queries are always scoped to the authenticated user.
* **Photo uploads:** The file type is identified from the file's own bytes, not the name or header; only JPEG, PNG and WebP are accepted (SVG is rejected because it can carry scripts). Uploads require login, are limited to 3 MB and 30 per hour, and are re-encoded in the browser, which also strips location metadata.
* **Account recovery:** Email links carry a random 256-bit token; only its SHA-256 hash is stored, links expire (24 hours to confirm, 30 minutes to reset) and work once. Forgot-password answers the same way whether or not the email exists, so it cannot be used to discover accounts.
* **Session revocation:** Every request checks the account in the database (cached for 5 seconds), so suspending a user or resetting a password ends existing sessions at once, not when the 7-day token expires.
* **Payments:** The browser's word is never trusted: Razorpay's HMAC signature is verified on the server with a timing-safe comparison, only the winner can pay, and the database allows one payment per auction.
* **Profile updates:** Only whitelisted fields are writable; email uniqueness is enforced; avatar URLs must use `http` or `https`; password changes require the current password.
* **Input validation:** Request bodies and route parameters are validated against the database limits, so malformed input returns `400`/`404` instead of a server error. Auction edits and deletions lock the auction row, so they cannot overwrite a concurrent bid.
* **Rate limiting:** Login attempts are limited to 10 per email per IP every 15 minutes, bid attempts to 120 per user per minute, auto-bid changes to 30 per minute, emails to 5 per hour, and in production sign-ups to 20 per IP per hour.
* **Production mode (`NODE_ENV=production`):** The API refuses to start without a strong `JWT_SECRET`, restricts browser access to `CORS_ORIGIN`, and disables the benchmark-only bidding modes so the row lock cannot be bypassed.
* **Secrets management:** `.env` files are excluded from version control; only `.env.example` templates are committed.
* **Known trade-offs:** JWTs are stored in `localStorage` for simplicity (an `httpOnly` cookie would offer stronger XSS protection). The SSE stream receives the token as a query parameter because the browser `EventSource` API cannot set request headers.

---

## 14. Deployment

BidZone is deployed as three parts:

| Part | Platform | Configuration |
| :--- | :--- | :--- |
| Database | Neon PostgreSQL (free, no expiry) | Direct (non-pooled) connection string |
| Backend API | Render Web Service | [`render.yaml`](render.yaml): `npm run migrate && npm start`, health check `/api/health` |
| Frontend | Vercel | Root directory `frontend`, `VITE_API_URL` set to the API URL |
| Email | Brevo (free, 300 emails a day) | Sent over HTTPS, which Render's free plan allows |

1. **Database:** Create a free Neon project and copy its **direct** connection string (connection pooling off), because live updates use `LISTEN/NOTIFY`.
2. **Backend:** In Render, choose *New → Blueprint* and select this repository. Paste the Neon URL as `DATABASE_URL`; the blueprint generates a `JWT_SECRET` and applies the schema on every deploy.
3. **Frontend:** Import the repository in Vercel with the root directory set to `frontend`, and set `VITE_API_URL` to `https://<your-api>.onrender.com/api`.
4. **Connect them:** Set `CORS_ORIGIN` on the Render service to the Vercel URL.
5. **Optional services:** `BREVO_API_KEY` and `MAIL_FROM` for real emails, Razorpay test keys for the real checkout and `SENTRY_DSN` for error monitoring.

The full step-by-step guide, including demo data, verification and troubleshooting, is in [`DEPLOYMENT.md`](DEPLOYMENT.md).
