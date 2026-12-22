"use client";

/** The three ways to bring questions into a test besides typing: a Word, PDF or text file, the AI, and the course question bank. */
import { useMemo, useState } from "react";
import { Sparkles, Upload } from "lucide-react";
import { AiError, existingStems, generateSet, MESSAGES as AI_MESSAGES, sourceLabeller, toDraftQuestions, topicChoices } from "@/lib/ai-questions";
import { BLOOM_LEVELS, type BloomLevel } from "@/lib/assessment-framework";
import { fromBank, fromText, type OtQuestion } from "@/lib/online-test";
import { createId, type Course, type WorkspaceState } from "@/lib/store";
import { extractSyllabusFile } from "@/lib/syllabus-parser";

const input = "w-full rounded-xl border border-line bg-white px-3 py-2 text-sm dark:bg-dark-bg";
const btn = "min-h-10 rounded-xl bg-slate px-4 py-2 text-sm font-bold text-white disabled:opacity-50";
const FORMAT = `1. What is the unit of capacitance, $C$?
A) Henry
B) Farad
C) Ohm
D) Siemens
Answer: B
Level: 2`;

export function UploadQuestions({ course, state, onAdd }: { course: Course; state: WorkspaceState; onAdd: (q: OtQuestion[]) => void }) {
  const cos = state.courseOutcomes.filter((c) => c.courseId === course.id);
  const [text, setText] = useState("");
  const [co, setCo] = useState("");
  const [bloom, setBloom] = useState(0);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const parsed = useMemo(() => (text.trim() ? fromText(text, { co, bloom }) : null), [text, co, bloom]);
  async function file(f: File | undefined) {
    if (!f) return;
    setErr(""); setBusy("Reading the file…");
    try {
      const r = await extractSyllabusFile(f, setBusy);
      if (r.needsOcr || !r.text.trim()) throw new Error("This file has no readable text. Use a Word file or a PDF whose text can be selected.");
      setText((t) => (t.trim() ? `${t.trim()}\n\n${r.text}` : r.text));
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(""); }
  }
  const missing = parsed ? parsed.questions.filter((q) => !q.bloom).length : 0;
  return (
    <div data-testid="ot-upload" className="grid gap-3 rounded-2xl border border-line bg-mist/40 p-4 dark:bg-dark-bg">
      <p className="text-sm font-bold"><Upload className="mr-1 inline h-4 w-4" aria-hidden /> Upload or paste objective questions</p>
      <p className="text-xs text-muted">Choose a Word or PDF file (text can be selected), or paste text in this shape. Maths goes between $ signs.</p>
      <pre className="overflow-x-auto rounded-xl bg-white p-3 text-xs dark:bg-dark-card">{FORMAT}</pre>
      <input type="file" accept=".docx,.pdf,.txt,.md" aria-label="Choose a file" onChange={(e) => { void file(e.target.files?.[0]); e.target.value = ""; }} className="text-sm" />
      <textarea data-testid="ot-upload-text" rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder="Or paste the questions here" className={input} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-xs font-bold">CO for all these questions (required)
          <select data-testid="ot-upload-co" value={co} onChange={(e) => setCo(e.target.value)} className={input}><option value="">Choose the CO</option>{cos.map((c) => <option key={c.id} value={c.id}>{c.code}</option>)}</select>
        </label>
        <label className="grid gap-1 text-xs font-bold">Bloom&apos;s level for questions that do not state one
          <select data-testid="ot-upload-bloom" value={bloom || ""} onChange={(e) => setBloom(Number(e.target.value))} className={input}><option value="">Choose the level</option>{([1, 2, 3, 4, 5, 6] as BloomLevel[]).map((b) => <option key={b} value={b}>BL{b} {BLOOM_LEVELS[b].name}</option>)}</select>
        </label>
      </div>
      {busy && <p className="text-sm">{busy}</p>}
      {err && <p role="alert" className="text-sm font-bold text-red-700">{err}</p>}
      {parsed && (
        <div className="text-sm" data-testid="ot-upload-summary">
          <p className="font-bold">{parsed.questions.length} question{parsed.questions.length === 1 ? "" : "s"} found{parsed.problems.length ? `, ${parsed.problems.length} cannot be used` : ""}.</p>
          {parsed.problems.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs text-red-700">{parsed.problems.slice(0, 6).map((p, i) => <li key={i}>{p}</li>)}</ul>}
        </div>
      )}
      <button type="button" data-testid="ot-upload-add" className={btn} disabled={!parsed || !parsed.questions.length || !co || missing > 0} onClick={() => { onAdd(parsed!.questions); setText(""); }}>
        Add these questions to the test
      </button>
      {parsed && parsed.questions.length > 0 && (!co || missing > 0) && <p className="text-xs font-bold text-amber-900">Choose the CO{missing > 0 ? " and a Bloom's level for the questions without one" : ""} first. Every question needs both.</p>}
    </div>
  );
}

export function AiQuestions({ course, state, onAdd, onNotes }: { course: Course; state: WorkspaceState; onAdd: (q: OtQuestion[]) => void; onNotes: (n: Awaited<ReturnType<typeof generateSet>>["notes"]) => void }) {
  const topics = useMemo(() => topicChoices(state, course.id).filter((t) => t.usable), [state, course.id]);
  const cos = state.courseOutcomes.filter((c) => c.courseId === course.id);
  const [picked, setPicked] = useState<string[]>([]);
  const [count, setCount] = useState(5);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  async function go() {
    setMsg("");
    setBusy("Starting…");
    try {
      const r = await generateSet(
        { courseId: course.id, topicIds: picked, count, maxLowPct: 40, coCodes: [], avoid: existingStems(state, course.id, picked), fresh: true },
        new Map(topics.map((t) => [t.id, t.title])),
        (s) => setBusy(s.step === "wait" ? `The free AI is busy. Trying again in ${s.seconds}s…` : s.step === "notes" ? `Reading ${s.topic} (${s.index} of ${s.of})…` : "Writing the questions…")
      );
      const made = toDraftQuestions(r.items, { courseId: course.id, cos, topicIds: picked, syllabusTopicIds: new Set(state.topics.map((t) => t.id)), newId: createId, sourceLabel: sourceLabeller(state, course.id) });
      if (!made.length) throw new Error("The AI did not return a usable question. Try again, or type the questions.");
      onNotes(r.notes);
      onAdd(made.map((q) => fromBank(q, "ai")));
      setMsg(`${made.length} question${made.length === 1 ? "" : "s"} added, each with a CO and Bloom's level. Check them before publishing.`);
    } catch (e) {
      setMsg(e instanceof AiError ? (AI_MESSAGES as Record<string, string>)[e.code] ?? e.message ?? AI_MESSAGES.ai_failed : e instanceof Error ? e.message : AI_MESSAGES.ai_failed);
    } finally { setBusy(""); }
  }
  return (
    <div data-testid="ot-ai" className="grid gap-3 rounded-2xl border border-line bg-mist/40 p-4 dark:bg-dark-bg">
      <p className="text-sm font-bold"><Sparkles className="mr-1 inline h-4 w-4" aria-hidden /> Generate objective questions with AI</p>
      <p className="text-xs text-muted">The AI reads your study materials for the topics you choose. It only sees course content, never student names or marks. It tags each question with a CO and a Bloom&apos;s level, and you can change both. It uses AI credits.</p>
      {topics.length === 0 ? <p className="text-sm">No topic has readable study material yet. Add material under Study materials first.</p> : (
        <fieldset className="grid gap-1"><legend className="text-xs font-bold">Topics</legend>
          {topics.map((t) => (
            <label key={t.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={picked.includes(t.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, t.id] : picked.filter((x) => x !== t.id))} /> {t.title} <span className="text-xs text-muted">({t.module})</span></label>
          ))}
        </fieldset>
      )}
      <label className="grid max-w-[10rem] gap-1 text-xs font-bold">How many questions
        <input type="number" min={1} max={20} value={count} onChange={(e) => setCount(Math.min(20, Math.max(1, Number(e.target.value) || 1)))} className={input} />
      </label>
      <button type="button" data-testid="ot-ai-go" className={btn} disabled={!picked.length || Boolean(busy)} onClick={() => void go()}>{busy || "Generate questions"}</button>
      {msg && <p role="status" className="text-sm font-semibold">{msg}</p>}
    </div>
  );
}

export function BankQuestions({ course, state, taken, onAdd }: { course: Course; state: WorkspaceState; taken: string[]; onAdd: (q: OtQuestion[]) => void }) {
  const items = state.questions.filter((q) => q.courseId === course.id && q.status === "approved" && !taken.includes(q.text));
  const [picked, setPicked] = useState<string[]>([]);
  return (
    <div data-testid="ot-bank" className="grid gap-3 rounded-2xl border border-line bg-mist/40 p-4 dark:bg-dark-bg">
      <p className="text-sm font-bold">Questions from this course&apos;s question bank</p>
      <p className="text-xs text-muted">Approved questions already carry a CO and a Bloom&apos;s level.</p>
      {items.length === 0 ? <p className="text-sm">No approved question is left to add. Approve questions under Continuous assessment first.</p> : (
        <ul className="grid max-h-72 gap-1 overflow-y-auto">
          {items.map((q) => (
            <li key={q.id}><label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={picked.includes(q.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, q.id] : picked.filter((x) => x !== q.id))} /> <span>{q.text.slice(0, 140)} <span className="text-xs text-muted">BL{q.bloomLevel}</span></span></label></li>
          ))}
        </ul>
      )}
      <button type="button" data-testid="ot-bank-add" className={btn} disabled={!picked.length} onClick={() => { onAdd(items.filter((q) => picked.includes(q.id)).map((q) => fromBank(q))); setPicked([]); }}>Add {picked.length || ""} to the test</button>
    </div>
  );
}
