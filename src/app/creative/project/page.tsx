"use client";

/** One creative project: overview, members and supervisors, what it needs, and progress updates. */
import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CreativeShell, btn, field, primary } from "@/components/creative/CreativeShell";
import { NeedsEditor } from "@/components/creative/NeedsEditor";
import {
  STATUSES, addNote, addStudents, deleteProject, searchStudents, joinProject, leaveProject, loadProject, respondToRequest, roleText, saveNeeds, setProjectStatus, sponsorText, statusText, superviseProject,
  type Need, type ProjectStatus, type ProjectView, type StudentHit, type Who,
} from "@/lib/creative-design";

type Tab = "overview" | "members" | "needs" | "updates";
const TABS: [Tab, string][] = [["overview", "Overview"], ["members", "Group and supervisors"], ["needs", "Parts and equipment"], ["updates", "Progress updates"]];
const when = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

function Detail({ who }: { who: Who }) {
  const router = useRouter();
  const params = useSearchParams();
  const id = params.get("id") ?? "";
  const first = params.get("tab");
  const [tab, setTab] = useState<Tab>(TABS.some(([t]) => t === first) ? (first as Tab) : "overview");
  const [v, setV] = useState<ProjectView | null | undefined>(undefined);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState("");
  const [needs, setNeeds] = useState<Need[]>([]);
  const [dirty, setDirty] = useState(false);
  const [note, setNote] = useState("");
  const [dept, setDept] = useState(who.department);
  const [ask, setAsk] = useState("");
  const [find, setFind] = useState("");
  const [hits, setHits] = useState<StudentHit[] | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const load = useCallback(async () => {
    const r = await loadProject(id);
    setV(r);
    if (r) { setNeeds(r.needs); setDirty(false); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  const run = async (key: string, fn: () => Promise<unknown>, ok = "") => {
    setBusy(key); setMsg("");
    try { await fn(); await load(); if (ok) setMsg(ok); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
    setBusy("");
  };
  const search = async (q: string) => { setFind(q); setHits(await searchStudents(id, q)); };
  if (v === undefined) return <p className="text-sm text-muted">Loading…</p>;
  if (v === null) return <p className="rounded-xl border border-line bg-white p-4 text-sm dark:bg-dark-card" data-testid="creative-missing">This project is not available to you. It may be private, or it may have been deleted. <Link href="/creative/" className="font-bold underline">Back to Creative Design</Link></p>;
  const { project: p, me } = v;
  const student = who.role === "student";
  const owner = p.owner;
  const requests = v.members.filter((m) => m.status === "requested");
  const joined = v.members.filter((m) => m.status === "joined");
  const arranged = needs.filter((n) => n.status === "arranged").length;

  return (
    <>
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-3xl font-black" data-testid="cd-heading">{p.title}</h1>
          <span className="rounded-full bg-sand/50 px-3 py-0.5 text-xs font-bold">{statusText(p.status)}</span>
          {me.role && <span className="rounded-full border border-line px-3 py-0.5 text-xs font-bold">{roleText(me.role)}</span>}
        </div>
        {p.summary && <p className="mt-1 max-w-3xl text-sm text-muted">{p.summary}</p>}
      </div>
      {msg && <p role="status" className="rounded-xl bg-mist px-4 py-2 text-sm dark:bg-dark-bg">{msg}</p>}
      <div role="tablist" aria-label="Project sections" className="flex flex-wrap gap-2">
        {TABS.map(([t, label]) => (
          <button key={t} role="tab" aria-selected={tab === t} type="button" onClick={() => setTab(t)} data-testid={`cd-tab-${t}`}
            className={`min-h-9 rounded-xl px-4 py-1.5 text-sm font-bold ${tab === t ? "bg-slate text-white" : "border border-line"}`}>
            {label}{t === "members" && requests.length > 0 && me.manager ? ` (${requests.length} new)` : ""}
          </button>
        ))}
      </div>

      {tab === "overview" && (
        <section className="space-y-4 rounded-2xl border border-line bg-white p-5 dark:bg-dark-card" data-testid="cd-overview">
          <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2">
            <div><dt className="text-xs font-black text-muted">Field of engineering</dt><dd>{p.field || "Not stated"}</dd></div>
            <div><dt className="text-xs font-black text-muted">Department of the lead</dt><dd>{p.department || "Not stated"}</dd></div>
            <div><dt className="text-xs font-black text-muted">Sponsorship</dt><dd data-testid="cd-sponsor">{sponsorText(p.sponsorType, p.sponsorName)}</dd></div>
            <div><dt className="text-xs font-black text-muted">Time needed</dt><dd>{p.months ? `${p.months} ${p.months === 1 ? "month" : "months"}` : "Not stated"}</dd></div>
            <div><dt className="text-xs font-black text-muted">Shared by</dt><dd>{p.createdBy}, {when(p.createdAt)}</dd></div>
            <div><dt className="text-xs font-black text-muted">Who can see it</dt><dd>{p.visibility === "institute" ? "Open to the institute" : "Only the group and supervisors"}</dd></div>
            <div><dt className="text-xs font-black text-muted">Supervisors</dt><dd>{v.supervisors.length ? v.supervisors.map((s) => s.name).join(", ") : "None yet"}</dd></div>
            <div><dt className="text-xs font-black text-muted">Group size</dt><dd>{joined.length} {joined.length === 1 ? "student" : "students"}</dd></div>
          </dl>
          {p.description && <div><h2 className="text-xs font-black text-muted">Details</h2><p className="mt-1 whitespace-pre-wrap text-sm">{p.description}</p></div>}
          {me.manager && (
            <label className="block max-w-xs text-sm font-bold">Project status
              <select value={p.status} disabled={!!busy} onChange={(e) => void run("status", () => setProjectStatus(id, e.target.value as ProjectStatus), "Status updated.")} className={`${field} mt-1 font-normal`} data-testid="cd-status">
                {STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}: {s.hint}</option>)}
              </select>
            </label>
          )}
          <div className="flex flex-wrap gap-2 border-t border-line pt-4">
            {owner && <Link href={`/creative/new/?id=${id}`} className={btn}>Edit project</Link>}
            {owner && <button type="button" className={btn} disabled={!!busy} data-testid="cd-delete"
              onClick={() => { if (window.confirm("Delete this project for everyone? This cannot be undone.")) void run("delete", async () => { await deleteProject(id); router.push("/creative/"); }); }}>Delete project</button>}
            {!owner && (me.role === "member" || me.role === "supervisor" || me.role === "requested") && (
              <button type="button" className={btn} disabled={!!busy} data-testid="cd-leave"
                onClick={() => void run("leave", async () => { await leaveProject(id); router.push("/creative/"); })}>{me.role === "supervisor" ? "Step down as supervisor" : me.role === "requested" ? "Withdraw my request" : "Leave this group"}</button>
            )}
            {!me.role && !student && (
              <button type="button" className={primary} disabled={!!busy} data-testid="cd-supervise" onClick={() => void run("sup", () => superviseProject(id, true), "You are now a supervisor of this project.")}>Offer to supervise</button>
            )}
          </div>
          {!me.role && student && (p.status === "open" || p.status === "active") && p.visibility === "institute" && (
            <div className="space-y-2 rounded-xl border border-line p-4" data-testid="cd-join">
              <h2 className="text-sm font-black">Ask to join this group</h2>
              <p className="text-xs text-muted">The group lead or a supervisor will see your name, your department and your message. Students from any department can ask.</p>
              <label className="block text-sm font-bold">Your department<input value={dept} maxLength={60} onChange={(e) => setDept(e.target.value)} className={`${field} mt-1 font-normal`} /></label>
              <label className="block text-sm font-bold">What can you add? (optional)<textarea value={ask} maxLength={300} rows={2} onChange={(e) => setAsk(e.target.value)} className={`${field} mt-1 font-normal`} /></label>
              <button type="button" className={primary} disabled={!!busy} data-testid="cd-join-send" onClick={() => void run("join", () => joinProject(id, dept, ask), "Your request is sent. You will see this project under My projects.")}>Send request</button>
            </div>
          )}
          {me.role === "requested" && <p className="text-sm text-muted" data-testid="cd-requested">Your request is waiting for the group lead or a supervisor.</p>}
        </section>
      )}

      {tab === "members" && (
        <section className="space-y-5" data-testid="cd-members">
          <div className="rounded-2xl border border-line bg-white p-5 dark:bg-dark-card">
            <h2 className="text-lg font-black">Supervisors</h2>
            {v.supervisors.length === 0 ? <p className="mt-1 text-sm text-muted">No supervisor yet. A teacher tagged by the group becomes a supervisor at once; other teachers can offer.</p> : (
              <ul className="mt-2 divide-y divide-line">{v.supervisors.map((s) => <li key={s.userId} className="flex flex-wrap justify-between gap-2 py-2 text-sm"><b>{s.name}</b><span className="text-muted">{s.department || "Department not set"}</span></li>)}</ul>
            )}
          </div>
          <div className="rounded-2xl border border-line bg-white p-5 dark:bg-dark-card">
            <h2 className="text-lg font-black">Group members ({joined.length})</h2>
            <ul className="mt-2 divide-y divide-line" data-testid="cd-member-list">
              {joined.map((m) => (
                <li key={m.userId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span><b>{m.name}</b>{m.role === "lead" && <span className="ml-2 rounded-full bg-sand/50 px-2 py-0.5 text-xs font-bold">Group lead</span>}</span>
                  <span className="flex items-center gap-3 text-muted">{m.department || "Department not stated"}
                    {me.manager && m.role === "member" && (
                      <button type="button" className={btn} disabled={!!busy} aria-label={`Remove ${m.name} from the group`}
                        onClick={() => { if (window.confirm(`Remove ${m.name} from this group?`)) void run("rm", () => respondToRequest(id, m.userId, false), `${m.name} was removed.`); }}>Remove</button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          {me.participant && (
            <div className="space-y-3 rounded-2xl border border-line bg-white p-5 dark:bg-dark-card" data-testid="cd-add">
              <h2 className="text-lg font-black">Add students</h2>
              <p className="text-sm text-muted">
                {me.type === "teacher"
                  ? "Choose from the students of your own classes. They join the group at once and are not added to your class lists: they appear only here and under My students in Creative design."
                  : "Search any student by name. They join the group at once, can leave whenever they like, and their supervisors see them under Creative design."}
              </p>
              <div className="flex flex-wrap gap-2">
                <input value={find} onChange={(e) => void search(e.target.value)} placeholder={me.type === "teacher" ? "Search your students, or show all" : "Type at least 2 letters of a name"} aria-label="Find a student" className={`${field} max-w-sm`} data-testid="cd-add-search" />
                {me.type === "teacher" && <button type="button" className={btn} onClick={() => void search("")} data-testid="cd-add-all">Show my students</button>}
              </div>
              {hits !== null && (hits.length === 0 ? <p className="text-sm text-muted">No student to add for that search.</p> : (
                <ul className="max-h-64 divide-y divide-line overflow-auto rounded-xl border border-line" data-testid="cd-add-results">
                  {hits.map((h) => (
                    <li key={h.userId}><label className="flex items-center gap-3 px-3 py-2 text-sm">
                      <input type="checkbox" checked={chosen.includes(h.userId)} onChange={() => setChosen((c) => (c.includes(h.userId) ? c.filter((x) => x !== h.userId) : [...c, h.userId]))} />
                      <span className="font-semibold">{h.name}</span><span className="text-muted">…{h.label}</span>{h.classes && <span className="text-xs text-muted">{h.classes}</span>}
                    </label></li>
                  ))}
                </ul>
              ))}
              <button type="button" className={primary} disabled={!!busy || chosen.length === 0} data-testid="cd-add-go"
                onClick={() => void run("add", async () => { await addStudents(id, chosen); setChosen([]); setHits(null); setFind(""); }, "The students are added to the group.")}>
                Add {chosen.length || ""} {chosen.length === 1 ? "student" : "students"}
              </button>
            </div>
          )}
          {me.manager && requests.length > 0 && (
            <div className="rounded-2xl border border-sand bg-white p-5 dark:bg-dark-card" data-testid="cd-requests">
              <h2 className="text-lg font-black">Requests to join ({requests.length})</h2>
              <ul className="mt-2 divide-y divide-line">
                {requests.map((m) => (
                  <li key={m.userId} className="space-y-1 py-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2"><span><b>{m.name}</b> <span className="text-muted">{m.department || "Department not stated"}</span></span>
                      <span className="flex gap-2">
                        <button type="button" className={primary} disabled={!!busy} data-testid="cd-accept" onClick={() => void run("acc", () => respondToRequest(id, m.userId, true), `${m.name} is now in the group.`)}>Accept</button>
                        <button type="button" className={btn} disabled={!!busy} onClick={() => void run("dec", () => respondToRequest(id, m.userId, false), "Request declined.")}>Decline</button>
                      </span></div>
                    {m.message && <p className="text-muted">{m.message}</p>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {tab === "needs" && (
        <section className="space-y-3 rounded-2xl border border-line bg-white p-5 dark:bg-dark-card" data-testid="cd-needs">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-black">Parts, equipment and instruments</h2>
            {needs.length > 0 && <span className="text-sm text-muted">{arranged} of {needs.length} arranged</span>}
          </div>
          <NeedsEditor needs={needs} readOnly={!me.participant} onChange={(n) => { setNeeds(n); setDirty(true); }} />
          {me.participant && (
            <button type="button" className={primary} disabled={!!busy || !dirty} data-testid="cd-needs-save"
              onClick={() => void run("needs", () => saveNeeds(id, needs.filter((n) => n.item.trim())), "The list is saved.")}>Save the list</button>
          )}
        </section>
      )}

      {tab === "updates" && (
        <section className="space-y-3 rounded-2xl border border-line bg-white p-5 dark:bg-dark-card" data-testid="cd-updates">
          <h2 className="text-lg font-black">Progress updates</h2>
          {!me.participant ? <p className="text-sm text-muted">Only the group and its supervisors see the updates.</p> : (
            <>
              <label className="block text-sm font-bold">Add an update<textarea value={note} maxLength={1000} rows={3} onChange={(e) => setNote(e.target.value)} className={`${field} mt-1 font-normal`} placeholder="What was done, what is blocked, what is next" data-testid="cd-note" /></label>
              <button type="button" className={primary} disabled={!!busy || !note.trim()} data-testid="cd-note-add"
                onClick={() => void run("note", async () => { await addNote(id, note); setNote(""); })}>Post update</button>
              {v.notes.length === 0 ? <p className="text-sm text-muted">No updates yet.</p> : (
                <ul className="divide-y divide-line">{v.notes.map((n) => (
                  <li key={n.id} className="py-3 text-sm"><p className="text-xs text-muted"><b>{n.mine ? "You" : n.by}</b> · {when(n.at)}</p><p className="mt-0.5 whitespace-pre-wrap">{n.body}</p></li>
                ))}</ul>
              )}
            </>
          )}
        </section>
      )}
    </>
  );
}

export default function CreativeProjectPage() {
  return <CreativeShell title="Creative Design" back="/creative/">{({ who }) => (who ? <Suspense fallback={null}><Detail who={who} /></Suspense> : null)}</CreativeShell>;
}
