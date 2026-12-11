-- BidZone database schema
-- This file lays out the full schema now so the structure is settled
-- early, even though the app itself is built up phase by phase.
-- Money is NUMERIC, never FLOAT, to avoid rounding errors on bids.

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  name          VARCHAR(120) NOT NULL,
  email         VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS auctions (
  id                        SERIAL PRIMARY KEY,
  seller_id                 INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title                     VARCHAR(200) NOT NULL,
  description               TEXT NOT NULL DEFAULT '',
  image_url                 TEXT,
  starting_price            NUMERIC(12, 2) NOT NULL CHECK (starting_price >= 0),
  current_highest_bid       NUMERIC(12, 2) NOT NULL,
  current_highest_bidder_id INTEGER REFERENCES users(id),
  min_increment             NUMERIC(12, 2) NOT NULL CHECK (min_increment > 0),
  starts_at                 TIMESTAMPTZ NOT NULL,
  ends_at                   TIMESTAMPTZ NOT NULL,
  status                    VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
                              CHECK (status IN ('ACTIVE', 'CLOSED')),
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  version                   INTEGER NOT NULL DEFAULT 0,
  CHECK (ends_at > starts_at)
);

CREATE TABLE IF NOT EXISTS bids (
  id         SERIAL PRIMARY KEY,
  auction_id INTEGER NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
  bidder_id  INTEGER NOT NULL REFERENCES users(id),
  amount     NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  status     VARCHAR(20) NOT NULL CHECK (status IN ('ACCEPTED', 'REJECTED')),
  reason     VARCHAR(30),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Helpful indexes for the queries the app will run most often.
CREATE INDEX IF NOT EXISTS idx_auctions_status ON auctions(status);
CREATE INDEX IF NOT EXISTS idx_auctions_seller ON auctions(seller_id);
CREATE INDEX IF NOT EXISTS idx_bids_auction ON bids(auction_id);
CREATE INDEX IF NOT EXISTS idx_bids_bidder ON bids(bidder_id);

-- Partial composite index for fast active auction catalog browsing
CREATE INDEX IF NOT EXISTS idx_auctions_active_ending_soon
ON auctions (ends_at ASC)
WHERE status = 'ACTIVE';

-- Idempotency support: lets a client safely retry a bid submission
-- (e.g. after a dropped connection) with the same key and get back
-- the original result instead of creating a second bid.
CREATE TABLE IF NOT EXISTS idempotency_keys (
  id           SERIAL PRIMARY KEY,
  idem_key     VARCHAR(100) NOT NULL,
  bidder_id    INTEGER NOT NULL REFERENCES users(id),
  auction_id   INTEGER NOT NULL REFERENCES auctions(id),
  status_code  INTEGER NOT NULL,
  response     JSONB NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (idem_key, bidder_id, auction_id)
);

-- Phase 1: notifications + settlement marker (see migrations/004)
ALTER TABLE auctions ADD COLUMN IF NOT EXISTS settled_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_auctions_unsettled ON auctions (ends_at) WHERE settled_at IS NULL;

CREATE TABLE IF NOT EXISTS notifications (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  auction_id  INTEGER REFERENCES auctions(id) ON DELETE CASCADE,
  type        VARCHAR(30) NOT NULL
                CHECK (type IN ('OUTBID', 'NEW_BID', 'AUCTION_WON', 'AUCTION_SOLD', 'AUCTION_UNSOLD', 'AUCTION_LOST')),
  title       VARCHAR(200) NOT NULL,
  body        TEXT NOT NULL DEFAULT '',
  is_read     BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notifications_user_recent ON notifications (user_id, created_at DESC);

-- Profile fields (see migrations/005)
ALTER TABLE users ADD COLUMN IF NOT EXISTS bio        TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS location   VARCHAR(120) NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone      VARCHAR(30) NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- Uploaded listing photos (see migrations/006)
CREATE TABLE IF NOT EXISTS images (
  id          SERIAL PRIMARY KEY,
  uploader_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  mime_type   VARCHAR(20) NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes  INTEGER NOT NULL CHECK (size_bytes > 0),
  data        BYTEA NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_images_uploader ON images (uploader_id);

-- Marketplace features (see migrations/007)

ALTER TABLE users ADD COLUMN IF NOT EXISTS role VARCHAR(10) NOT NULL DEFAULT 'user';
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_banned BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;
-- Tokens issued before this moment are rejected (set on password reset).
ALTER TABLE users ADD COLUMN IF NOT EXISTS tokens_valid_after TIMESTAMPTZ;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('user', 'admin'));

ALTER TABLE auctions ADD COLUMN IF NOT EXISTS category VARCHAR(30) NOT NULL DEFAULT 'other';
ALTER TABLE auctions ADD COLUMN IF NOT EXISTS gallery TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE auctions ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ;
ALTER TABLE auctions ADD COLUMN IF NOT EXISTS removed_reason TEXT;
ALTER TABLE auctions ADD COLUMN IF NOT EXISTS ending_soon_notified_at TIMESTAMPTZ;
ALTER TABLE auctions DROP CONSTRAINT IF EXISTS auctions_category_check;
ALTER TABLE auctions ADD CONSTRAINT auctions_category_check CHECK (category IN
  ('electronics', 'fashion', 'collectibles', 'art', 'home', 'vehicles', 'sports', 'books', 'other'));
CREATE INDEX IF NOT EXISTS idx_auctions_category ON auctions (category);

-- Proxy bidding: the system bids for the user, one increment at a time,
-- up to max_amount. Resolved inside the same row-locked transaction as
-- every bid, so it is as concurrency-safe as manual bidding.
CREATE TABLE IF NOT EXISTS auto_bids (
  auction_id  INTEGER NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
  bidder_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  max_amount  NUMERIC(12, 2) NOT NULL CHECK (max_amount > 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (auction_id, bidder_id)
);

CREATE TABLE IF NOT EXISTS watchlist (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  auction_id  INTEGER NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, auction_id)
);
CREATE INDEX IF NOT EXISTS idx_watchlist_auction ON watchlist (auction_id);

-- One payment per auction (UNIQUE), so a winner can never be charged twice.
CREATE TABLE IF NOT EXISTS payments (
  id                  SERIAL PRIMARY KEY,
  auction_id          INTEGER NOT NULL UNIQUE REFERENCES auctions(id) ON DELETE CASCADE,
  buyer_id            INTEGER NOT NULL REFERENCES users(id),
  seller_id           INTEGER NOT NULL REFERENCES users(id),
  amount              NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  currency            CHAR(3) NOT NULL DEFAULT 'INR',
  provider            VARCHAR(20) NOT NULL CHECK (provider IN ('razorpay', 'demo')),
  provider_order_id   VARCHAR(100),
  provider_payment_id VARCHAR(100),
  status              VARCHAR(20) NOT NULL DEFAULT 'CREATED' CHECK (status IN ('CREATED', 'PAID')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at             TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_payments_buyer ON payments (buyer_id);

-- The winner reviews the seller once per auction, after paying.
CREATE TABLE IF NOT EXISTS reviews (
  id           SERIAL PRIMARY KEY,
  auction_id   INTEGER NOT NULL UNIQUE REFERENCES auctions(id) ON DELETE CASCADE,
  reviewer_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seller_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating       SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment      TEXT NOT NULL DEFAULT '' CHECK (char_length(comment) <= 1000),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_reviews_seller ON reviews (seller_id, created_at DESC);

-- Only a SHA-256 hash of each emailed token is stored, so a database
-- leak cannot be used to reset anyone's password.
CREATE TABLE IF NOT EXISTS auth_tokens (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose     VARCHAR(20) NOT NULL CHECK (purpose IN ('VERIFY_EMAIL', 'RESET_PASSWORD')),
  token_hash  CHAR(64) NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_user ON auth_tokens (user_id, purpose);

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN
  ('OUTBID', 'NEW_BID', 'AUCTION_WON', 'AUCTION_SOLD', 'AUCTION_UNSOLD', 'AUCTION_LOST',
   'ENDING_SOON', 'PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED', 'AUCTION_REMOVED', 'NEW_REVIEW'));
