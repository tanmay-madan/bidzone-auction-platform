import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "../services/api";
import { formatINR, timeAgo } from "../utils/format";
import { categoryLabel } from "../utils/categories";
import { Alert, AnimatedNumber, Avatar, Icon, Money, StatusBadge } from "../components/ui";

const TABS = [
  { id: "overview", label: "Overview", icon: Icon.Chart },
  { id: "users", label: "Users", icon: Icon.Users },
  { id: "auctions", label: "Listings", icon: Icon.Tag },
];

export default function Admin() {
  const [tab, setTab] = useState("overview");
  return (
    <div className="container-x py-10">
      <p className="eyebrow text-gold">Moderation</p>
      <h1 className="mt-2 font-display text-6xl leading-none text-ivory">Admin</h1>
      <p className="mt-3 text-mute">Platform health, accounts and listings in one place.</p>

      <div className="mt-8 flex gap-1 overflow-x-auto rounded-xl border border-line bg-night-800/40 p-1 sm:w-fit">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`flex shrink-0 items-center gap-2 rounded-lg px-4 py-2 text-sm transition ${
              tab === t.id ? "bg-gold/15 font-semibold text-gold" : "text-mute hover:text-ivory"
            }`}
          >
            <t.icon className="h-4 w-4" /> {t.label}
          </button>
        ))}
      </div>

      <div key={tab} className="mt-8 animate-rise">
        {tab === "overview" && <Overview />}
        {tab === "users" && <Users />}
        {tab === "auctions" && <Listings />}
      </div>
    </div>
  );
}

