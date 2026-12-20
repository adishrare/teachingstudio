"use client";

/** Creative Design: ideas students share, the groups they form, and the teachers who supervise them. */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Lightbulb, Plus } from "lucide-react";
import { CreativeShell, primary } from "@/components/creative/CreativeShell";
import { ProjectCard } from "@/components/creative/ProjectCard";
import { loadMyStudents, loadProjects, type MyStudent, type ProjectRow, type Who } from "@/lib/creative-design";

type Tab = "mine" | "open" | "students";

function Board({ who }: { who: Who }) {
  const student = who.role === "student";
  const [tab, setTab] = useState<Tab>("mine");
  const [rows, setRows] = useState<ProjectRow[] | null>(null);
  const [q, setQ] = useState("");
  const [people, setPeople] = useState<MyStudent[] | null>(null);
  const load = useCallback(async (t: Tab) => {
    if (t === "students") { setPeople(null); setPeople((await loadMyStudents()) ?? []); return; }
    setRows(null); setRows((await loadProjects(t)) ?? []);
  }, []);
  useEffect(() => { void load(tab); }, [tab, load]);
  const needle = q.trim().toLowerCase();
  const shown = (rows ?? []).filter((p) => !needle || `${p.title} ${p.summary} ${p.field} ${p.department}`.toLowerCase().includes(needle));
  const tabs: [Tab, string][] = [["mine", student ? "My projects" : "My projects"], ["open", "Open ideas"], ...(student ? [] : [["students", "My students"] as [Tab, string]])];
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-3xl font-black"><Lightbulb aria-hidden className="h-7 w-7" /> Creative Design</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            {student
              ? "Share an idea in engineering, form a group with students from any department, and tag the teachers you want as supervisors."
              : "Start a project and add students from your classes, or supervise the ones where students have tagged you. You can also offer to supervise any open idea."}
          </p>
        </div>
        <Link href="/creative/new/" className={primary} data-testid="creative-new"><Plus aria-hidden className="mr-1.5 h-4 w-4" /> {student ? "Share an idea" : "Create design"}</Link>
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
      {tab === "students" ? (
        people === null ? <p className="text-sm text-muted">Loading…</p> : people.length === 0 ? (
          <p className="rounded-xl border border-line bg-white p-5 text-sm text-muted dark:bg-dark-card" data-testid="creative-empty">No students yet. Students appear here when they are in a project you supervise.</p>
        ) : (
          <div className="space-y-2" data-testid="creative-students">
            <p className="text-sm text-muted">Every student in the projects you supervise. Students from outside your classes are listed here only. They are not added to your class lists.</p>
            <ul className="divide-y divide-line rounded-2xl border border-line bg-white dark:bg-dark-card">
              {people.filter((x) => !needle || x.name.toLowerCase().includes(needle)).map((x) => (
                <li key={x.userId} className="flex flex-wrap items-start justify-between gap-2 p-4 text-sm">
                  <div><b>{x.name}</b> <span className="text-muted">…{x.label}</span>{x.department && <span className="text-muted"> · {x.department}</span>}
                    <span className={`ml-2 rounded-full px-2 py-0.5 text-xs font-bold ${x.inMyClass ? "bg-mist" : "bg-sand/50"}`}>{x.inMyClass ? "In your class" : "Added by a group"}</span></div>
                  <div className="flex flex-wrap gap-2">{x.projects.map((pr) => <Link key={pr.id} href={`/creative/project/?id=${pr.id}`} className="rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold hover:bg-mist">{pr.title}</Link>)}</div>
                </li>
              ))}
            </ul>
          </div>
        )
      ) : rows === null ? <p className="text-sm text-muted">Loading…</p> : shown.length === 0 ? (
        <p className="rounded-xl border border-line bg-white p-5 text-sm text-muted dark:bg-dark-card" data-testid="creative-empty">
          {tab === "mine"
            ? student ? "You have no projects yet. Share an idea, or look at the open ideas and ask to join a group." : "You have no projects yet. Press Create design to start one and add students from your classes."
            : "No open ideas match right now."}
        </p>
      ) : <ul className="space-y-3">{shown.map((p) => <ProjectCard key={p.id} p={p} />)}</ul>}
    </>
  );
}

export default function CreativePage() {
  return <CreativeShell title="Creative Design">{({ who }) => (who ? <Board who={who} /> : null)}</CreativeShell>;
}
