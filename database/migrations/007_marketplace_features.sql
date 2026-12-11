-- 007: marketplace features
--   * user roles, bans, email verification and session revocation
--   * categories, photo galleries and admin removal for auctions
--   * auto-bids (proxy bidding), watchlists, payments, reviews
--   * single-use email tokens (verify email, reset password)
-- Every statement is idempotent so the migration can run on each deploy.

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
