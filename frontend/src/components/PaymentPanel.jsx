import { useState } from "react";
import api from "../services/api";
import { useAuth } from "../context/AuthContext";
import { formatINR } from "../utils/format";
import { Alert, Icon, Stars } from "./ui";

function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

// Shown to the winner after the auction closes: pay, then review.
export function WinnerPayment({ auction, viewer, onChange }) {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [demoOrder, setDemoOrder] = useState(null);
  const paid = viewer?.payment?.status === "PAID";

  async function confirm(body) {
    const res = await api.post(`/auctions/${auction.id}/payment/verify`, body);
    if (res.data.status === "PAID") {
      setDemoOrder(null);
      onChange?.();
    }
  }

  async function pay() {
    setBusy(true);
    setError("");
    try {
      const { data: order } = await api.post(`/auctions/${auction.id}/payment/order`);
      if (order.mode === "demo") {
        setDemoOrder(order);
        return;
      }
      const ready = await loadRazorpay();
      if (!ready) throw new Error("Couldn't load the payment window. Check your connection.");
      const checkout = new window.Razorpay({
        key: order.key_id,
        amount: order.amount_paise,
        currency: order.currency,
        order_id: order.order_id,
        name: "BidZone",
        description: order.title,
        prefill: { name: user?.name, email: user?.email },
        theme: { color: "#F2B544" },
        handler: async (response) => {
          try {
            await confirm(response);
          } catch (err) {
            setError(err.response?.data?.message || "Payment received but could not be confirmed. Please refresh.");
          }
        },
      });
      checkout.on("payment.failed", (resp) => setError(resp.error?.description || "Payment failed. Please try again."));
      checkout.open();
    } catch (err) {
      setError(err.response?.data?.message || err.message || "Could not start the payment.");
    } finally {
      setBusy(false);
    }
  }

  async function simulate() {
    setBusy(true);
    setError("");
    try {
      await confirm({});
    } catch (err) {
      setError(err.response?.data?.message || "Could not complete the payment.");
    } finally {
      setBusy(false);
    }
  }

  if (paid) {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-3 rounded-lg border border-win/30 bg-win/10 p-4">
          <Icon.Check className="h-6 w-6 shrink-0 text-win" />
          <div>
            <p className="font-semibold text-ivory">Paid {formatINR(viewer.payment.amount)}</p>
            <p className="text-xs text-mute">
              {viewer.payment.paid_at && new Date(viewer.payment.paid_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
              {viewer.payment.provider === "demo" && " · demo payment"}
            </p>
          </div>
        </div>
        <ReviewBox auctionId={auction.id} review={viewer.review} sellerName={auction.seller_name} onChange={onChange} />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {demoOrder ? (
        <div className="rounded-lg border border-gold/30 bg-gold/[0.06] p-4">
          <p className="text-sm font-semibold text-ivory">Demo checkout</p>
          <p className="mt-1 text-xs text-mute">
            Payments are in demo mode (no Razorpay keys on the server), so no money moves. The order and its confirmation
            still go through the real server checks.
          </p>
          <div className="mt-3 flex gap-2">
            <button onClick={simulate} disabled={busy} className="btn-gold flex-1">
              {busy ? "Confirming…" : `Simulate paying ${formatINR(demoOrder.amount)}`}
            </button>
            <button onClick={() => setDemoOrder(null)} className="btn-ghost">
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button onClick={pay} disabled={busy} className="btn-gold w-full py-3.5 text-[15px]">
          <Icon.Card className="h-4 w-4" /> {busy ? "Opening checkout…" : `Pay ${formatINR(auction.current_highest_bid)}`}
        </button>
      )}
      <p className="text-center text-xs text-mute">Secure checkout · UPI, cards and netbanking</p>
      {error && <Alert>{error}</Alert>}
    </div>
  );
}

// Shown to the seller after a sale.
export function SellerPaymentStatus({ viewer }) {
  const paid = viewer?.payment?.status === "PAID";
  return (
    <div className="space-y-3">
      <div className={`flex items-center gap-3 rounded-lg border p-4 ${paid ? "border-win/30 bg-win/10" : "border-line bg-night-800/40"}`}>
        {paid ? <Icon.Check className="h-6 w-6 shrink-0 text-win" /> : <Icon.Clock className="h-6 w-6 shrink-0 text-mute" />}
        <div>
          <p className="font-semibold text-ivory">{paid ? "Payment received" : "Waiting for the buyer to pay"}</p>
          <p className="text-xs text-mute">{paid ? "Arrange delivery with the buyer." : "You'll get a notification as soon as they pay."}</p>
        </div>
      </div>
      {viewer?.review && (
        <div className="rounded-lg border border-line p-4">
          <Stars value={viewer.review.rating} />
          {viewer.review.comment && <p className="mt-2 text-sm text-mute">"{viewer.review.comment}"</p>}
        </div>
      )}
    </div>
  );
}

function ReviewBox({ auctionId, review, sellerName, onChange }) {
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (review) {
    return (
      <div className="rounded-lg border border-line p-4">
        <p className="eyebrow text-[10px]">Your review</p>
        <Stars value={review.rating} className="mt-2" size={16} />
        {review.comment && <p className="mt-2 text-sm text-mute">"{review.comment}"</p>}
      </div>
    );
  }

  async function submit(e) {
    e.preventDefault();
    if (!rating) return setError("Choose a star rating.");
    setBusy(true);
    setError("");
    try {
      await api.post(`/auctions/${auctionId}/review`, { rating, comment });
      onChange?.();
    } catch (err) {
      setError(err.response?.data?.message || "Could not save your review.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="rounded-lg border border-line p-4">
      <p className="text-sm font-semibold text-ivory">How was buying from {sellerName}?</p>
      <div className="mt-2 flex gap-1" onMouseLeave={() => setHover(0)}>
        {[1, 2, 3, 4, 5].map((i) => (
          <button
            key={i}
            type="button"
            onClick={() => setRating(i)}
            onMouseEnter={() => setHover(i)}
            aria-label={`${i} star${i > 1 ? "s" : ""}`}
            className="transition hover:scale-110"
          >
            <Icon.Star className={`h-7 w-7 ${i <= (hover || rating) ? "fill-gold text-gold" : "text-mute-dark"}`} />
          </button>
        ))}
      </div>
      <textarea
        rows={2}
        maxLength={1000}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        placeholder="Optional: item as described? Delivery?"
        className="input mt-3 resize-none text-sm"
      />
      {error && <p className="mt-2 text-xs text-live">{error}</p>}
      <button type="submit" disabled={busy} className="btn-gold mt-3 w-full">
        {busy ? "Saving…" : "Submit review"}
      </button>
    </form>
  );
}
