"use client";

/** Small shared pieces of the administration console. */
import type { LearnerStatus } from "@/lib/admin";
import { STATUS_LABEL } from "@/lib/admin";

export const card = "rounded-xl border border-line bg-white p-5 dark:bg-dark-card";
export const input = "rounded-xl border border-line bg-white px-3 py-2 text-sm dark:bg-dark-bg";
export const btn = "rounded-lg bg-slate px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
export const quiet = "rounded-lg border border-line px-3 py-1.5 text-sm font-semibold hover:bg-mist";

export function Stat({ label, value, note, tone }: { label: string; value: React.ReactNode; note?: string; tone?: "warn" | "good" }) {
  return (
    <div className={card}>
      <p className="text-xs font-semibold text-muted">{label}</p>
      <p className={`mt-1 text-3xl font-extrabold tabular-nums ${tone === "warn" ? "text-clay" : tone === "good" ? "text-deep-sage" : ""}`}>{value}</p>
      {note && <p className="mt-1 text-xs text-muted">{note}</p>}
    </div>
  );
}

const TONE: Record<LearnerStatus, string> = {
  slow: "bg-peach-tint text-rose",
  fast: "bg-sage-tint text-deep-sage",
  none: "bg-mist text-muted",
  unclassified: "bg-sand/50 text-clay",
};
export function StatusPill({ status }: { status: LearnerStatus }) {
  return <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE[status]}`}>{STATUS_LABEL[status]}</span>;
}

/** A percentage as a bar with its number; "–" when there is no figure. */
export function Bar({ value, label }: { value: number | null; label: string }) {
  if (value === null || value === undefined) return <span className="text-muted" aria-label={`${label}: no data`}>–</span>;
  return (
    <span className="inline-flex items-center gap-2">
      <span className="h-2 w-20 overflow-hidden rounded-full bg-mist" role="progressbar" aria-label={label} aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}>
        <span className="block h-full rounded-full bg-slate" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
      </span>
      <span className="w-9 tabular-nums">{Math.round(value)}%</span>
    </span>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-muted">{children}</p>;
}
export const fmtDate = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");
export const fmtTime = (d: string) => new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
