"use client";

/** Online tests, the teacher's side (stage 1): build a test from typed, uploaded, AI-written or banked questions, set when it opens and how it is timed, and publish it. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, ClipboardCheck, FileUp, Library, Plus, Sparkles } from "lucide-react";
import { BLOOM_LEVELS, type BloomLevel } from "@/lib/assessment-framework";
import type { Course, WorkspaceState } from "@/lib/store";
import {
  blankQuestion, coMix, deleteTest, errorText, fromLocalInput, listTests, loadTest, MESSAGES, publishProblem, saveTest, setTestState, STATE_LABEL, toLocalInput, totalMinutes, whenText,
  type OtQuestion, type OtTest, type TestInput,
} from "@/lib/online-test";
import { OnlineQuestionCard } from "./online/OnlineQuestionCard";
import { OnlineTestResults } from "./online/OnlineTestResults";
import { AiQuestions, BankQuestions, UploadQuestions } from "./online/OnlineQuestionAdders";

const input = "w-full rounded-xl border border-line bg-white px-3 py-2 text-sm dark:bg-dark-bg";
const btn = "min-h-10 rounded-xl bg-slate px-4 py-2 text-sm font-bold text-white disabled:opacity-50";
const quiet = "min-h-10 rounded-xl border border-line px-4 py-2 text-sm font-bold hover:bg-mist dark:hover:bg-dark-bg";
type Adder = "type" | "upload" | "ai" | "bank" | null;

const blankTest = (): TestInput => ({ title: "", instructions: "", timing: "total", durationMin: 30, perQuestionSec: 60, startAt: null, endAt: null, shuffle: false });

export function OnlineTestPanel({ course, state, onUpdateState }: { course: Course; state: WorkspaceState; onUpdateState: (s: WorkspaceState) => void }) {
  const cos = useMemo(() => state.courseOutcomes.filter((c) => c.courseId === course.id), [state.courseOutcomes, course.id]);
  const [tests, setTests] = useState<OtTest[] | null>(null);
  const [fail, setFail] = useState("");
  const [editing, setEditing] = useState<{ id: string | null; state: OtTest["state"] } | null>(null);
  const [t, setT] = useState<TestInput>(blankTest());
  const [qs, setQs] = useState<OtQuestion[]>([]);
  const [adder, setAdder] = useState<Adder>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<{ id: string; title: string } | null>(null);
  const [startNow, setStartNow] = useState(false);

  const refresh = useCallback(async () => {
    const r = await listTests(course.id);
    if (r.ok) { setTests(r.tests); setFail(""); } else { setTests([]); setFail(MESSAGES[r.error] ?? MESSAGES.failed!); }
  }, [course.id]);
  useEffect(() => { setEditing(null); setTests(null); void refresh(); }, [refresh]);

  const locked = editing?.state !== undefined && editing.state !== "draft";
  const perQuestion = t.timing === "per_question";
  const mins = totalMinutes(t, qs);
  const marks = qs.reduce((s, q) => s + q.marks, 0);
  const add = (more: OtQuestion[]) => { setQs((p) => [...p, ...more]); setAdder(null); };
  const set = (p: Partial<TestInput>) => setT((x) => ({ ...x, ...p }));

  function startNew() { setEditing({ id: null, state: "draft" }); setT(blankTest()); setQs([]); setAdder(null); setNote(null); setStartNow(false); }
  async function open(id: string) {
    setBusy(true); setNote(null);
    const r = await loadTest(id);
    setBusy(false);
    if (!r.ok) return setNote({ ok: false, text: MESSAGES[r.error] ?? MESSAGES.failed! });
    const x = r.test;
    setT({ title: x.title, instructions: x.instructions, timing: x.timing, durationMin: x.durationMin, perQuestionSec: x.perQuestionSec, startAt: x.startAt, endAt: x.endAt, shuffle: x.shuffle });
    setQs(r.questions); setEditing({ id: x.id, state: x.state }); setAdder(null); setStartNow(false);
  }
  /** Saves the draft. Returns the id, or null after showing what is wrong. */
  async function save(input: TestInput = t): Promise<string | null> {
    const r = await saveTest(course.id, editing?.id ?? null, input, qs);
    if (!r.ok) { setNote({ ok: false, text: errorText(r.error, "q" in r ? r.q : undefined) }); return null; }
    const id = (r as { id: string }).id;
    setEditing({ id, state: "draft" });
    return id;
  }
  async function saveDraft() {
    setBusy(true); setNote(null);
    const id = await save();
    if (id) { setNote({ ok: true, text: "Draft saved." }); void refresh(); }
    setBusy(false);
  }
  async function publish() {
    setNote(null);
    // "Start now" opens the test at the moment of publishing.
    const input = startNow ? { ...t, startAt: new Date().toISOString() } : t;
    const why = publishProblem(input, qs, cos);
    if (why) return setNote({ ok: false, text: why });
    if (!window.confirm(`Publish "${t.title}"? ${qs.length} questions, ${marks} marks, ${mins} minutes. Students can see it once it opens, and you will not be able to edit it unless you take it back to draft.`)) return;
    setBusy(true);
    const id = await save(input);
    if (id) {
      const r = await setTestState(id, "published");
      if (!r.ok) setNote({ ok: false, text: errorText(r.error) });
      else { setNote({ ok: true, text: "Published." }); setEditing({ id, state: "published" }); set({ startAt: input.startAt }); void refresh(); }
    }
    setBusy(false);
  }
  async function change(state: OtTest["state"]) {
    if (!editing?.id) return;
    setBusy(true); setNote(null);
    const r = await setTestState(editing.id, state);
    if (!r.ok) setNote({ ok: false, text: errorText(r.error) }); else { setEditing({ id: editing.id, state }); setNote({ ok: true, text: state === "draft" ? "Taken back to draft. You can edit it now." : "The test is closed." }); void refresh(); }
    setBusy(false);
  }
  async function remove(id: string, title: string) {
    if (!window.confirm(`Delete "${title}" with all its questions? This cannot be undone.`)) return;
    const r = await deleteTest(id);
    if (!r.ok) setNote({ ok: false, text: errorText(r.error) }); else { setEditing(null); void refresh(); }
  }

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 id="ot-h" className="flex items-center gap-2 text-xl font-black"><ClipboardCheck aria-hidden className="h-5 w-5" /> Online tests</h2>
        <p className="text-sm text-muted">Tests that students take on their own device, one question at a time. Every question must carry a CO and a Bloom&apos;s level.</p></div>
      {!editing && <button type="button" className={btn} onClick={startNew} data-testid="ot-new"><Plus aria-hidden className="mr-1 inline h-4 w-4" /> New online test</button>}
    </div>
  );
  const banner = note && <p role={note.ok ? "status" : "alert"} data-testid="ot-note" className={`rounded-xl p-3 text-sm font-bold ${note.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-800"}`}>{note.text}</p>;

  if (results) return <section className="grid gap-4"><OnlineTestResults courseId={course.id} testId={results.id} title={results.title} onBack={() => setResults(null)} /></section>;
  if (!editing) {
    return (
      <section className="grid gap-4" aria-labelledby="ot-h">
        {header}
        {fail && <p role="alert" data-testid="ot-fail" className="rounded-xl bg-amber-50 p-3 text-sm font-bold text-amber-900">{fail}</p>}
        {banner}
        {tests === null ? <p className="text-sm">Loading…</p> : tests.length === 0 && !fail ? <p data-testid="ot-empty" className="rounded-2xl bg-white p-5 text-sm dark:bg-dark-card">No online test yet. Press “New online test” to make one.</p> : (
          <ul className="grid gap-2">
            {tests.map((x) => (
              <li key={x.id}><button type="button" onClick={() => void open(x.id)} data-testid="ot-row" className="w-full rounded-2xl border border-line bg-white p-4 text-left hover:bg-mist dark:bg-dark-card dark:hover:bg-dark-bg">
                <span className="flex flex-wrap items-center justify-between gap-2"><span className="font-black">{x.title}</span><span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${x.state === "published" ? "bg-green-100 text-green-900" : x.state === "closed" ? "bg-stone-200" : "bg-amber-100 text-amber-900"}`}>{STATE_LABEL[x.state]}</span></span>
                <span className="mt-1 block text-xs text-muted">{x.questionCount} questions, {x.totalMarks} marks. Opens {whenText(x.startAt)}, closes {whenText(x.endAt)}.</span>
              </button>
              {x.state !== "draft" && <button type="button" data-testid="ot-results-btn" onClick={() => setResults({ id: x.id, title: x.title })} className="mt-1 text-xs font-bold underline">Results and warnings</button>}</li>
            ))}
          </ul>
        )}
      </section>
    );
  }

  return (
    <section className="grid gap-5" aria-labelledby="ot-h">
      {header}
      <button type="button" className="justify-self-start text-sm font-bold underline" onClick={() => { setEditing(null); void refresh(); }}>Back to all online tests</button>
      {banner}
      {locked && <p className="rounded-xl bg-sky-50 p-3 text-sm font-bold text-sky-900" data-testid="ot-locked">{editing.state === "published" ? "This test is published, so it cannot be edited. Take it back to draft to change it." : "This test is closed."}</p>}

      <fieldset disabled={locked} className="grid gap-4 rounded-2xl bg-white p-5 dark:bg-dark-card">
        <legend className="px-1 text-base font-black">Details</legend>
        <label className="grid gap-1 text-xs font-bold">Title<input data-testid="ot-title" className={input} value={t.title} onChange={(e) => set({ title: e.target.value })} /></label>
        <label className="grid gap-1 text-xs font-bold">Instructions for students (optional)<textarea rows={2} className={input} value={t.instructions} onChange={(e) => set({ instructions: e.target.value })} /></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-2 rounded-xl border border-line p-3">
            <p className="text-xs font-black">When the test is open</p>
            <label className="flex items-center gap-2 text-sm"><input type="radio" name="when" checked={startNow} onChange={() => setStartNow(true)} /> Start as soon as I publish</label>
            <label className="flex items-center gap-2 text-sm"><input type="radio" name="when" checked={!startNow} onChange={() => setStartNow(false)} /> Start at a set time</label>
            {!startNow && <label className="grid gap-1 text-xs font-bold">Opens<input data-testid="ot-start" type="datetime-local" className={input} value={toLocalInput(t.startAt)} onChange={(e) => set({ startAt: fromLocalInput(e.target.value) })} /></label>}
            <label className="grid gap-1 text-xs font-bold">Closes (no one can begin after this)<input data-testid="ot-end" type="datetime-local" className={input} value={toLocalInput(t.endAt)} onChange={(e) => set({ endAt: fromLocalInput(e.target.value) })} /></label>
          </div>
          <div className="grid gap-2 rounded-xl border border-line p-3">
            <p className="text-xs font-black">How it is timed</p>
            <label className="flex items-center gap-2 text-sm"><input type="radio" name="timing" checked={t.timing === "total"} onChange={() => set({ timing: "total" })} /> One time for the whole test</label>
            <label className="flex items-center gap-2 text-sm"><input type="radio" name="timing" checked={perQuestion} onChange={() => set({ timing: "per_question" })} /> A time for each question</label>
            {!perQuestion ? (
              <label className="grid gap-1 text-xs font-bold">Minutes for the whole test<input data-testid="ot-duration" type="number" min={1} max={600} className={input} value={t.durationMin ?? ""} onChange={(e) => set({ durationMin: e.target.value ? Number(e.target.value) : null })} /></label>
            ) : (
              <label className="grid gap-1 text-xs font-bold">Seconds for each question (you can change it on any question)<input data-testid="ot-perq" type="number" min={5} max={3600} className={input} value={t.perQuestionSec ?? ""} onChange={(e) => set({ perQuestionSec: e.target.value ? Number(e.target.value) : null })} /></label>
            )}
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={t.shuffle} onChange={(e) => set({ shuffle: e.target.checked })} /> Show questions in a different order to each student</label>
          </div>
        </div>
      </fieldset>

      <div className="grid gap-3 rounded-2xl bg-white p-5 dark:bg-dark-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-black">Questions</h3>
          <p data-testid="ot-summary" className="text-sm font-bold">{qs.length} question{qs.length === 1 ? "" : "s"}, {marks} marks, {mins} minutes</p>
        </div>
        {qs.length > 0 && (
          <p className="flex flex-wrap gap-1.5 text-[11px] font-bold">
            {coMix(qs, cos).map((c) => <span key={c.code} className="rounded-full bg-sky-100 px-2 py-0.5 text-sky-900">{c.code}: {c.count} ({c.marks} marks)</span>)}
            {([1, 2, 3, 4, 5, 6] as BloomLevel[]).filter((b) => qs.some((q) => q.bloom === b)).map((b) => <span key={b} className="rounded-full bg-violet-100 px-2 py-0.5 text-violet-900">BL{b} {BLOOM_LEVELS[b].name}: {qs.filter((q) => q.bloom === b).length}</span>)}
          </p>
        )}
        {!locked && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Add questions">
            <button type="button" className={quiet} data-testid="ot-add-type" onClick={() => { const q = blankQuestion(); setQs((p) => [...p, q]); setAdder(null); }}><Plus aria-hidden className="mr-1 inline h-4 w-4" /> Type a question</button>
            <button type="button" className={quiet} data-testid="ot-add-descriptive" onClick={() => setQs((p) => [...p, blankQuestion("descriptive")])}><Plus aria-hidden className="mr-1 inline h-4 w-4" /> Descriptive question</button>
            <button type="button" className={quiet} data-testid="ot-add-upload" onClick={() => setAdder(adder === "upload" ? null : "upload")}><FileUp aria-hidden className="mr-1 inline h-4 w-4" /> Upload a file</button>
            <button type="button" className={quiet} data-testid="ot-add-ai" onClick={() => setAdder(adder === "ai" ? null : "ai")}><Sparkles aria-hidden className="mr-1 inline h-4 w-4" /> Generate a paper with AI</button>
            <button type="button" className={quiet} data-testid="ot-add-bank" onClick={() => setAdder(adder === "bank" ? null : "bank")}><Library aria-hidden className="mr-1 inline h-4 w-4" /> From question bank</button>
          </div>
        )}
        {!locked && adder === "upload" && <UploadQuestions course={course} state={state} onAdd={add} />}
        {!locked && adder === "ai" && <AiQuestions course={course} state={state} onAdd={(m) => setQs((p) => [...p, ...m])} />}
        {!locked && adder === "bank" && <BankQuestions course={course} state={state} taken={qs.map((q) => q.text)} onAdd={add} />}
        {qs.length === 0 ? <p className="text-sm text-muted">No question yet.</p> : (
          <ol className="grid gap-2">
            {qs.map((q, i) => (
              <OnlineQuestionCard key={q.key} courseId={course.id} q={q} index={i} count={qs.length} cos={cos} perQuestion={perQuestion} locked={locked} startOpen={q.text === "" && q.source === "typed"}
                onChange={(n) => setQs((p) => p.map((x) => (x.key === q.key ? n : x)))} onRemove={() => setQs((p) => p.filter((x) => x.key !== q.key))}
                onMove={(d) => setQs((p) => { const a = [...p]; const j = i + d; [a[i], a[j]] = [a[j]!, a[i]!]; return a; })} />
            ))}
          </ol>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {!locked && <button type="button" className={quiet} disabled={busy} onClick={() => void saveDraft()} data-testid="ot-save">Save draft</button>}
        {!locked && <button type="button" className={btn} disabled={busy} onClick={() => void publish()} data-testid="ot-publish"><CheckCircle2 aria-hidden className="mr-1 inline h-4 w-4" /> Publish</button>}
        {editing.state === "published" && <button type="button" className={quiet} disabled={busy} onClick={() => void change("draft")} data-testid="ot-unpublish">Take back to draft</button>}
        {editing.state === "published" && <button type="button" className={quiet} disabled={busy} onClick={() => void change("closed")} data-testid="ot-close">Close the test</button>}
        {editing.id && editing.state !== "published" && <button type="button" className={`${quiet} text-red-700`} disabled={busy} onClick={() => void remove(editing.id!, t.title)}>Delete</button>}
      </div>
    </section>
  );
}
