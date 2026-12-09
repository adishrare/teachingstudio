"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Trash2, Undo2, X } from "lucide-react";
import { TRASH_DAYS, TRASH_EVENT, rememberTrashOrigin } from "@/lib/trash";

/**
 * After something is moved to the Trash: "… moved to the Trash. Undo · Open Trash", for 10 seconds.
 * The page passes `onUndo`, which restores the item into its own state.
 */
export function TrashToast({ onUndo }: { onUndo: (itemId: string) => void }) {
  const [shown, setShown] = useState<{ id: string; label: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ id: string; label: string }>).detail;
      setShown(d);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setShown(null), 10000);
    };
    window.addEventListener(TRASH_EVENT, on);
    return () => {
      window.removeEventListener(TRASH_EVENT, on);
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  if (!shown) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-5 left-1/2 z-50 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-2xl bg-ink px-4 py-3 text-sm text-white shadow-xl print:hidden"
    >
      <Trash2 className="h-4 w-4 shrink-0 text-sand" aria-hidden="true" />
      <p className="min-w-0">
        <span className="font-bold">“{shown.label.length > 60 ? `${shown.label.slice(0, 57)}…` : shown.label}”</span> moved to the Trash
        <span className="hidden sm:inline"> (kept for {TRASH_DAYS} days)</span>.
      </p>
      <button
        type="button"
        onClick={() => {
          onUndo(shown.id);
          setShown(null);
        }}
        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white/15 px-2.5 py-1 text-xs font-bold hover:bg-white/25"
      >
        <Undo2 className="h-3.5 w-3.5" /> Undo
      </button>
      <Link href="/trash/" onClick={rememberTrashOrigin} className="shrink-0 text-xs font-bold underline underline-offset-2 hover:text-sand">
        Open Trash
      </Link>
      <button type="button" onClick={() => setShown(null)} aria-label="Dismiss" className="shrink-0 rounded p-0.5 text-white/70 hover:text-white">
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
