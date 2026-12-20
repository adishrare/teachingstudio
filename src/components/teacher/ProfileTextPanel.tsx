"use client";

/** A list the teacher keeps in the Teaching profile (patents, awards, talks...). It is stored in the profile itself, which the CV reads, so the CV fills in by itself. */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { getCurrentUser, loadWorkspace, persistWorkspace, flushWorkspace } from "@/lib/workspace";
import type { WorkspaceState } from "@/lib/store";
import { listLines, type AttributeItem } from "@/lib/teaching-profile";

export function ProfileTextPanel({ item }: { item: AttributeItem }) {
  const field = item.field!;
  const [state, setState] = useState<WorkspaceState | null>(null);
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState(false);
  const last = useRef("");
  useEffect(() => {
    let live = true;
    setState(null); setSaved(false); setErr("");
    void (async () => {
      try {
        const u = await getCurrentUser();
        if (!u) return;
        const w = await loadWorkspace(u);
        if (!live) return;
        setState(w); setText(w.profile[field]); last.current = w.profile[field];
      } catch (e) { if (live) setErr(e instanceof Error ? e.message : "The profile could not be loaded."); }
    })();
    return () => { live = false; };
  }, [field]);
  async function save() {
    if (!state || text === last.current) return;
    const next = { ...state, profile: { ...state.profile, [field]: text } };
    persistWorkspace(next); setState(next); last.current = text;
    const ok = await flushWorkspace();
    setSaved(ok);
    setErr(ok ? "" : "Not saved yet. Check your connection and press Save again.");
  }
  const n = listLines(text).length;
  return (
    <section aria-labelledby="ptp-h" data-testid="profile-text-panel">
      <h2 id="ptp-h" className="text-lg font-black">{item.label}</h2>
      {item.help && <p className="mt-1 text-sm text-muted">{item.help}</p>}
      {err && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-2 text-sm font-semibold text-red-700">{err}</p>}
      {!state && !err ? <p className="mt-4 text-sm text-muted">Loading…</p> : state && (
        <>
          <label htmlFor="ptp-text" className="mt-4 block text-xs font-bold">One entry on each line</label>
          <textarea id="ptp-text" data-testid="ptp-text" rows={9} value={text} placeholder={item.example} onChange={(e) => { setText(e.target.value); setSaved(false); }} onBlur={() => void save()}
            className="mt-1 w-full rounded-xl border border-mist bg-mist/30 p-3 text-sm dark:border-dark-bg dark:bg-dark-bg" />
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => void save()} data-testid="ptp-save" className="min-h-10 rounded-xl bg-slate px-4 py-2 text-sm font-bold text-white">Save</button>
            <span className="text-xs text-muted">{n} {n === 1 ? "entry" : "entries"}</span>
            {saved && <span data-testid="ptp-saved" className="inline-flex items-center gap-1 text-xs font-bold text-green-700"><CheckCircle2 aria-hidden className="h-4 w-4" /> Saved</span>}
          </div>
          <p className="mt-4 text-xs text-muted">This appears in your CV by itself. <Link href="/profile/" className="font-bold underline">Open Faculty Profile &amp; CV</Link></p>
        </>
      )}
    </section>
  );
}
