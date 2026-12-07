"use client";

import Link from "next/link";

export function LoadingScreen({ label = "Loading your workspace…" }: { label?: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-mist/40 text-sm font-bold text-muted dark:bg-dark-bg dark:text-dark-text">
      <span role="status" aria-live="polite">{label}</span>
    </div>
  );
}

export function LoadErrorScreen({ message }: { message: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-mist/40 p-6 dark:bg-dark-bg">
      <div className="max-w-md rounded-2xl bg-white p-6 text-sm shadow-xs dark:bg-dark-card dark:text-dark-text">
        <p className="font-black text-rose">Could not load your data.</p>
        <p className="mt-2 text-muted dark:text-dark-text/80">{message}</p>
        <div className="mt-4 flex gap-3">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-xl bg-slate px-4 py-2 text-xs font-bold text-white"
          >
            Try again
          </button>
          <Link href="/login/" className="rounded-xl border border-mist px-4 py-2 text-xs font-bold">
            Sign in again
          </Link>
        </div>
      </div>
    </div>
  );
}
