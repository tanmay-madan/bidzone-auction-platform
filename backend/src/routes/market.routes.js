import { Router } from "express";
import { requireAdmin, requireAuth, requireVerifiedEmail } from "../middleware/auth.middleware.js";
import { rateLimit, validateIdParam } from "../middleware/security.js";
import {
  listCategories,
  setAutoBid,
  cancelAutoBid,
  viewerState,
  priceHistory,
  watch,
  unwatch,
  myWatchlist,
  createReview,
  publicProfile,
} from "../controllers/market.controller.js";
import { paymentConfig, createOrder, verifyPayment, myPayments } from "../controllers/payments.controller.js";
import {
  adminStats,
  adminUsers,
  setBan,
  adminAuctions,
  removeAuction,
  relistUnsold,
} from "../controllers/admin.controller.js";

const router = Router();
router.param("id", validateIdParam);

const autoBidLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  keyFn: (req) => `autobid:${req.user?.id ?? req.ip}`,
  message: "You're changing your auto-bid too fast. Please wait a moment.",
});
const paymentLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  keyFn: (req) => `pay:${req.user?.id ?? req.ip}`,
  message: "Too many payment attempts. Please wait a few minutes.",
});

router.get("/categories", listCategories);

// Auto-bid, watchlist and per-user auction state
router.get("/auctions/:id/me", requireAuth, viewerState);
router.get("/auctions/:id/price-history", priceHistory);
router.put("/auctions/:id/auto-bid", requireAuth, requireVerifiedEmail, autoBidLimiter, setAutoBid);
router.delete("/auctions/:id/auto-bid", requireAuth, cancelAutoBid);
router.post("/auctions/:id/watch", requireAuth, watch);
router.delete("/auctions/:id/watch", requireAuth, unwatch);
router.get("/watchlist", requireAuth, myWatchlist);

// Payments
router.get("/payments/config", paymentConfig);
router.get("/payments/mine", requireAuth, myPayments);
router.post("/auctions/:id/payment/order", requireAuth, paymentLimiter, createOrder);
router.post("/auctions/:id/payment/verify", requireAuth, paymentLimiter, verifyPayment);

// Reviews and public profiles
router.post("/auctions/:id/review", requireAuth, createReview);
router.get("/users/:id", publicProfile);

// Admin
router.get("/admin/stats", requireAuth, requireAdmin, adminStats);
router.get("/admin/users", requireAuth, requireAdmin, adminUsers);
router.post("/admin/users/:id/ban", requireAuth, requireAdmin, setBan);
router.get("/admin/auctions", requireAuth, requireAdmin, adminAuctions);
router.post("/admin/auctions/relist-unsold", requireAuth, requireAdmin, relistUnsold);
router.post("/admin/auctions/:id/remove", requireAuth, requireAdmin, removeAuction);

export default router;
