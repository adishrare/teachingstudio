"use client";

/** Top right of every signed-in page: the person's AI credits left. Opens the page that shows how they were used. Hidden when credits do not apply. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { Coins } from "lucide-react";
import { loadMyCredits, type MyCredits } from "@/lib/my-credits";

export function CreditsChip({ compact = false }: { compact?: boolean }) {
  const [c, setC] = useState<MyCredits | null>(null);
  useEffect(() => {
    let live = true;
    void loadMyCredits().then((r) => live && setC(r));
    const again = () => void loadMyCredits().then((r) => live && setC(r));
    window.addEventListener("ts-credits-changed", again);
    return () => { live = false; window.removeEventListener("ts-credits-changed", again); };
  }, []);
  if (!c?.known || !c.balance) return null;
  return (
    <Link href="/credits/" data-testid="credits-chip" title={`AI credits left: ${c.balance.total}. Open to see how they were used.`} aria-label={`AI credits left: ${c.balance.total}. See how they were used.`}
      className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-xs font-black text-ink hover:bg-mist dark:text-dark-text dark:hover:bg-dark-bg">
      <Coins aria-hidden className="h-4 w-4" /> {c.balance.total.toLocaleString("en-IN")}{compact ? "" : <span className="font-semibold text-muted"> credits</span>}
    </Link>
  );
}
