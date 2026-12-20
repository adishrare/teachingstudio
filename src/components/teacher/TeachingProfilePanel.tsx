"use client";

/** A small panel on the teacher's dashboard for the teaching attributes that belong to the teacher, not to a semester. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { Award, ChevronDown } from "lucide-react";
import { listFdps } from "@/lib/fdp";
import { ATTRIBUTE_GROUPS, fieldCount } from "@/lib/teaching-profile";
import { getCurrentUser, loadWorkspace } from "@/lib/workspace";

export function TeachingProfilePanel() {
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [open, setOpen] = useState<string | null>(null); // one category open at a time; all closed at first
  useEffect(() => {
    let live = true;
    void (async () => {
      const next: Record<string, number> = {};
      for (const g of ATTRIBUTE_GROUPS) for (const i of g.items) {
        if (!i.fdp) continue;
        try { next[i.id] = (await listFdps(i.fdp)).length; } catch { /* a count that cannot load is simply not shown */ }
      }
      try {
        const u = await getCurrentUser();
        if (u) { const w = await loadWorkspace(u); for (const g of ATTRIBUTE_GROUPS) for (const i of g.items) if (i.field) next[i.id] = fieldCount(w.profile, i.field); }
      } catch { /* the counts are only a convenience */ }
      if (live) setCounts(next);
    })();
    return () => { live = false; };
  }, []);
  return (
    <section aria-labelledby="tp-heading" className="rounded-2xl bg-white p-5 dark:bg-dark-card" data-testid="teaching-profile-panel">
      <h2 id="tp-heading" className="flex items-center gap-2 text-base font-black"><Award aria-hidden className="h-4 w-4" /> Teaching profile</h2>
      <p className="mt-1 text-xs text-muted">Your own career record. It is not part of any semester or subject.</p>
      <div className="mt-3 space-y-1.5">
        {ATTRIBUTE_GROUPS.map((g) => {
          const isOpen = open === g.id;
          const total = g.items.reduce((n, i) => n + (counts[i.id] ?? 0), 0);
          return (
            <div key={g.id} className="rounded-xl border border-line">
              <button type="button" aria-expanded={isOpen} aria-controls={`tp-group-${g.id}`} onClick={() => setOpen(isOpen ? null : g.id)} data-testid={`tp-group-${g.id}`}
                className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm font-bold hover:bg-mist dark:hover:bg-dark-bg">
                <span>{g.label}</span>
                <span className="flex items-center gap-2">
                  {total > 0 && <span className="rounded-full bg-mist px-2 py-0.5 text-xs font-bold dark:bg-dark-bg">{total}</span>}
                  <ChevronDown aria-hidden className={`h-4 w-4 transition-transform ${isOpen ? "rotate-180" : ""}`} />
                </span>
              </button>
              {isOpen && (
                <ul id={`tp-group-${g.id}`} className="space-y-0.5 border-t border-line p-1.5">
                  {g.items.map((i) => (
                    <li key={i.id}>
                      <Link href={`/teaching-profile/?section=${i.id}`} data-testid={`tp-${i.id}`} className="flex min-h-9 items-center justify-between rounded-lg px-2.5 py-1.5 text-sm font-semibold hover:bg-mist dark:hover:bg-dark-bg">
                        <span>{i.label}</span>
                        {counts[i.id] !== undefined && <span className="rounded-full bg-mist px-2 py-0.5 text-xs font-bold dark:bg-dark-bg">{counts[i.id]}</span>}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
