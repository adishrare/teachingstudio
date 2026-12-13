"use client";
import { type ReactNode, useState } from "react";

export const inputCls = "w-full rounded-lg border border-stone bg-white px-3 py-2 text-sm text-ink placeholder:text-muted/70";
export const btn = "inline-flex items-center justify-center gap-2 rounded-lg bg-cocoa px-4 py-2 text-sm font-bold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50";
export const btn2 = "inline-flex items-center justify-center gap-2 rounded-lg border border-stone bg-white px-4 py-2 text-sm font-bold text-cocoa hover:bg-linen disabled:opacity-50";

export function Card({ title, action, children, className = "" }: { title?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-stone bg-card p-4 sm:p-5 ${className}`}>
      {(title || action) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="text-base font-black">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block text-xs font-bold text-muted">
      {label}
      <div className="mt-1 font-normal">{children}</div>
      {hint && <span className="mt-1 block text-[11px] font-normal text-muted">{hint}</span>}
    </label>
  );
}

const TONE: Record<string, string> = {
  good: "bg-[#e3f1e8] text-good", warn: "bg-[#fbefd5] text-warn", bad: "bg-[#f8e1e1] text-bad", info: "bg-stone/60 text-cocoa",
};
export function Badge({ tone = "info", children }: { tone?: "good" | "warn" | "bad" | "info"; children: ReactNode }) {
  return <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold ${TONE[tone]}`}>{children}</span>;
}
export const statusTone = (s: string): "good" | "warn" | "bad" | "info" =>
  ["active", "succeeded"].includes(s) ? "good" : ["trial", "grace", "pending", "scheduled"].includes(s) ? "warn" : ["expired", "cancelled", "suspended", "closed", "failed"].includes(s) ? "bad" : "info";

export function Alert({ kind = "error", children }: { kind?: "error" | "ok"; children: ReactNode }) {
  return <p role={kind === "error" ? "alert" : "status"} className={`rounded-lg px-3 py-2 text-sm font-bold ${kind === "error" ? "bg-[#f8e1e1] text-bad" : "bg-[#e3f1e8] text-good"}`}>{children}</p>;
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-3 sm:p-8">
      <div className="w-full max-w-2xl rounded-2xl bg-card p-5 shadow-xl">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-lg font-black">{title}</h2>
          <button type="button" onClick={onClose} className={btn2} aria-label="Close">Close</button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Runs an action, shows the database's own message if it refuses. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError("");
    try {
      await fn();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, setError };
}

export function Table({ head, children, empty }: { head: string[]; children: ReactNode; empty?: string }) {
  const has = Array.isArray(children) ? children.length > 0 : Boolean(children);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-left text-sm">
        <thead>
          <tr className="border-b border-stone text-[11px] font-bold uppercase tracking-wide text-muted">
            {head.map((h) => <th key={h} className="px-2 py-2">{h}</th>)}
          </tr>
        </thead>
        <tbody className="[&_td]:px-2 [&_td]:py-2.5 [&_tr]:border-b [&_tr]:border-stone/60">{children}</tbody>
      </table>
      {!has && <p className="px-2 py-6 text-center text-sm text-muted">{empty ?? "Nothing here yet."}</p>}
    </div>
  );
}
