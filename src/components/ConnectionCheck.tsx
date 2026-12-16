"use client";

/** ST-10: shows whether the phone's connection is good enough for a timed live assessment. */
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, WifiOff } from "lucide-react";
import { measureConnection, type ConnectionVerdict } from "@/lib/connection";

export function ConnectionCheck({ compact }: { compact?: boolean }) {
  const [v, setV] = useState<ConnectionVerdict | null>(null);
  const run = useCallback(async () => { setV(null); setV(await measureConnection()); }, []);
  useEffect(() => { void run(); }, [run]);
  if (!v) return <p className="flex items-center gap-2 text-xs text-muted" role="status"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Checking your connection…</p>;
  if (v.level === "good" && compact) return null;
  const Icon = v.level === "good" ? CheckCircle2 : v.level === "offline" ? WifiOff : AlertTriangle;
  const tone = v.level === "good" ? "bg-sage-tint text-deep-sage" : "bg-peach-tint text-rose";
  return (
    <div role="status" className={`flex flex-wrap items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold ${tone}`}>
      <Icon className="h-4 w-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{v.message}{v.medianMs ? ` (${v.medianMs} ms)` : ""}</span>
      <button type="button" onClick={() => void run()} className="rounded-lg border border-current px-2 py-0.5 font-bold">Check again</button>
    </div>
  );
}
