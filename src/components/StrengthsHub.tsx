import { BrandMark } from "@/components/BrandMark";

type Strength = { title: string; text: string };

/*
 * The strengths as a hub: Wingfold Edu at the centre, a dotted outer ring, and a spoke from that ring
 * to each strength. Wide screens get the radial layout; narrow screens get the same idea
 * unrolled into a vertical spine so nothing is cramped.
 *
 * Geometry is in a 1040 × 760 frame and placed in percentages, so it scales with the container.
 */
const W = 1040;
const H = 760;
const C = { x: 520, y: 382 }; // centre
const HUB_R = 112; // centre circle
const RING_R = 138; // dotted outer ring the spokes leave from
const ORBIT_R = 292; // where the satellites sit
const SAT_R = 106; // satellite circle

function satellites(n: number) {
  return Array.from({ length: n }, (_, i) => {
    const a = ((-90 + (360 / n) * i) * Math.PI) / 180;
    return { x: C.x + ORBIT_R * Math.cos(a), y: C.y + ORBIT_R * Math.sin(a), a };
  });
}

const pctX = (x: number) => `${(x / W) * 100}%`;
const pctY = (y: number) => `${(y / H) * 100}%`;

/** `compact` keeps the vertical layout at every width, for use in a half-width column. */
export function StrengthsHub({ hub, strengths, compact = false }: { hub: string; strengths: Strength[]; compact?: boolean }) {
  const pts = satellites(strengths.length);

  return (
    <>
      {/* Wide screens: radial */}
      <div className={`relative mx-auto hidden w-full max-w-[1040px] ${compact ? "" : "lg:block"}`} style={{ aspectRatio: `${W} / ${H}` }}>
        <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 h-full w-full" aria-hidden="true">
          {/* faint orbit through the satellites */}
          <circle cx={C.x} cy={C.y} r={ORBIT_R} fill="none" className="stroke-stone dark:stroke-dark-card" strokeWidth="1" />
          {/* outer ring of the hub */}
          <circle cx={C.x} cy={C.y} r={RING_R} fill="none" className="stroke-clay/60 dark:stroke-sand/50" strokeWidth="1.5" strokeDasharray="2 6" strokeLinecap="round" />
          {pts.map((p, i) => {
            const sx = C.x + RING_R * Math.cos(p.a);
            const sy = C.y + RING_R * Math.sin(p.a);
            const ex = p.x - SAT_R * Math.cos(p.a);
            const ey = p.y - SAT_R * Math.sin(p.a);
            return (
              <g key={i}>
                <line x1={sx} y1={sy} x2={ex} y2={ey} className="stroke-clay dark:stroke-sand" strokeWidth="1.5" />
                <circle cx={sx} cy={sy} r="5" className="fill-cocoa dark:fill-sand" />
                <circle cx={ex} cy={ey} r="3.5" className="fill-clay dark:fill-sand" />
              </g>
            );
          })}
        </svg>

        {/* hub */}
        <div
          className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full bg-cocoa text-center text-linen shadow-[0_24px_50px_-24px_rgba(114,62,49,0.7)] dark:bg-sand dark:text-cocoa"
          style={{ left: pctX(C.x), top: pctY(C.y), width: pctX(HUB_R * 2), aspectRatio: "1" }}
        >
          <span className="rounded-full bg-linen p-2">
            <BrandMark size={58} />
          </span>
          <span className="mt-2 font-heading text-[22px] font-semibold tracking-[-0.02em]">Wingfold Edu</span>
          <span className="mt-1 max-w-[15ch] text-[12.5px] leading-snug opacity-85">{hub}</span>
        </div>

        {/* satellites */}
        <ul>
          {strengths.map((s, i) => (
            <li
              key={s.title}
              className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full border border-sand bg-linen px-6 text-center shadow-[0_18px_40px_-28px_rgba(114,62,49,0.6)] dark:border-sand/30 dark:bg-dark-card"
              style={{ left: pctX(pts[i]!.x), top: pctY(pts[i]!.y), width: pctX(SAT_R * 2), aspectRatio: "1" }}
            >
              <h3 className="font-heading text-[15.5px] font-bold leading-tight tracking-[-0.01em] text-cocoa dark:text-linen">{s.title}</h3>
              <p className="mt-2 text-[12.5px] leading-[1.45] text-muted dark:text-stone">{s.text}</p>
            </li>
          ))}
        </ul>
      </div>

      {/* Narrow screens: the hub on top, the strengths along a spine */}
      <div className={compact ? "" : "lg:hidden"}>
        <div className="mx-auto flex h-40 w-40 flex-col items-center justify-center rounded-full bg-cocoa text-center text-linen ring-[10px] ring-sand/40 dark:bg-sand dark:text-cocoa">
          <span className="rounded-full bg-linen p-1.5">
            <BrandMark size={44} />
          </span>
          <span className="mt-1.5 font-heading text-lg font-semibold">Wingfold Edu</span>
        </div>
        <ul className="relative mx-auto mt-0 max-w-md pt-8">
          <span aria-hidden="true" className="absolute bottom-10 left-[27px] top-0 w-[1.5px] bg-clay/60 dark:bg-sand/50" />
          {strengths.map((s) => (
            <li key={s.title} className="relative flex items-start gap-4 pb-7 last:pb-0">
              <span aria-hidden="true" className="relative z-10 mt-1 flex h-14 w-14 shrink-0 items-center justify-center rounded-full border border-sand bg-linen dark:border-dark-card dark:bg-dark-card">
                <span className="h-2.5 w-2.5 rounded-full bg-cocoa dark:bg-sand" />
              </span>
              <div>
                <h3 className="font-heading text-lg font-bold leading-snug">{s.title}</h3>
                <p className="mt-1 text-[15px] leading-6 text-muted dark:text-stone">{s.text}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
