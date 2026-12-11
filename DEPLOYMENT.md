# Deploying BidZone

This guide deploys BidZone with free-tier services:

| Part | Service | What it runs |
| :--- | :--- | :--- |
| Database | **Neon** (free, never expires) | PostgreSQL |
| Backend | **Render Web Service** | Express API, live events, settlement scheduler |
| Frontend | **Vercel** (or Netlify) | Static React build |
| Email (optional) | **Brevo** (free, 300 emails a day) | Confirmation and password reset emails |

Alternatively, the whole stack runs on any server with Docker (`docker compose up --build -d`).

---

## 1. Before You Deploy

1. Push the latest code to GitHub and confirm the **CI workflow is green**.
2. Generate a JWT secret (keep it private):
   ```bash
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```

---

## 2. Database and Backend (Render)

### Option A: Blueprint (recommended)

1. **Create the database on Neon:** sign up at [neon.tech](https://neon.tech), create a project (region close to Render, e.g. *AWS US West (Oregon)*), click **Connect**, turn **Connection pooling off** and copy the connection string. Its host must not contain `-pooler`, and you can remove `&channel_binding=require` from the end.
2. **Keep it inside the free allowance:** in Neon, open **Computes → Edit** and set both the minimum and maximum size to **0.25 CU**.
3. Render dashboard → **New → Blueprint** → select this repository. [`render.yaml`](render.yaml) creates `bidzone-api` with a generated `JWT_SECRET`.
4. When asked, paste the Neon URL as `DATABASE_URL`, and leave `CORS_ORIGIN` empty for now (set in Step 4).
5. After the first deploy, open `https://<your-api>.onrender.com/api/health`. Expected:
   ```json
   { "status": "ok", "database": "connected" }
   ```
6. Load the demo data once, from your own computer:
   ```bash
   cd backend
   npm install
   DATABASE_URL="<neon-direct-url>" npm run seed
   ```
   On Windows PowerShell: `$env:DATABASE_URL="<neon-direct-url>"; npm run seed`, then `Remove-Item Env:DATABASE_URL`.

Never paste the database URL into chats, issues or commits: it contains the password. If it leaks, reset the password in Neon (**Roles → Reset password**) and update `DATABASE_URL` on Render.

### Option B: Manual setup

1. Create the Neon database as in Option A, steps 1 and 2.
2. **New → Web Service** → this repository, with:

   | Setting | Value |
   | :--- | :--- |
   | Root Directory | `backend` |
   | Build Command | `npm ci --omit=dev` |
   | Start Command | `npm run migrate && npm start` |
   | Health Check Path | `/api/health` |

3. Environment variables:

   | Key | Value |
   | :--- | :--- |
   | `NODE_ENV` | `production` |
   | `DATABASE_URL` | Neon direct connection string from step 1 |
   | `JWT_SECRET` | The secret generated above |
   | `CORS_ORIGIN` | Set in Step 4 |

> **Using Supabase or another host?** Use the **direct** connection string, not the pooled one. Live updates use PostgreSQL `LISTEN/NOTIFY`, which connection poolers in transaction mode do not support. Keep SSL on (don't set `DB_SSL`).

---

## 3. Frontend (Vercel)

1. Vercel → **Add New → Project** → import this repository.
2. Settings:

   | Setting | Value |
   | :--- | :--- |
   | Root Directory | `frontend` |
   | Framework Preset | Vite |
   | Build Command | `npm run build` |
   | Output Directory | `dist` |

3. Environment variable:

   | Key | Value |
   | :--- | :--- |
   | `VITE_API_URL` | `https://<your-api>.onrender.com/api` |

4. Deploy. [`frontend/vercel.json`](frontend/vercel.json) makes page refreshes on routes such as `/auctions/3` work.

> **Netlify:** base directory `frontend`, build command `npm run build`, publish directory `frontend/dist`, same `VITE_API_URL`. [`frontend/public/_redirects`](frontend/public/_redirects) handles routing.

`VITE_API_URL` is compiled into the build, so **redeploy the frontend whenever it changes**.

---

## 4. Connect Frontend and Backend

1. Copy your frontend URL (e.g. `https://bidzone.vercel.app`).
2. On Render, set `CORS_ORIGIN` on the backend to that URL. Separate several URLs with commas; no trailing slash.
3. Save. Render redeploys the backend automatically.

---

## 5. Verify the Deployment

| Check | Expected |
| :--- | :--- |
| `/api/health` | `"database": "connected"` |
| Open the frontend | Auctions load; footer shows *API + PostgreSQL online* |
| Log in as `bob@bidzone.local` / `password123` | Login succeeds |
| Open the same auction in two browsers (Bob and Charlie) and bid from one | The other updates instantly with an outbid notification |
| Create an auction ending in 2 minutes and bid on it | Within ~15 seconds of closing, the winner sees the winner banner and a Pay button |
| As the winner, pay and leave a review | Payment confirmed; the review shows on the seller's public page |
| Log in as `demo@bidzone.local` and open the account menu | An **Admin** link appears; the admin page shows platform statistics |
| Open `https://<your-api>.onrender.com/api/docs` | Swagger UI lists every endpoint |

---

## 6. Optional Services

Everything works without these; each one replaces a demo fallback with the real service. Add the variables on Render under **bidzone-api → Environment**.

### Email (confirm email, forgot password)
Without email settings, emails are printed in the Render **Logs** tab, so you can still copy the links during a demo.

Render's free plan blocks the SMTP ports (25, 465 and 587), so BidZone sends email through Brevo's HTTPS API instead.

1. Create a free [Brevo](https://www.brevo.com) account (300 emails a day).
2. Under *Senders, Domains & Dedicated IPs → Senders*, add and confirm the email address you will send from (your Gmail works).
3. Under *SMTP & API → API Keys*, create an API key.
4. Add on Render:

   | Key | Value |
   | :--- | :--- |
   | `BREVO_API_KEY` | The API key from step 3 |
   | `MAIL_FROM` | `BidZone <the-sender-you-confirmed@gmail.com>` |
   | `APP_URL` | Your Vercel URL (used in email links) |

Set `REQUIRE_EMAIL_VERIFICATION=true` if unconfirmed accounts should not be able to bid or sell. On hosts that allow SMTP, the `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER` and `SMTP_PASS` settings work instead of Brevo.

### Payments (Razorpay)
Without keys, winners see a **test checkout** that runs the same server checks without moving money.

1. Sign up at [razorpay.com](https://razorpay.com), switch the dashboard to **Test Mode** and generate API keys.
2. Add `RAZORPAY_KEY_ID` (starts with `rzp_test_`) and `RAZORPAY_KEY_SECRET` on Render.
3. Pay with Razorpay's test cards or test UPI ID; no real money moves.

### Error monitoring (Sentry)
Create a free Node.js project at [sentry.io](https://sentry.io) and set `SENTRY_DSN`. Unexpected server errors then appear in Sentry with the route and user id (never passwords or tokens).

---

## 7. Moving an Existing Render Database to Neon

Render's free PostgreSQL is deleted 30 days after creation. [Neon](https://neon.tech)'s free plan does not expire, and the backend can stay on Render. New deployments following Section 2 already use Neon.

1. Create a Neon project (region close to your Render region, e.g. *AWS US West (Oregon)*).
2. On the project dashboard, click **Connect** and turn **Connection pooling off**. Copy that **direct** URL (its host has no `-pooler`). Live updates use `LISTEN/NOTIFY`, which pooled connections do not support.
3. On Render, open **bidzone-api → Environment**:
   * set `DATABASE_URL` to the Neon URL,
   * **delete** `DB_SSL` (Neon requires SSL, which is on by default).
4. Save. Render redeploys and `npm run migrate` creates every table in Neon.
5. Load the demo data once from your computer:
   ```powershell
   cd backend
   $env:DATABASE_URL="<neon-direct-url>"; npm run seed
   Remove-Item Env:DATABASE_URL
   ```
6. Optional: to keep data from the Render database, export it first with `pg_dump "<render-external-url>" > backup.sql` and import with `psql "<neon-direct-url>" < backup.sql` before step 5.

If the `bidzone-db` database is no longer used, it can be deleted on Render. The blueprint still lists it, so remove the `databases:` block and the `fromDatabase` entry from `render.yaml` if you want the two to match.

---

## 8. Upgrading an Existing Deployment

Push to `main`. Render and Vercel redeploy automatically, and `npm run migrate` upgrades the database in place (every change is additive and safe to repeat). To add the new demo listings and make `demo@bidzone.local` an admin, run the seed once more with the database's external URL; it skips anything that already exists.

---

## 9. Production Behaviour

With `NODE_ENV=production` the API:

* **Refuses to start** without a `JWT_SECRET` of at least 32 characters.
* **Accepts browser requests only** from origins listed in `CORS_ORIGIN`.
* **Disables the benchmark-only bidding modes** (`?strategy=naive|optimistic`, `?anti_sniping=`), so clients cannot bypass the row lock. Set `ALLOW_TEST_MODES=true` only on a private instance used for benchmarks.
* **Rate-limits** login attempts, sign-ups, bid and auto-bid attempts, and emails.
* **Applies the schema on every start** (`npm run migrate`, idempotent) and exits if it fails.

---

## 10. Notes and Limitations

* **Free-tier sleep:** Render's free web services sleep after 15 minutes without traffic. The first request afterwards can take 30 to 60 seconds, and live connections reconnect automatically once the service is awake. Open the site a minute before a demo.
* **Demo data ages:** Seed auctions end a few days after `npm run seed` runs. To bring them back, log in as `demo@bidzone.local`, open **Admin → Listings** and click **Relist unsold auctions**; every ended auction without bids reopens for 2 to 7 days.
* **Neon compute allowance:** The free plan includes 100 CU-hours a month, about 400 hours at 0.25 CU. While the API is awake, its settlement scheduler keeps the database active, so do **not** add an uptime monitor that keeps Render awake around the clock; letting both sleep when idle keeps the project free.
* **Photo storage:** Uploaded photos are stored in PostgreSQL, so they survive redeploys (Render's free web services have no permanent disk). Photos are compressed to roughly 100 to 300 KB in the browser, so the 1 GB free database holds thousands of listings. If photo links ever show the wrong address, set `PUBLIC_API_URL` to `https://<your-api>.onrender.com/api`.
* **Single API instance:** Rate-limit counters and a 5-second account-status cache are kept in memory. Bidding, settlement, reminders and live events already work across several instances (row locks, advisory locks and `LISTEN/NOTIFY`); the two in-memory pieces would move to a shared store such as Redis.
* **Razorpay amounts:** Test mode may limit a single payment (often ₹5,00,000). Very expensive demo items can exceed it; the test checkout has no limit.
* **Benchmarks and evidence scripts** are meant for local or CI runs, not against the production deployment.
