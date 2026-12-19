"use client";

/** Creative Design: ideas students share, the groups they form, and the teachers who supervise them. */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Lightbulb, Plus } from "lucide-react";
import { CreativeShell, primary } from "@/components/creative/CreativeShell";
import { ProjectCard } from "@/components/creative/ProjectCard";
import { loadProjects, type ProjectRow, type Who } from "@/lib/creative-design";

type Tab = "mine" | "open";

function Board({ who }: { who: Who }) {
  const student = who.role === "student";
  const [tab, setTab] = useState<Tab>("mine");
  const [rows, setRows] = useState<ProjectRow[] | null>(null);
  const [q, setQ] = useState("");
  const load = useCallback(async (t: Tab) => { setRows(null); setRows((await loadProjects(t)) ?? []); }, []);
  useEffect(() => { void load(tab); }, [tab, load]);
  const needle = q.trim().toLowerCase();
  const shown = (rows ?? []).filter((p) => !needle || `${p.title} ${p.summary} ${p.field} ${p.department}`.toLowerCase().includes(needle));
  const tabs: [Tab, string][] = [["mine", student ? "My projects" : "Tagged to me"], ["open", "Open ideas"]];
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-3xl font-black"><Lightbulb aria-hidden className="h-7 w-7" /> Creative Design</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            {student
              ? "Share an idea in engineering, form a group with students from any department, and tag the teachers you want as supervisors."
              : "Projects where students have tagged you are listed here, and you are their supervisor. You can also offer to supervise any open idea."}
          </p>
        </div>
        {student && <Link href="/creative/new/" className={primary} data-testid="creative-new"><Plus aria-hidden className="mr-1.5 h-4 w-4" /> Share an idea</Link>}
      </div>
      {who.pendingRequests > 0 && (
        <p role="status" className="rounded-xl bg-sand/50 px-4 py-2 text-sm font-semibold" data-testid="creative-pending">
          {who.pendingRequests} {who.pendingRequests === 1 ? "student has" : "students have"} asked to join a group you manage. Open the project to answer.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label="Show" className="flex flex-wrap gap-2">
          {tabs.map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} type="button" onClick={() => setTab(id)} data-testid={`creative-tab-${id}`}
              className={`min-h-9 rounded-xl px-4 py-1.5 text-sm font-bold ${tab === id ? "bg-slate text-white" : "border border-line"}`}>{label}</button>
          ))}
        </div>
        <label className="min-w-48 flex-1 sm:max-w-xs"><span className="sr-only">Search projects</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search projects" className="min-h-10 w-full rounded-xl border border-line bg-white px-3 py-2 text-sm dark:bg-dark-card" />
        </label>
      </div>
      {rows === null ? <p className="text-sm text-muted">Loading…</p> : shown.length === 0 ? (
        <p className="rounded-xl border border-line bg-white p-5 text-sm text-muted dark:bg-dark-card" data-testid="creative-empty">
          {tab === "mine"
            ? student ? "You have no projects yet. Share an idea, or look at the open ideas and ask to join a group." : "No student has tagged you yet. Open ideas may need a supervisor."
            : "No open ideas match right now."}
        </p>
      ) : <ul className="space-y-3">{shown.map((p) => <ProjectCard key={p.id} p={p} />)}</ul>}
    </>
  );
}

export default function CreativePage() {
  return <CreativeShell title="Creative Design">{({ who }) => (who ? <Board who={who} /> : null)}</CreativeShell>;
}
