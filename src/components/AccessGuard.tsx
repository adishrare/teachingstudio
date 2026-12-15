"use client";

/** Replaces the page with a notice when Wingfold Control says this teacher's account is suspended, closed or without a plan. */
import { useEffect, useState } from "react";
import { checkAccess, type AccessState } from "@/lib/access";

const RECHECK_MS = 5 * 60 * 1000;

export function AccessGuard({ children, onSignOut }: { children: React.ReactNode; onSignOut: () => void }) {
  const [blocked, setBlocked] = useState<AccessState | null>(null);
  const [busy, setBusy] = useState(false);
  const recheck = () => { setBusy(true); void checkAccess().then((a) => setBlocked(a.allowed ? null : a)).finally(() => setBusy(false)); };
  useEffect(() => {
    let alive = true;
    const run = () => void checkAccess().then((a) => alive && setBlocked(a.allowed ? null : a));
    run();
    const t = setInterval(run, RECHECK_MS);
    const onShow = () => document.visibilityState === "visible" && run();
    document.addEventListener("visibilitychange", onShow);
    return () => {
      alive = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, []);
  if (!blocked) return <>{children}</>;
  return (
    <div role="alert" className="mx-auto mt-10 max-w-md rounded-2xl bg-white p-7 text-center shadow-xs dark:bg-dark-card">
      <h1 className="text-lg font-black">Account not available</h1>
      <p className="mt-2 text-sm text-muted dark:text-sky">{blocked.message}</p>
      <button type="button" onClick={recheck} disabled={busy} className="mt-5 mr-2 rounded-xl border border-line px-4 py-2 text-sm font-bold disabled:opacity-60">{busy ? "Checking…" : "Check again"}</button>
      <button type="button" onClick={onSignOut} className="mt-5 rounded-xl bg-ink px-4 py-2 text-sm font-bold text-white dark:bg-sky dark:text-ink">Sign out</button>
    </div>
  );
}
