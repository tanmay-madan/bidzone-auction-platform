import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import api from "../services/api";
import AuctionCard from "../components/AuctionCard";
import { Avatar, EmptyState, Icon, Stars } from "../components/ui";
import { timeAgo } from "../utils/format";

export default function SellerProfile() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    setData(null);
    api
      .get(`/users/${id}`)
      .then((res) => setData(res.data))
      .catch(() => setMissing(true));
  }, [id]);

  if (missing) {
    return (
      <div className="container-x py-24 text-center">
        <p className="font-display text-5xl">Profile not found</p>
        <Link to="/browse" className="btn-gold mt-8">
          Back to auctions
        </Link>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="container-x space-y-6 py-10">
        <div className="skeleton h-48 rounded-2xl" />
        <div className="skeleton h-64 rounded-2xl" />
      </div>
    );
  }

  const { user, stats, reviews, listings } = data;
  const since = new Date(user.created_at).toLocaleDateString("en-IN", { month: "long", year: "numeric" });

  return (
    <div className="container-x py-10">
      <section className="panel relative overflow-hidden p-6 sm:p-8">
        <div className="absolute inset-0 bg-gradient-to-br from-gold/15 via-transparent to-info/10" />
        <div className="relative flex flex-col gap-6 sm:flex-row sm:items-center">
          <Avatar name={user.name} src={user.avatar_url} size={96} />
          <div className="min-w-0 flex-1">
            <p className="eyebrow text-gold">Seller</p>
            <h1 className="mt-1 flex items-center gap-2 font-display text-5xl leading-none text-ivory">
              {user.name}
              {user.verified && <Icon.Verified className="h-7 w-7 text-win" aria-label="Verified email" />}
            </h1>
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-mute">
              {user.location && (
                <span className="inline-flex items-center gap-1.5">
                  <Icon.Pin className="h-4 w-4" /> {user.location}
                </span>
              )}
              <span className="inline-flex items-center gap-1.5">
                <Icon.Calendar className="h-4 w-4" /> Member since {since}
              </span>
            </div>
            {user.bio && <p className="mt-4 max-w-2xl leading-relaxed text-mute">{user.bio}</p>}
          </div>
          <div className="grid grid-cols-3 gap-3 text-center sm:w-80">
            {[
              [stats.rating ? stats.rating.toFixed(1) : "New", "Rating"],
              [stats.completed_sales, "Sales"],
              [stats.listings, "Listings"],
            ].map(([v, k]) => (
              <div key={k} className="glass rounded-lg px-3 py-3">
                <p className="num text-2xl font-semibold text-ivory">{v}</p>
                <p className="eyebrow mt-1 text-[10px]">{k}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <div className="mt-10 grid gap-10 lg:grid-cols-[1.6fr_1fr]">
        <section>
          <h2 className="mb-4 font-display text-3xl text-ivory">Listings</h2>
          {listings.length === 0 ? (
            <EmptyState title="No listings yet" />
          ) : (
            <div className="grid gap-6 sm:grid-cols-2">
              {listings.map((a, i) => (
                <AuctionCard key={a.id} auction={{ ...a, seller_name: user.name }} index={i} />
              ))}
            </div>
          )}
        </section>

        <section>
          <div className="mb-4 flex items-end justify-between">
            <h2 className="font-display text-3xl text-ivory">Reviews</h2>
            {stats.review_count > 0 && (
              <span className="flex items-center gap-2 text-sm text-mute">
                <Stars value={stats.rating} /> {stats.review_count}
              </span>
            )}
          </div>
          {reviews.length === 0 ? (
            <div className="glass rounded-xl px-6 py-10 text-center text-sm text-mute">No reviews yet. Reviews appear after a paid purchase.</div>
          ) : (
            <ul className="space-y-3">
              {reviews.map((r, i) => (
                <li key={i} className="panel p-4">
                  <div className="flex items-center justify-between gap-3">
                    <Stars value={r.rating} />
                    <span className="text-xs text-mute">{timeAgo(r.created_at)}</span>
                  </div>
                  {r.comment && <p className="mt-2 text-sm leading-relaxed text-ivory">"{r.comment}"</p>}
                  <p className="mt-2 text-xs text-mute">
                    {r.reviewer_name} bought <span className="text-ivory">{r.auction_title}</span>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
