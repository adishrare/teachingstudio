"use client";

/** A small panel on the teacher's dashboard for the teaching attributes that belong to the teacher, not to a semester. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { Award } from "lucide-react";
import { listFdps } from "@/lib/fdp";
import { ATTRIBUTE_GROUPS } from "@/lib/teaching-profile";

export function TeachingProfilePanel() {
  const [counts, setCounts] = useState<Record<string, number>>({});
  useEffect(() => {
    let live = true;
    void (async () => {
      const next: Record<string, number> = {};
      for (const g of ATTRIBUTE_GROUPS) for (const i of g.items) {
        if (!i.fdp) continue;
        try { next[i.id] = (await listFdps(i.fdp)).length; } catch { /* a count that cannot load is simply not shown */ }
      }
      if (live) setCounts(next);
    })();
    return () => { live = false; };
  }, []);
  return (
    <section aria-labelledby="tp-heading" className="rounded-2xl bg-white p-5 dark:bg-dark-card" data-testid="teaching-profile-panel">
      <h2 id="tp-heading" className="flex items-center gap-2 text-base font-black"><Award aria-hidden className="h-4 w-4" /> Teaching profile</h2>
      <p className="mt-1 text-xs text-muted">Your own career record. It is not part of any semester or subject.</p>
      {ATTRIBUTE_GROUPS.map((g) => (
        <div key={g.id} className="mt-3">
          <p className="text-xs font-black text-muted">{g.label}</p>
          <ul className="mt-1 space-y-0.5">
            {g.items.map((i) => (
              <li key={i.id}>
                <Link href={`/teaching-profile/?section=${i.id}`} data-testid={`tp-${i.id}`} className="flex min-h-9 items-center justify-between rounded-lg px-2.5 py-1.5 text-sm font-semibold hover:bg-mist dark:hover:bg-dark-bg">
                  <span>{i.label}</span>
                  {counts[i.id] !== undefined && <span className="rounded-full bg-mist px-2 py-0.5 text-xs font-bold dark:bg-dark-bg">{counts[i.id]}</span>}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