function Overview() {
  const [data, setData] = useState(null);
  useEffect(() => {
    api.get("/admin/stats").then((res) => setData(res.data)).catch(() => setData({ error: true }));
  }, []);
  if (!data) return <div className="skeleton h-64 rounded-2xl" />;
  if (data.error) return <Alert>Could not load statistics.</Alert>;
  const s = data.stats;
  const tiles = [
    ["Users", s.users, `${s.new_users_7d} new this week`, Icon.Users],
    ["Live auctions", s.live_auctions, `${s.upcoming_auctions} upcoming`, Icon.Bolt],
    ["Bids (24h)", s.bids_24h, `${s.accepted_bids} accepted in total`, Icon.Gavel],
    ["Rejected bids", s.rejected_bids, "Too low, too late or not started", Icon.Shield],
    ["Auto-bids on", s.active_auto_bids, "Proxy bids waiting", Icon.Robot],
    ["Paid orders", s.paid_orders, `${s.awaiting_payment} awaiting payment`, Icon.Card],
    ["Paid volume", null, "Total paid by winners", Icon.Chart, s.paid_volume],
    ["Suspended", s.banned_users, `${s.removed_auctions} listings removed`, Icon.Ban],
  ];
  const maxCat = Math.max(...data.categories.map((c) => c.count), 1);
  return (
    <div className="space-y-8">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map(([label, value, hint, I, money]) => (
          <div key={label} className="panel spotlight p-5">
            <div className="relative z-[2] flex items-center justify-between">
              <p className="eyebrow text-[10px]">{label}</p>
              <I className="h-4 w-4 text-gold" />
            </div>
            <p className="num relative z-[2] mt-2 text-3xl font-semibold text-ivory">
              {money !== undefined ? <Money value={money} compact /> : <AnimatedNumber value={value} />}
            </p>
            <p className="relative z-[2] mt-1 text-xs text-mute">{hint}</p>
          </div>
        ))}
      </div>
      <div className="panel p-6">
        <h2 className="font-display text-2xl text-ivory">Listings by category</h2>
        <ul className="mt-4 space-y-2.5">
          {data.categories.map((c) => (
            <li key={c.category} className="flex items-center gap-3 text-sm">
              <span className="w-28 shrink-0 text-mute">{categoryLabel(c.category)}</span>
              <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-ivory/5">
                <span className="block h-full rounded-full bg-gold" style={{ width: `${(c.count / maxCat) * 100}%` }} />
              </span>
              <span className="num w-8 text-right text-ivory">{c.count}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function SearchBox({ value, onChange, placeholder }) {
  return (
    <div className="relative max-w-md">
      <Icon.Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="input pl-10" />
    </div>
  );
}

function Users() {
  const [search, setSearch] = useState("");
  const [users, setUsers] = useState(null);
  const [message, setMessage] = useState(null);

  const load = useCallback(() => {
    api.get("/admin/users", { params: search ? { search } : {} }).then((res) => setUsers(res.data.users)).catch(() => setUsers([]));
  }, [search]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  async function toggle(u) {
    setMessage(null);
    try {
      const res = await api.post(`/admin/users/${u.id}/ban`, { banned: !u.is_banned });
      setMessage({ kind: "success", text: `${u.name}: ${res.data.message}` });
      load();
    } catch (err) {
      setMessage({ kind: "error", text: err.response?.data?.message || "Could not update the account." });
    }
  }

  return (
    <div className="space-y-4">
      <SearchBox value={search} onChange={setSearch} placeholder="Search by name or email" />
      {message && <Alert kind={message.kind}>{message.text}</Alert>}
      <div className="panel overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-line text-left text-xs uppercase tracking-wider text-mute">
              <th className="px-5 py-3 font-medium">User</th>
              <th className="px-3 py-3 font-medium">Joined</th>
              <th className="px-3 py-3 text-right font-medium">Listings</th>
              <th className="px-3 py-3 text-right font-medium">Bids</th>
              <th className="px-3 py-3 font-medium">Status</th>
              <th className="px-5 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-line-soft">
            {(users || []).map((u) => (
              <tr key={u.id} className={u.is_banned ? "opacity-60" : ""}>
                <td className="px-5 py-3">
                  <div className="flex items-center gap-3">
                    <Avatar name={u.name} size={32} />
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 truncate font-medium text-ivory">
                        {u.name}
                        {u.email_verified && <Icon.Verified className="h-3.5 w-3.5 text-win" />}
                        {u.role === "admin" && <span className="rounded bg-gold/15 px-1.5 text-[10px] font-semibold uppercase text-gold">Admin</span>}
                      </p>
                      <p className="truncate text-xs text-mute">{u.email}</p>
                    </div>
                  </div>
                </td>
                <td className="px-3 py-3 text-mute">{timeAgo(u.created_at)}</td>
                <td className="num px-3 py-3 text-right text-ivory">{u.auctions}</td>
                <td className="num px-3 py-3 text-right text-ivory">{u.bids}</td>
                <td className="px-3 py-3">
                  {u.is_banned ? (
                    <span className="rounded-full bg-live/10 px-2.5 py-1 text-xs text-live">Suspended</span>
                  ) : (
                    <span className="rounded-full bg-win/10 px-2.5 py-1 text-xs text-win">Active</span>
                  )}
                </td>
                <td className="px-5 py-3 text-right">
                  {u.role !== "admin" && (
                    <button
                      onClick={() => toggle(u)}
                      className={`rounded-full border px-3 py-1.5 text-xs transition ${
                        u.is_banned ? "border-win/40 text-win hover:bg-win/10" : "border-live/40 text-live hover:bg-live/10"
                      }`}
                    >
                      {u.is_banned ? "Restore" : "Suspend"}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {users && users.length === 0 && <p className="px-5 py-10 text-center text-mute">No users found.</p>}
        {!users && <div className="skeleton m-5 h-40 rounded" />}
      </div>
    </div>
  );
}

function Listings() {
  const [search, setSearch] = useState("");
  const [auctions, setAuctions] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState(null);
  const [relisting, setRelisting] = useState(false);

  async function relist() {
    setRelisting(true);
    setMessage(null);
    try {
      const res = await api.post("/admin/auctions/relist-unsold");
      setMessage({ kind: "success", text: res.data.message });
      load();
    } catch (err) {
      setMessage({ kind: "error", text: err.response?.data?.message || "Could not relist auctions." });
    } finally {
      setRelisting(false);
    }
  }

  const load = useCallback(() => {
    api.get("/admin/auctions", { params: search ? { search } : {} }).then((res) => setAuctions(res.data.auctions)).catch(() => setAuctions([]));
  }, [search]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  async function remove(e) {
    e.preventDefault();
    setMessage(null);
    try {
      await api.post(`/admin/auctions/${removing.id}/remove`, { reason });
      setMessage({ kind: "success", text: `"${removing.title}" was removed. The seller and bidders have been notified.` });
      setRemoving(null);
      setReason("");
      load();
    } catch (err) {
      setMessage({ kind: "error", text: err.response?.data?.message || "Could not remove the listing." });
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SearchBox value={search} onChange={setSearch} placeholder="Search listings" />
        <button onClick={relist} disabled={relisting} className="btn-ghost" title="Reopen ended auctions that received no bids">
          <Icon.Clock className="h-4 w-4" /> {relisting ? "Relisting…" : "Relist unsold auctions"}
        </button>
      </div>
      {message && <Alert kind={message.kind}>{message.text}</Alert>}
      {removing && (
        <form onSubmit={remove} className="panel animate-rise space-y-3 border-live/30 p-5">
          <p className="font-semibold text-ivory">Remove "{removing.title}"?</p>
          <p className="text-sm text-mute">Bidding stops immediately, no winner is declared, and everyone involved is told the reason.</p>
          <input autoFocus required minLength={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason, e.g. counterfeit item" className="input" />
          <div className="flex gap-2">
            <button type="submit" className="inline-flex items-center gap-2 rounded-lg bg-live px-4 py-2 text-sm font-semibold text-white transition hover:brightness-110">
              <Icon.Trash className="h-4 w-4" /> Remove listing
            </button>
            <button type="button" onClick={() => setRemoving(null)} className="btn-ghost">
              Cancel
            </button>
          </div>
        </form>
      )}
      <div className="panel overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="border-b border-line text-left text-xs uppercase tracking-wider text-mute">
              <th className="px-5 py-3 font-medium">Listing</th>
              <th className="px-3 py-3 font-medium">Seller</th>
              <th className="px-3 py-3 text-right font-medium">Price</th>
              <th className="px-3 py-3 text-right font-medium">Bids</th>
              <th className="px-3 py-3 font-medium">Status</th>
              <th className="px-5 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-line-soft">
            {(auctions || []).map((a) => (
              <tr key={a.id}>
                <td className="max-w-[260px] px-5 py-3">
                  <Link to={`/auctions/${a.id}`} className="block truncate font-medium text-ivory hover:text-gold">
                    {a.title}
                  </Link>
                  <p className="text-xs text-mute">
                    {categoryLabel(a.category)}
                    {a.removed_reason && <span className="text-live"> · {a.removed_reason}</span>}
                  </p>
                </td>
                <td className="px-3 py-3 text-mute">{a.seller_name}</td>
                <td className="num px-3 py-3 text-right text-ivory">{formatINR(a.current_highest_bid)}</td>
                <td className="num px-3 py-3 text-right text-ivory">{a.bid_count}</td>
                <td className="px-3 py-3">
                  <div className="flex items-center gap-1.5">
                    <StatusBadge status={a.status} />
                    {a.payment_status === "PAID" && <span className="rounded-full bg-win/10 px-2 py-0.5 text-[11px] text-win">Paid</span>}
                  </div>
                </td>
                <td className="px-5 py-3 text-right">
                  {a.status !== "REMOVED" && a.payment_status !== "PAID" && (
                    <button onClick={() => setRemoving(a)} className="rounded-full border border-live/40 px-3 py-1.5 text-xs text-live transition hover:bg-live/10">
                      Remove
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {auctions && auctions.length === 0 && <p className="px-5 py-10 text-center text-mute">No listings found.</p>}
        {!auctions && <div className="skeleton m-5 h-40 rounded" />}
      </div>
    </div>
  );
}
