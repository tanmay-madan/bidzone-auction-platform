import { useEffect, useState } from "react";
import api from "../services/api";
import AuctionCard from "../components/AuctionCard";
import { applyLiveEvent, useLiveEvents } from "../context/LiveContext";
import { CardSkeleton, EmptyState } from "../components/ui";

export default function Watchlist() {
  const [auctions, setAuctions] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .get("/watchlist")
      .then((res) => setAuctions(res.data.auctions))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useLiveEvents((kind, data) => setAuctions((list) => applyLiveEvent(list, kind, data)));

  const live = auctions.filter((a) => a.status === "ACTIVE" || a.status === "UPCOMING");
  const ended = auctions.filter((a) => a.status !== "ACTIVE" && a.status !== "UPCOMING");

  return (
    <div className="container-x py-12">
      <p className="eyebrow text-gold">Saved for later</p>
      <h1 className="mt-2 font-display text-6xl leading-none text-ivory">Watchlist</h1>
      <p className="mt-3 max-w-lg text-mute">We'll remind you 15 minutes before any of these closes.</p>

      <div className="mt-10">
        {loading ? (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <CardSkeleton key={i} />
            ))}
          </div>
        ) : auctions.length === 0 ? (
          <EmptyState title="Nothing saved yet" text="Tap Watch on any auction to keep an eye on it here." action="Explore auctions" to="/browse" />
        ) : (
          <div className="space-y-12">
            {live.length > 0 && (
              <section>
                <h2 className="mb-4 font-display text-3xl text-ivory">Still open</h2>
                <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                  {live.map((a, i) => (
                    <AuctionCard key={a.id} auction={a} index={i} />
                  ))}
                </div>
              </section>
            )}
            {ended.length > 0 && (
              <section>
                <h2 className="mb-4 font-display text-3xl text-ivory">Ended</h2>
                <div className="grid gap-6 opacity-80 sm:grid-cols-2 lg:grid-cols-3">
                  {ended.map((a, i) => (
                    <AuctionCard key={a.id} auction={{ ...a, status: a.status === "REMOVED" ? "CLOSED" : a.status }} index={i} />
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
