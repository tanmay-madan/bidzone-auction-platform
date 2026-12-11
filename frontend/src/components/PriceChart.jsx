import { useMemo, useState } from "react";
import { formatINR, formatINRCompact } from "../utils/format";

// Step chart of the price over time: flat between bids, a jump at each
// accepted bid. Plain SVG, no chart library.
export default function PriceChart({ startingPrice, startsAt, points, endsAt, closed }) {
  const [hover, setHover] = useState(null);
  const W = 640;
  const H = 200;
  const pad = { l: 8, r: 8, t: 16, b: 22 };

  const series = useMemo(() => {
    const start = { amount: Number(startingPrice), at: new Date(startsAt).getTime() };
    const list = [start, ...points.map((p) => ({ amount: Number(p.amount), at: new Date(p.at).getTime() }))];
    const last = list[list.length - 1];
    const endAt = Math.min(Date.now(), new Date(endsAt).getTime());
    return { list, tail: { amount: last.amount, at: Math.max(endAt, last.at) } };
  }, [startingPrice, startsAt, points, endsAt]);

  const { list, tail } = series;
  const all = [...list, tail];
  const minT = list[0].at;
  const maxT = Math.max(tail.at, minT + 1);
  const minV = Math.min(...all.map((p) => p.amount));
  const maxV = Math.max(...all.map((p) => p.amount));
  const spanV = Math.max(maxV - minV, maxV * 0.02, 1);
  const lo = minV - spanV * 0.15;
  const hi = maxV + spanV * 0.15;

  const x = (t) => pad.l + ((t - minT) / (maxT - minT)) * (W - pad.l - pad.r);
  const y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);

  let d = `M ${x(list[0].at)} ${y(list[0].amount)}`;
  for (let i = 1; i < list.length; i++) {
    d += ` H ${x(list[i].at)} V ${y(list[i].amount)}`;
  }
  d += ` H ${x(tail.at)}`;
  const area = `${d} V ${H - pad.b} H ${x(list[0].at)} Z`;

  const lift = list[0].amount > 0 ? ((tail.amount - list[0].amount) / list[0].amount) * 100 : 0;
  const shown = hover ?? list.length - 1;
  const point = list[shown];

  if (points.length === 0) {
    return (
      <div className="glass flex h-40 items-center justify-center rounded-xl text-sm text-mute">
        The price chart starts with the first bid.
      </div>
    );
  }

  return (
    <div className="panel p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="eyebrow text-[10px]">{hover === null ? (closed ? "Final price" : "Latest price") : `Bid ${shown}`}</p>
          <p className="num mt-1 text-2xl font-semibold text-ivory">{formatINR(point.amount)}</p>
          <p className="mt-0.5 text-xs text-mute">
            {new Date(point.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
          </p>
        </div>
        <div className="text-right">
          <p className="eyebrow text-[10px]">Since opening</p>
          <p className={`num mt-1 text-lg font-semibold ${lift > 0 ? "text-win" : "text-mute"}`}>
            {lift > 0 ? "+" : ""}
            {lift.toFixed(1)}%
          </p>
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-44 w-full overflow-visible" role="img" aria-label="Price over time">
        <defs>
          <linearGradient id="price-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgb(var(--gold))" stopOpacity="0.32" />
            <stop offset="100%" stopColor="rgb(var(--gold))" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} x1={pad.l} x2={W - pad.r} y1={pad.t + f * (H - pad.t - pad.b)} y2={pad.t + f * (H - pad.t - pad.b)} stroke="currentColor" className="text-line" strokeDasharray="3 5" />
        ))}
        <path d={area} fill="url(#price-fill)" />
        <path d={d} fill="none" stroke="rgb(var(--gold))" strokeWidth="2.5" strokeLinejoin="round" />
        {list.map((p, i) => (
          <g key={i}>
            <circle
              cx={x(p.at)}
              cy={y(p.amount)}
              r={i === shown ? 6 : i === 0 ? 0 : 3.5}
              fill={i === shown ? "rgb(var(--gold))" : "rgb(var(--bg))"}
              stroke="rgb(var(--gold))"
              strokeWidth="2"
              className="transition-all"
            />
            {i > 0 && (
              <rect
                x={x(p.at) - 14}
                y={pad.t}
                width="28"
                height={H - pad.t - pad.b}
                fill="transparent"
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onClick={() => setHover(i)}
              />
            )}
          </g>
        ))}
        <text x={pad.l} y={H - 4} className="fill-current text-mute" fontSize="11">
          {formatINRCompact(list[0].amount)} opening
        </text>
        <text x={W - pad.r} y={H - 4} textAnchor="end" className="fill-current text-mute" fontSize="11">
          {points.length} {points.length === 1 ? "bid" : "bids"}
        </text>
      </svg>
    </div>
  );
}
