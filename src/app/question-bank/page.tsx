"use client";

/** Shared question banks (QB-1 to QB-5): publish approved questions, search others' questions, import them as drafts into your own course and re-tag to your own CO. */
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { LoadErrorScreen, LoadingScreen } from "@/components/LoadStatus";
import type { WorkspaceState } from "@/lib/store";
import { canTeach, getCurrentUser, loadWorkspace, persistWorkspace, useWorkspaceHolder } from "@/lib/workspace";
import { importQuestion, publishMessage, publishQuestions, searchBank, withdrawQuestion, type SharedQ } from "@/lib/question-bank";

type Tab = "search" | "publish" | "mine";
const input = "rounded-lg border border-line bg-white px-2 py-1.5 text-sm dark:bg-dark-bg";

export default function QuestionBankPage() {
  const router = useRouter();
  const [state, setState] = useState<WorkspaceState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("search");
  const [msg, setMsg] = useState("");
  useEffect(() => {
    void (async () => {
      const user = await getCurrentUser();
      if (!user) return router.push("/login/");
      if (!canTeach(user)) return router.push("/student/");
      try { setState(await loadWorkspace(user)); } catch (e) { setLoadError(e instanceof Error ? e.message : String(e)); }
    })();
  }, [router]);
  useWorkspaceHolder(state, (next) => { setState(next); persistWorkspace(next); });
  if (loadError) return <LoadErrorScreen message={loadError} />;
  if (!state) return <LoadingScreen />;
  const save = (next: WorkspaceState) => { setState(next); persistWorkspace(next); };
  return (
    <AppShell title="Shared question banks" userName={state.profile.fullName}>
      <div className="mx-auto max-w-4xl space-y-4">
        <div>
          <h1 className="text-2xl font-black">Shared question banks</h1>
          <p className="text-sm text-muted">Share your approved questions with other teachers and take theirs. Imported questions arrive as drafts in your own course, tagged to the outcome you choose, for you to review and approve.</p>
        </div>
        <div role="tablist" className="flex gap-2">
          {([["search", "Find questions"], ["publish", "Share mine"], ["mine", "What I shared"]] as [Tab, string][]).map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} type="button" onClick={() => { setTab(id); setMsg(""); }} className={`rounded-xl px-4 py-2 text-sm font-bold ${tab === id ? "bg-slate text-white" : "border border-line"}`}>{label}</button>
          ))}
        </div>
        {msg && <p role="status" className="rounded-xl bg-sage-tint px-4 py-2 text-sm font-semibold text-deep-sage">{msg}</p>}
        {tab === "search" && <Search state={state} save={save} say={setMsg} />}
        {tab === "publish" && <Publish state={state} say={setMsg} />}
        {tab === "mine" && <Mine say={setMsg} />}
      </div>
    </AppShell>
  );
}

function QCard({ q, children }: { q: SharedQ; children?: React.ReactNode }) {
  return (
    <li className="rounded-xl border border-line bg-white p-4 text-sm dark:bg-dark-card">
      <p className="text-xs text-muted">
        {q.courseCode} · {q.courseName}{q.topic ? ` · ${q.topic}` : ""} · Bloom&apos;s {q.bloom} · {q.scope === "institute" ? "HITK bank" : "Open bank"}
        {q.origin === "previous_paper" && <span className="ml-1 rounded-full bg-peach-tint px-2 py-0.5 font-semibold text-clay">Previous paper: {q.paperRef}</span>}
      </p>
      <p className="mt-1 font-semibold">{q.text}</p>
      <ol className="mt-1 list-[upper-alpha] pl-6">{q.options.map((o, i) => <li key={i} className={i === q.correctIndex ? "font-semibold text-deep-sage" : ""}>{o}</li>)}</ol>
      {q.explanation && <p className="mt-1 text-xs text-muted">{q.explanation}</p>}
      {q.coStatement && <p className="mt-1 text-xs text-muted">Author&apos;s outcome: {q.coStatement}</p>}
      <p className="mt-1 text-xs text-muted">{q.origin === "previous_paper" ? "From a university paper, not anyone's own work" : `By ${q.anonymous ? "anonymous" : q.author || "a teacher"}`} · imported by {q.imports} teacher{q.imports === 1 ? "" : "s"}</p>
      {children}
    </li>
  );
}

