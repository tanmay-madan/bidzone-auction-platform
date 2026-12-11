import { useState } from "react";
import api from "../services/api";
import { formatINR } from "../utils/format";
import { Alert, Icon } from "./ui";

// Proxy bidding: the user sets a private maximum and BidZone bids for
// them, one increment at a time, only when someone outbids them.
export default function AutoBidPanel({ auctionId, autoBid, minLimit, isWinning, onChange }) {
  const [open, setOpen] = useState(Boolean(autoBid));
  const [limit, setLimit] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const res = await api.put(`/auctions/${auctionId}/auto-bid`, { max_amount: Number(limit) });
      setMessage({ kind: res.data.leading ? "success" : "error", text: res.data.message });
      setLimit("");
      onChange?.();
    } catch (err) {
      setMessage({ kind: "error", text: err.response?.data?.message || "Could not save your auto-bid." });
    } finally {
      setSaving(false);
    }
  }

  async function cancel() {
    setSaving(true);
    setMessage(null);
    try {
      await api.delete(`/auctions/${auctionId}/auto-bid`);
      setMessage({ kind: "success", text: "Auto-bid turned off. Your bids so far still count." });
      onChange?.();
    } catch {
      setMessage({ kind: "error", text: "Could not turn off auto-bid." });
    } finally {
      setSaving(false);
    }
  }

  if (!open && !autoBid) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center justify-between gap-3 rounded-lg border border-dashed border-line-strong px-4 py-3 text-left text-sm transition hover:border-gold/50 hover:bg-gold/5"
      >
        <span className="flex items-center gap-2.5">
          <Icon.Robot className="h-5 w-5 text-gold" />
          <span>
            <span className="block font-medium text-ivory">Bid automatically</span>
            <span className="block text-xs text-mute">Set a maximum and we'll bid for you, only as much as needed.</span>
          </span>
        </span>
        <Icon.Arrow className="h-4 w-4 shrink-0 text-mute" />
      </button>
    );
  }

  return (
    <div className="rounded-lg border border-gold/25 bg-gold/[0.06] p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-gold/15 text-gold">
            <Icon.Robot className="h-5 w-5" />
          </span>
          <div>
            <p className="text-sm font-semibold text-ivory">Auto-bid</p>
            <p className="text-xs text-mute">
              {autoBid ? (
                <>
                  On, up to <span className="num font-semibold text-gold">{formatINR(autoBid.max_amount)}</span>
                  {isWinning ? " · you're leading" : ""}
                </>
              ) : (
                "Your maximum stays private."
              )}
            </p>
          </div>
        </div>
        {autoBid ? (
          <button type="button" onClick={cancel} disabled={saving} className="text-xs text-mute underline-offset-4 hover:text-live hover:underline">
            Turn off
          </button>
        ) : (
          <button type="button" onClick={() => setOpen(false)} className="text-mute hover:text-ivory" aria-label="Close auto-bid">
            <Icon.X className="h-4 w-4" />
          </button>
        )}
      </div>

      <form onSubmit={save} className="mt-3 flex gap-2">
        <div className="relative flex-1">
          <span className="num pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-mute">₹</span>
          <input
            type="number"
            required
            min={minLimit}
            step="1"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            placeholder={autoBid ? "New maximum" : `At least ${Math.ceil(minLimit)}`}
            className="input num pl-8"
            aria-label="Auto-bid maximum"
          />
        </div>
        <button type="submit" disabled={saving} className="btn-gold shrink-0 px-4">
          {saving ? "Saving…" : autoBid ? "Update" : "Turn on"}
        </button>
      </form>
      {message && (
        <div className="mt-3">
          <Alert kind={message.kind}>{message.text}</Alert>
        </div>
      )}
    </div>
  );
}
