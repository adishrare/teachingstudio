"use client";

/** A student's own strengths: by thinking level, by course outcome, and over time. */
import { useEffect, useState } from "react";
import { EmptyNote, PanelHeader } from "@/components/student/PanelHeader";
import { byBloom, byCo, myPerformance, strengthWord, trend, type PerfRow, type Slice } from "@/lib/student-data";

function Bars({ title, note, items }: { title: string; note: string; items: Slice[] }) {
  return (
    <section aria-label={title} className="rounded-2xl border border-line p-5">
      <h2 className="text-sm font-black">{title}</h2>
      <p className="text-xs text-muted">{note}</p>
      <ul className="mt-3 space-y-2.5">
        {items.map((i) => (
          <li key={i.key} className="flex items-center gap-3 text-sm">
            <span className="w-24 shrink-0 truncate font-medium">{i.label}</span>
            <span className="h-3 min-w-0 flex-1 overflow-hidden rounded-full bg-mist" role="progressbar" aria-valuenow={i.percent} aria-valuemin={0} aria-valuemax={100} aria-label={`${i.label} ${i.percent}%`}>
              <span className={`block h-full rounded-full ${i.percent < 50 ? "bg-rose" : "bg-slate"}`} style={{ width: `${Math.min(100, i.percent)}%` }} />
            </span>
            <span className="w-12 shrink-0 text-right text-xs font-bold tabular-nums">{i.percent}%</span>
            <span className="hidden w-20 shrink-0 text-xs text-muted sm:block">{strengthWord(i.percent)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Trend({ rows }: { rows: ReturnType<typeof trend> }) {
  if (rows.length < 2) return <p className="mt-3 text-sm text-muted">The trend appears after at least two scored activities.</p>;
  const W = 560;
  const H = 150;
  const pad = 28;
  const x = (i: number) => pad + (i * (W - pad * 2)) / (rows.length - 1);
  const y = (p: number) => H - pad - (Math.min(100, p) * (H - pad * 2)) / 100;
  const pts = rows.map((r, i) => `${x(i)},${y(r.percent)}`).join(" ");
  return (
    <figure className="mt-3">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Your score in each activity, from ${rows[0]!.percent}% to ${rows.at(-1)!.percent}%`} className="h-auto w-full">
        {[0, 50, 100].map((g) => (
          <g key={g}>
            <line x1={pad} x2={W - pad} y1={y(g)} y2={y(g)} className="stroke-line" strokeWidth={1} />
            <text x={pad - 6} y={y(g) + 3} textAnchor="end" className="fill-muted text-[10px]">{g}</text>
          </g>
        ))}
        <polyline points={pts} fill="none" className="stroke-slate" strokeWidth={2} strokeLinejoin="round" />
        {rows.map((r, i) => (
          <circle key={i} cx={x(i)} cy={y(r.percent)} r={4} className="fill-slate stroke-white" strokeWidth={2}>
            <title>{`${r.title}: ${r.percent}%`}</title>
          </circle>
        ))}
      </svg>
      <figcaption className="text-xs text-muted">Each dot is one activity (quiz, assignment or test), oldest on the left. Hover a dot for its name.</figcaption>
    </figure>
  );
}

export function PerformancePanel({ courseId }: { courseId: string }) {
  const [rows, setRows] = useState<PerfRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    myPerformance(courseId).then(setRows).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [courseId]);

  const bloom = rows ? byBloom(rows) : [];
  const co = rows ? byCo(rows) : [];
  const weakest = [...bloom].sort((a, b) => a.percent - b.percent)[0];
  return (
    <div className="space-y-5">
      <PanelHeader title="Performance" note="Built from your quizzes, assignments and tests that carry a thinking level and a course outcome." />
      {error && <p role="alert" className="rounded-xl bg-peach-tint px-4 py-3 text-sm text-rose">{error}</p>}
      {!error && rows === null && <p className="text-sm text-muted">Loading…</p>}
      {rows?.length === 0 && <EmptyNote>Nothing to show yet. This fills in as quizzes finish and results are published.</EmptyNote>}
      {rows && rows.length > 0 && (
        <>
          {weakest && bloom.length > 1 && weakest.percent < 60 && (
            <p className="rounded-xl bg-sand/30 px-4 py-3 text-sm">
              Your lowest area is <strong>{weakest.label}</strong> ({weakest.percent}%). Practise questions that ask you to {weakest.label.toLowerCase()}.
            </p>
          )}
          <Bars title="By thinking level" note="Marks earned at each level of Bloom's taxonomy." items={bloom} />
          <Bars title="By course outcome" note="Marks earned towards each course outcome." items={co} />
          <section aria-label="Over time" className="rounded-2xl border border-line p-5">
            <h2 className="text-sm font-black">Over time</h2>
            <Trend rows={trend(rows)} />
          </section>
        </>
      )}
    </div>
  );
}