function Search({ state, save, say }: { state: WorkspaceState; save: (s: WorkspaceState) => void; say: (m: string) => void }) {
  const [code, setCode] = useState("");
  const [query, setQuery] = useState("");
  const [bloom, setBloom] = useState<number | null>(null);
  const [scope, setScope] = useState<"" | "institute" | "all">("");
  const [items, setItems] = useState<SharedQ[] | null>(null);
  const [member, setMember] = useState(true);
  const [target, setTarget] = useState<{ id: string; courseId: string; coId: string } | null>(null);
  const run = useCallback(async () => { const r = await searchBank({ code, query, bloom, scope, mine: false }); setItems(r?.items ?? []); setMember(r?.member ?? true); }, [code, query, bloom, scope]);
  useEffect(() => { void run(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const outcomes = target ? state.courseOutcomes.filter((o) => o.courseId === target.courseId) : [];
  async function doImport() {
    if (!target) return;
    const r = await importQuestion(state, target.id, target.courseId, target.coId);
    if ("error" in r) { say(r.error); return; }
    save(r.state); setTarget(null); say("Added to your course as a draft. Open the course's question bank to review and approve it."); void run();
  }
  return (
    <div className="space-y-3">
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(); }}>
        <label className="text-xs">Course code<br /><input value={code} onChange={(e) => setCode(e.target.value)} className={`${input} w-28`} placeholder="EC501" /></label>
        <label className="text-xs">Words<br /><input value={query} onChange={(e) => setQuery(e.target.value)} className={`${input} w-48`} placeholder="topic, outcome or question" /></label>
        <label className="text-xs">Bloom&apos;s level<br /><select value={bloom ?? ""} onChange={(e) => setBloom(e.target.value ? Number(e.target.value) : null)} className={input}><option value="">Any</option>{[1, 2, 3, 4, 5, 6].map((b) => <option key={b} value={b}>{b}</option>)}</select></label>
        <label className="text-xs">Bank<br /><select value={scope} onChange={(e) => setScope(e.target.value as "" | "institute" | "all")} className={input}><option value="">All I can see</option><option value="institute">HITK only</option><option value="all">Open</option></select></label>
        <button type="submit" className="rounded-lg bg-slate px-4 py-2 text-sm font-bold text-white">Search</button>
      </form>
      {!member && <p className="text-xs text-muted">The HITK-only bank is not shown to your account.</p>}
      {items === null ? <p className="text-sm text-muted">Searching…</p> : items.length === 0 ? <p className="text-sm text-muted">No shared questions match yet.</p> : (
        <ul className="space-y-3">
          {items.map((q) => (
            <QCard key={q.id} q={q}>
              {target?.id === q.id ? (
                <div className="mt-2 flex flex-wrap items-end gap-2 border-t border-line pt-2">
                  <label className="text-xs">Your course<br /><select value={target.courseId} onChange={(e) => setTarget({ ...target, courseId: e.target.value, coId: "" })} className={input}><option value="">Choose…</option>{state.courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
                  <label className="text-xs">Your outcome<br /><select value={target.coId} onChange={(e) => setTarget({ ...target, coId: e.target.value })} className={input}><option value="">Choose…</option>{outcomes.map((o) => <option key={o.id} value={o.id}>{o.code} · {o.statement.slice(0, 50)}</option>)}</select></label>
                  <button type="button" disabled={!target.coId} onClick={() => void doImport()} className="rounded-lg bg-slate px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">Add as draft</button>
                  <button type="button" onClick={() => setTarget(null)} className="rounded-lg border border-line px-3 py-1.5 text-xs font-bold">Cancel</button>
                </div>
              ) : (
                <button type="button" onClick={() => setTarget({ id: q.id, courseId: "", coId: "" })} className="mt-2 rounded-lg border border-line px-3 py-1 text-xs font-bold hover:bg-mist">Import into my course</button>
              )}
            </QCard>
          ))}
        </ul>
      )}
    </div>
  );
}

function Publish({ state, say }: { state: WorkspaceState; say: (m: string) => void }) {
  const [courseId, setCourseId] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [scope, setScope] = useState<"institute" | "all">("institute");
  const [anon, setAnon] = useState(false);
  const [paper, setPaper] = useState(false);
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  const qs = state.questions.filter((q) => q.courseId === courseId && q.status === "approved");
  async function go() {
    setBusy(true);
    const r = await publishQuestions(picked, scope, anon, paper ? "previous_paper" : "own", ref);
    setBusy(false); say(publishMessage(r)); if (r.ok) setPicked([]);
  }
  return (
    <div className="space-y-3 text-sm">
      <label className="block text-xs">Course<br /><select value={courseId} onChange={(e) => { setCourseId(e.target.value); setPicked([]); }} className={input}><option value="">Choose…</option>{state.courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
      {courseId && (qs.length === 0 ? <p className="text-muted">This course has no approved questions yet. Only approved questions can be shared.</p> : (
        <>
          <div className="flex gap-3 text-xs"><button type="button" className="underline" onClick={() => setPicked(qs.map((q) => q.id).slice(0, 100))}>Select all</button><button type="button" className="underline" onClick={() => setPicked([])}>Clear</button></div>
          <ul className="max-h-96 space-y-1 overflow-auto rounded-xl border border-line p-3">
            {qs.map((q) => <li key={q.id}><label className="flex items-start gap-2"><input type="checkbox" checked={picked.includes(q.id)} onChange={() => setPicked((p) => (p.includes(q.id) ? p.filter((x) => x !== q.id) : [...p, q.id]))} /><span>{q.text}</span></label></li>)}
          </ul>
          <div className="flex flex-wrap items-center gap-4">
            <label className="text-xs">Share with <select value={scope} onChange={(e) => setScope(e.target.value as "institute" | "all")} className={input}><option value="institute">HITK teachers only</option><option value="all">All teachers</option></select></label>
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={anon || paper} disabled={paper} onChange={(e) => setAnon(e.target.checked)} /> Share without my name</label>
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={paper} onChange={(e) => setPaper(e.target.checked)} /> These are from a previous university paper</label>
            {paper && <input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={120} placeholder="e.g. MAKAUT 2024 EC501" aria-label="Paper" className={`${input} w-56`} />}
          </div>
          <p className="text-xs text-muted">Your answer key and explanation are shared with each question. You can withdraw a question later; teachers who already imported a copy keep it.</p>
          <button type="button" disabled={busy || picked.length === 0 || (paper && !ref.trim())} onClick={() => void go()} className="rounded-lg bg-slate px-4 py-2 text-sm font-bold text-white disabled:opacity-50">Share {picked.length || ""} question{picked.length === 1 ? "" : "s"}</button>
        </>
      ))}
    </div>
  );
}

function Mine({ say }: { say: (m: string) => void }) {
  const [items, setItems] = useState<SharedQ[] | null>(null);
  const load = useCallback(async () => { const r = await searchBank({ code: "", query: "", bloom: null, scope: "", mine: true }); setItems(r?.items ?? []); }, []);
  useEffect(() => { void load(); }, [load]);
  if (items === null) return <p className="text-sm text-muted">Loading…</p>;
  if (items.length === 0) return <p className="text-sm text-muted">You have not shared any questions yet.</p>;
  return (
    <ul className="space-y-3">
      {items.map((q) => (
        <QCard key={q.id} q={q}>
          {q.withdrawn ? <p className="mt-2 text-xs font-semibold text-clay">Withdrawn</p> : <button type="button" onClick={async () => { say((await withdrawQuestion(q.id)) ? "Withdrawn. Other teachers can no longer find it." : "That did not work."); void load(); }} className="mt-2 rounded-lg border border-line px-3 py-1 text-xs font-bold hover:bg-mist">Withdraw</button>}
        </QCard>
      ))}
    </ul>
  );
}
