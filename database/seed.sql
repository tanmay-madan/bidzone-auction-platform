-- BidZone initial seed data for local development & Docker Compose
-- All users share the password: password123

INSERT INTO users (id, name, email, password_hash) VALUES
  (1, 'Alice Seller', 'alice@bidzone.local', '$2b$10$27rn8iQ6c6LS1HhIX6tW3.nxHE1RumHiP5WLo6P9u4gO8W4isCCaW'),
  (2, 'Bob Bidder', 'bob@bidzone.local', '$2b$10$27rn8iQ6c6LS1HhIX6tW3.nxHE1RumHiP5WLo6P9u4gO8W4isCCaW'),
  (3, 'Charlie Bidder', 'charlie@bidzone.local', '$2b$10$27rn8iQ6c6LS1HhIX6tW3.nxHE1RumHiP5WLo6P9u4gO8W4isCCaW'),
  (4, 'Diana Evaluator', 'demo@bidzone.local', '$2b$10$27rn8iQ6c6LS1HhIX6tW3.nxHE1RumHiP5WLo6P9u4gO8W4isCCaW')
ON CONFLICT (id) DO NOTHING;

SELECT setval('users_id_seq', (SELECT MAX(id) FROM users));

-- Demo accounts are pre-verified; the evaluator account is an admin.
UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()) WHERE id IN (1, 2, 3, 4);
UPDATE users SET role = 'admin' WHERE email = 'demo@bidzone.local';

INSERT INTO auctions (id, seller_id, title, description, image_url, starting_price, current_highest_bid, current_highest_bidder_id, min_increment, starts_at, ends_at, status, version) VALUES
  (1, 1, 'Vintage Rolex Submariner 1978', 'Reference 1680 in exceptional unpolished condition with original box and papers.', 'https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?auto=format&fit=crop&w=800&q=80', 500000.00, 520000.00, 2, 10000.00, now() - INTERVAL '2 days', now() + INTERVAL '3 days', 'ACTIVE', 2),
  (2, 1, 'Custom Mechanical Keyboard (Iron165)', 'Feat. Lubed Gateron Oil Kings, POM plate, and GMK Olivia keycaps.', 'https://images.unsplash.com/photo-1587829741301-dc798b83add3?auto=format&fit=crop&w=800&q=80', 25000.00, 28000.00, 3, 1000.00, now() - INTERVAL '1 day', now() + INTERVAL '5 days', 'ACTIVE', 3),
  (3, 1, 'NVIDIA GeForce RTX 4090 Founders Edition', 'Brand new in sealed box with manufacturer warranty.', 'https://images.unsplash.com/photo-1591488320449-011701bb6704?auto=format&fit=crop&w=800&q=80', 160000.00, 165000.00, 2, 5000.00, now() - INTERVAL '3 hours', now() + INTERVAL '90 seconds', 'ACTIVE', 1),
  (4, 1, '1st Edition Shadowless Charizard (PSA 9)', 'Mint condition grail collectible card.', 'https://images.unsplash.com/photo-1613771404784-3a5686aa2be3?auto=format&fit=crop&w=800&q=80', 800000.00, 800000.00, NULL, 20000.00, now() - INTERVAL '5 days', now() - INTERVAL '1 hour', 'CLOSED', 0)
ON CONFLICT (id) DO NOTHING;

SELECT setval('auctions_id_seq', (SELECT MAX(id) FROM auctions));

-- More listings across categories (no photo: the app draws a cover).
-- Matched by title instead of id, so they are added safely to a database
-- that already has auctions created by users.
INSERT INTO auctions (seller_id, title, description, image_url, starting_price, current_highest_bid, min_increment, starts_at, ends_at, status, category)
SELECT v.seller_id, v.title, v.description, NULL, v.price, v.price, v.step, v.starts_at, v.ends_at, 'ACTIVE', v.category
FROM (VALUES
  (3, 'Sony A7 IV Mirrorless Camera Kit', 'Body with 28-70mm lens, two batteries and 128 GB card. Under 4,000 shutter count.', 120000.00, 2000.00, now() - INTERVAL '6 hours', now() + INTERVAL '2 days', 'electronics'),
  (1, 'Original Watercolour: Monsoon in Kerala', 'Signed 18 x 24 inch watercolour on cotton paper, framed.', 15000.00, 500.00, now() - INTERVAL '1 day', now() + INTERVAL '4 days', 'art'),
  (3, 'Royal Enfield Classic 350 (2021)', 'Single owner, 9,800 km, full service history, Delhi registration.', 140000.00, 2500.00, now() - INTERVAL '2 hours', now() + INTERVAL '6 days', 'vehicles'),
  (1, 'Harry Potter First Edition Box Set', 'Bloomsbury hardcover set of seven, excellent condition with slipcase.', 30000.00, 1000.00, now() - INTERVAL '3 hours', now() + INTERVAL '3 days', 'books'),
  (3, 'Signed Cricket Bat, 2011 World Cup Squad', 'Full size bat signed by the squad, with certificate of authenticity.', 75000.00, 2500.00, now() + INTERVAL '1 day', now() + INTERVAL '5 days', 'sports'),
  (1, 'Handwoven Banarasi Silk Saree', 'Pure katan silk with real zari border, never worn.', 22000.00, 500.00, now() - INTERVAL '12 hours', now() + INTERVAL '2 days', 'fashion')
) AS v(seller_id, title, description, price, step, starts_at, ends_at, category)
WHERE NOT EXISTS (SELECT 1 FROM auctions a WHERE a.title = v.title);

UPDATE auctions SET category = 'collectibles' WHERE id = 1 AND category = 'other';
UPDATE auctions SET category = 'electronics' WHERE id IN (2, 3) AND category = 'other';
UPDATE auctions SET category = 'collectibles' WHERE id = 4 AND category = 'other';


-- Explicit ids make the seed safe to run more than once: re-running
-- skips existing rows instead of inserting duplicate bids.
INSERT INTO bids (id, auction_id, bidder_id, amount, status, reason, created_at) VALUES
  (1, 1, 3, 510000.00, 'ACCEPTED', NULL, now() - INTERVAL '1 day'),
  (2, 1, 2, 520000.00, 'ACCEPTED', NULL, now() - INTERVAL '12 hours'),
  (3, 2, 2, 26000.00, 'ACCEPTED', NULL, now() - INTERVAL '18 hours'),
  (4, 2, 3, 28000.00, 'ACCEPTED', NULL, now() - INTERVAL '6 hours'),
  (5, 3, 2, 165000.00, 'ACCEPTED', NULL, now() - INTERVAL '1 hour')
ON CONFLICT (id) DO NOTHING;

SELECT setval('bids_id_seq', GREATEST((SELECT MAX(id) FROM bids), 1));
