"use client";

/**
 * Small SVG charts for Performance Tracking, drawn to one set of rules:
 * single-hue marks (var(--color-slate): cocoa in light mode, sand in dark), thin bars with 4px
 * rounded data-ends, 2px lines, 8px markers with a surface ring, hairline grid, values in text
 * colours, and a native tooltip on every mark. Colour never carries meaning alone: every bar has
 * its value beside it and every chart sits next to its numbers.
 */
import type { ReactNode } from "react";
import { kde, normalPdf, type ClassAverages, type Zone } from "@/lib/performance";

const MARK = "var(--color-slate)";
const SURFACE = "var(--color-white)";
const GRID = "var(--color-line)";
const TEXT = "var(--color-muted)";

/** Horizontal bars, one row per item, value at the tip (PT-12, PT-4). */
export function BarList({
  rows,
  max = 100,
  unit = "%",
  label,
  extra,
}: {
  rows: { key: string; label: string; value: number | null; tooltip?: string }[];
  max?: number;
  unit?: string;
  label: string;
  extra?: (key: string) => ReactNode;
}) {
  if (rows.length === 0) return <p className="text-sm text-muted">No data yet.</p>;
  return (
    <ul aria-label={label} className="space-y-2">
      {rows.map((r) => {
        const pct = r.value === null ? 0 : Math.max(0, Math.min(1, r.value / max));
        return (
          <li key={r.key} className="grid grid-cols-[minmax(0,7rem)_minmax(3rem,1fr)_auto] items-center gap-3 text-sm" title={r.tooltip}>
            <span className="truncate">{r.label}</span>
            <svg viewBox="0 0 100 10" preserveAspectRatio="none" className="h-3 w-full" aria-hidden="true">
              <line x1="0" y1="5" x2="100" y2="5" stroke={GRID} strokeWidth="0.5" vectorEffect="non-scaling-stroke" />
              {r.value !== null && pct > 0 && <rect x="0" y="1" width={pct * 100} height="8" rx="1.2" fill={MARK} />}
            </svg>
            <span className="min-w-[3.5rem] text-right tabular-nums whitespace-nowrap">
              {r.value === null ? <span className="text-muted">–</span> : `${r.value}${unit}`}
              {extra?.(r.key)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** Ten 10-point bins as columns, 2px gaps, counts on hover (PT-10). */
export function Histogram({ bins, label }: { bins: number[]; label: string }) {
  const W = 300;
  const H = 90;
  const top = Math.max(1, ...bins);
  const bw = W / bins.length;
  // Columns at most ~24px wide on screen, with air between them.
  const barW = Math.min(bw - 4, 18);
  return (
    <svg viewBox={`0 0 ${W} ${H + 16}`} className="h-auto w-full max-w-sm" role="img" aria-label={label}>
      <line x1="0" y1={H} x2={W} y2={H} stroke={GRID} strokeWidth="1" />
      {bins.map((c, i) => {
        const h = (c / top) * (H - 6);
        return (
          <g key={i}>
            <title>{`${i * 10}–${i === 9 ? 100 : i * 10 + 9}%: ${c} student${c === 1 ? "" : "s"}`}</title>
            <rect x={i * bw} y={0} width={bw} height={H} fill="transparent" />
            {c > 0 && <path d={roundedTop(i * bw + (bw - barW) / 2, H - h, barW, h, 4)} fill={MARK} />}
          </g>
        );
      })}
      {[0, 50, 100].map((t) => (
        <text key={t} x={(t / 100) * W} y={H + 13} fontSize="10" fill={TEXT} textAnchor={t === 0 ? "start" : t === 100 ? "end" : "middle"}>
          {t}%
        </text>
      ))}
    </svg>
  );
}

/**
 * Marks distribution (PT-10): the actual marks as 10-point columns, their actual shape as a
 * smoothed solid line, and the bell curve (Gaussian) with the same class mean and SD as a dashed
 * line, so the teacher sees at a glance whether the class follows a bell curve and, if not, how
 * it differs. A dotted vertical rule marks the class mean. Legend below; numbers beside it.
 */
export function DistributionChart({
  bins,
  values,
  mean,
  sd,
  label,
}: {
  bins: number[];
  values: number[];
  mean: number;
  sd: number;
  label: string;
}) {
  const W = 360;
  const H = 150;
  const n = values.length;
  const xs = Array.from({ length: 101 }, (_, i) => i);
  // Expected students per 10-mark column, so curves and columns share one axis.
  const toCount = (density: number) => density * n * 10;
  const actual = sd > 0 && n >= 2 ? kde(values, xs).map(toCount) : null;
  const bell = sd > 0 ? xs.map((x) => toCount(normalPdf(x, mean, sd))) : null;
  const top = Math.max(1, ...bins, ...(actual ?? []), ...(bell ?? [])) * 1.08;
  const X = (pct: number) => (pct / 100) * W;
  const Y = (count: number) => H - (count / top) * (H - 4);
  const line = (ys: number[]) => ys.map((y, i) => `${i === 0 ? "M" : "L"}${X(xs[i]!).toFixed(1)},${Y(y).toFixed(1)}`).join(" ");
  const bw = W / bins.length;
  const barW = Math.min(bw - 4, 26);
  const BELL = "var(--color-clay)";

  return (
    <figure className="max-w-md">
      <svg viewBox={`0 0 ${W} ${H + 18}`} className="h-auto w-full" role="img" aria-label={label}>
        <line x1="0" y1={H} x2={W} y2={H} stroke={GRID} strokeWidth="1" />
        {bins.map((c, i) => {
          const h = (c / top) * (H - 4);
          return (
            <g key={i}>
              <title>{`${i * 10}–${i === 9 ? 100 : i * 10 + 9}%: ${c} student${c === 1 ? "" : "s"}`}</title>
              <rect x={i * bw} y={0} width={bw} height={H} fill="transparent" />
              {c > 0 && <path d={roundedTop(i * bw + (bw - barW) / 2, H - h, barW, h, 4)} fill={MARK} opacity="0.28" />}
            </g>
          );
        })}
        {bell && <path d={line(bell)} fill="none" stroke={BELL} strokeWidth="2" strokeDasharray="6 5" strokeLinecap="round" />}
        {actual && <path d={line(actual)} fill="none" stroke={MARK} strokeWidth="2" strokeLinejoin="round" />}
        <line x1={X(mean)} y1={4} x2={X(mean)} y2={H} stroke={TEXT} strokeWidth="1" strokeDasharray="1 4" strokeLinecap="round" />
        <text x={Math.min(W - 4, Math.max(4, X(mean) + 4))} y={12} fontSize="10" fill={TEXT} textAnchor={X(mean) > W - 70 ? "end" : "start"}>
          class mean {mean}%
        </text>
        {[0, 50, 100].map((t) => (
          <text key={t} x={X(t)} y={H + 14} fontSize="10" fill={TEXT} textAnchor={t === 0 ? "start" : t === 100 ? "end" : "middle"}>
            {t}%
          </text>
        ))}
      </svg>
      <figcaption className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-[2px] bg-slate/30" /> Students per 10 marks
        </span>
        {actual && (
          <span className="inline-flex items-center gap-1.5">
            <svg width="18" height="6" aria-hidden="true"><line x1="0" y1="3" x2="18" y2="3" stroke={MARK} strokeWidth="2" /></svg> Actual shape
          </span>
        )}
        {bell && (
          <span className="inline-flex items-center gap-1.5">
            <svg width="18" height="6" aria-hidden="true"><line x1="0" y1="3" x2="18" y2="3" stroke={BELL} strokeWidth="2" strokeDasharray="5 3" /></svg> Bell curve (same mean and SD)
          </span>
        )}
      </figcaption>
    </figure>
  );
}

/** Zone colours for the class-average curve: light red, dark red, light green, dark green. */
export const ZONE_FILL: Record<Zone, string> = {
  "very-low": "#c8453e",
  low: "#f2b5b0",
  regular: "#b9e0b4",
  high: "#4f9a5a",
};
export const ZONE_NAME: Record<Zone, string> = {
  "very-low": "Well below",
  low: "Below",
  regular: "Regular",
  high: "Above",
};

/**
 * The class's average marks (CA, tests and assignments together): x is the average mark, y the number
 * of students. A smooth, Gaussian-like curve is drawn from the students' real averages and its area is
 * shaded by zone; faint columns show the actual counts per 5 marks.
 */
export function ClassAverageChart({ data, name = "Class average marks", testId = "class-average-chart" }: { data: ClassAverages; name?: string; testId?: string }) {
  const W = 420;
  const H = 170;
  const { values, cuts } = data;
  const n = values.length;
  if (n === 0) return <p className="text-sm text-muted">No scores yet, so there is nothing to plot.</p>;
  const xs = Array.from({ length: 101 }, (_, i) => i);
  const width = 5;
  const bins = Array.from({ length: 20 }, (_, i) => values.filter((v) => (i === 19 ? v >= 95 : v >= i * width && v < (i + 1) * width)).length);
  // Curve in students per 5 marks. One student alone gets a narrow bump so the shading still shows.
  const sd = data.sd > 0 ? data.sd : 8;
  const h = Math.max(3, 1.06 * sd * Math.pow(Math.max(n, 2), -0.2));
  const curve = kde(values, xs, h).map((d) => d * n * width);
  const top = Math.max(1, ...bins, ...curve) * 1.12;
  const X = (pct: number) => (pct / 100) * W;
  const Y = (c: number) => H - (c / top) * (H - 6);
  const range = (from: number, to: number) => {
    const pts = xs.filter((x) => x >= from && x <= to);
    if (pts.length < 2) return "";
    return `M${X(pts[0]!)},${H} ` + pts.map((x) => `L${X(x).toFixed(1)},${Y(curve[x]!).toFixed(1)}`).join(" ") + ` L${X(pts[pts.length - 1]!)},${H} Z`;
  };
  const zones: { zone: Zone; from: number; to: number }[] = [
    { zone: "very-low", from: 0, to: cuts.veryLow },
    { zone: "low", from: cuts.veryLow, to: cuts.low },
    { zone: "regular", from: cuts.low, to: cuts.high },
    { zone: "high", from: cuts.high, to: 100 },
  ];
  const counts: Record<Zone, number> = { "very-low": data.zones["very-low"].length, low: data.zones.low.length, regular: data.zones.regular.length, high: data.zones.high.length };
  const summary = `${name}, ${n} students: ${counts["very-low"]} below ${cuts.veryLow}%, ${counts.low} from ${cuts.veryLow}% to below ${cuts.low}%, ${counts.regular} from ${cuts.low}% to below ${cuts.high}%, ${counts.high} at ${cuts.high}% or more.`;
  const line = curve.map((y, i) => `${i === 0 ? "M" : "L"}${X(i).toFixed(1)},${Y(y).toFixed(1)}`).join(" ");
  const bw = W / bins.length;

  return (
    <figure className="max-w-xl">
      <svg viewBox={`0 0 ${W} ${H + 34}`} className="h-auto w-full" role="img" aria-label={summary} data-testid={testId}>
        <line x1="0" y1={H} x2={W} y2={H} stroke={GRID} strokeWidth="1" />
        {zones.map(({ zone, from, to }) => (
          <path key={zone} d={range(from, to)} fill={ZONE_FILL[zone]} data-zone={zone}>
            <title>{`${ZONE_NAME[zone]}: ${counts[zone]} student${counts[zone] === 1 ? "" : "s"}`}</title>
          </path>
        ))}
        {bins.map((c, i) =>
          c > 0 ? (
            <g key={i}>
              <title>{`${i * width}–${i === 19 ? 100 : i * width + width - 1}%: ${c} student${c === 1 ? "" : "s"}`}</title>
              <rect x={i * bw + 2} y={Y(c)} width={bw - 4} height={H - Y(c)} fill={MARK} opacity="0.18" rx="2" />
            </g>
          ) : null,
        )}
        <path d={line} fill="none" stroke={MARK} strokeWidth="2" strokeLinejoin="round" />
        {[cuts.veryLow, cuts.low, cuts.high].map((c) => (
          <line key={c} x1={X(c)} y1={4} x2={X(c)} y2={H} stroke={TEXT} strokeWidth="1" strokeDasharray="2 4" />
        ))}
        {[0, 25, 50, 75, 100].map((t) => (
          <text key={t} x={X(t)} y={H + 13} fontSize="10" fill={TEXT} textAnchor={t === 0 ? "start" : t === 100 ? "end" : "middle"}>
            {t}%
          </text>
        ))}
        <text x={0} y={H + 28} fontSize="10" fill={TEXT}>
          Average marks (x) · students (y), highest column {Math.max(...bins)}
        </text>
      </svg>
      <figcaption className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
        {zones.map(({ zone, from, to }) => (
          <span key={zone} className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-[2px]" style={{ background: ZONE_FILL[zone] }} />
            {ZONE_NAME[zone]} ({zone === "high" ? `${from}% and over` : zone === "very-low" ? `under ${to}%` : `${from}–${to}%`}): <b className="text-ink">{counts[zone]}</b>
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

function roundedTop(x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + w - rr} Q${x + w},${y} ${x + w},${y + rr} V${y + h} Z`;
}

/** Student scores over time with the class mean as a reference (PT-3). Two series, so a legend. */
export function TrendChart({
  points,
  label,
}: {
  points: { label: string; kind: string; pct: number; classPct: number | null }[];
  label: string;
}) {
  if (points.length === 0) return <p className="text-sm text-muted">No scores yet.</p>;
  const W = 560;
  const H = 180;
  const L = 32;
  const R = 12;
  const T = 10;
  const B = 22;
  const x = (i: number) => L + (points.length === 1 ? (W - L - R) / 2 : (i / (points.length - 1)) * (W - L - R));
  const y = (v: number) => T + (1 - v / 100) * (H - T - B);
  const line = (vals: (number | null)[]) =>
    vals
      .map((v, i) => (v === null ? null : `${x(i)},${y(v)}`))
      .filter(Boolean)
      .join(" ");
  return (
    <figure className="space-y-2">
      <div className="flex flex-wrap gap-4 text-xs text-muted" aria-hidden="true">
        <span className="inline-flex items-center gap-1.5">
          <svg width="18" height="8">
            <line x1="0" y1="4" x2="18" y2="4" stroke={MARK} strokeWidth="2" />
            <circle cx="9" cy="4" r="3" fill={MARK} />
          </svg>
          This student
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="18" height="8">
            <line x1="0" y1="4" x2="18" y2="4" stroke="var(--color-stone)" strokeWidth="2" />
          </svg>
          Class mean
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={label}>
        {[0, 50, 100].map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke={GRID} strokeWidth="1" />
            <text x={L - 6} y={y(t) + 3} fontSize="10" textAnchor="end" fill={TEXT}>
              {t}
            </text>
          </g>
        ))}
        <polyline points={line(points.map((p) => p.classPct))} fill="none" stroke="var(--color-stone)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        <polyline points={line(points.map((p) => p.pct))} fill="none" stroke={MARK} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {points.map((p, i) => (
          <g key={i}>
            <title>{`${p.kind}: ${p.label}\nThis student ${p.pct}%${p.classPct !== null ? `, class mean ${p.classPct}%` : ""}`}</title>
            <circle cx={x(i)} cy={y(p.pct)} r="12" fill="transparent" />
            <circle cx={x(i)} cy={y(p.pct)} r="4" fill={MARK} stroke={SURFACE} strokeWidth="2" />
          </g>
        ))}
        <text x={x(points.length - 1)} y={y(points[points.length - 1]!.pct) - 9} fontSize="11" textAnchor="end" fill="var(--color-ink)" fontWeight="600">
          {points[points.length - 1]!.pct}%
        </text>
        <text x={L} y={H - 4} fontSize="10" fill={TEXT}>
          {points[0]!.label.slice(0, 28)}
        </text>
        {points.length > 1 && (
          <text x={W - R} y={H - 4} fontSize="10" fill={TEXT} textAnchor="end">
            {points[points.length - 1]!.label.slice(0, 28)}
          </text>
        )}
      </svg>
    </figure>
  );
}

/** Speed against accuracy, one dot per student, split into four quadrants (RT-6). */
export function ProfileScatter({
  dots,
  thresholdPct,
  label,
}: {
  dots: { id: string; name: string; speed: number; accuracy: number; profile: string }[];
  thresholdPct: number;
  label: string;
}) {
  const W = 520;
  const H = 300;
  const P = 34;
  const span = Math.max(1.5, ...dots.map((d) => Math.abs(d.speed))) * 1.1;
  const x = (s: number) => P + ((s + span) / (2 * span)) * (W - 2 * P);
  const y = (a: number) => P / 2 + (1 - a / 100) * (H - P - P / 2);
  const corner = (tx: number, ty: number, text: string, anchor: "start" | "end") => (
    <text x={tx} y={ty} fontSize="11" fill={TEXT} textAnchor={anchor}>
      {text}
    </text>
  );
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={label}>
      <rect x={P} y={P / 2} width={W - 2 * P} height={H - P - P / 2} fill="none" stroke={GRID} />
      <line x1={x(0)} x2={x(0)} y1={P / 2} y2={H - P} stroke="var(--color-stone)" strokeWidth="1" />
      <line x1={P} x2={W - P} y1={y(thresholdPct)} y2={y(thresholdPct)} stroke="var(--color-stone)" strokeWidth="1" />
      {corner(P + 6, P / 2 + 14, "Quick, mostly correct", "start")}
      {corner(W - P - 6, P / 2 + 14, "Takes time, correct", "end")}
      {corner(P + 6, H - P - 6, "Quick, often wrong", "start")}
      {corner(W - P - 6, H - P - 6, "Takes time, often wrong", "end")}
      {dots.map((d) => (
        <g key={d.id}>
          <title>{`${d.name}: ${d.profile}\nRelative speed ${d.speed > 0 ? "+" : ""}${d.speed} (negative is quicker), accuracy ${d.accuracy}%`}</title>
          <circle cx={x(d.speed)} cy={y(d.accuracy)} r="10" fill="transparent" />
          <circle cx={x(d.speed)} cy={y(d.accuracy)} r="4.5" fill={MARK} stroke={SURFACE} strokeWidth="2" />
        </g>
      ))}
      <text x={P} y={H - 8} fontSize="10" fill={TEXT}>
        Quicker than the class
      </text>
      <text x={W - P} y={H - 8} fontSize="10" fill={TEXT} textAnchor="end">
        Slower than the class
      </text>
      <text x={P - 6} y={y(100) + 3} fontSize="10" fill={TEXT} textAnchor="end">
        100
      </text>
      <text x={P - 6} y={y(thresholdPct) + 3} fontSize="10" fill={TEXT} textAnchor="end">
        {thresholdPct}
      </text>
      <text x={P - 6} y={y(0) + 3} fontSize="10" fill={TEXT} textAnchor="end">
        0
      </text>
    </svg>
  );
}

/** Background for a heat-map cell: one hue from surface (0%) to the mark colour (100%). */
export function heatStyle(pct: number | null | undefined): { background?: string; color?: string } {
  if (pct === null || pct === undefined) return {};
  const p = Math.max(0, Math.min(100, pct));
  return {
    background: `color-mix(in oklab, ${MARK} ${Math.round(6 + p * 0.94)}%, ${SURFACE})`,
    color: p >= 50 ? SURFACE : "var(--color-ink)",
  };
}
