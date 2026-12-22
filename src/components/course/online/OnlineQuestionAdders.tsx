"use client";

/** The three ways to bring questions into a test besides typing: a Word, PDF or text file, the AI, and the course question bank. */
import { useMemo, useState } from "react";
import { Sparkles, Upload } from "lucide-react";
import { MESSAGES as AI_MESSAGES } from "@/lib/ai-questions";
import { generatePaper, type PaperPlan } from "@/lib/online-test-ai";
import { BLOOM_LEVELS, type BloomLevel } from "@/lib/assessment-framework";
import { fromBank, fromText, type OtQuestion } from "@/lib/online-test";
import type { Course, WorkspaceState } from "@/lib/store";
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

export function AiQuestions({ course, state, onAdd }: { course: Course; state: WorkspaceState; onAdd: (q: OtQuestion[]) => void }) {
  const topics = useMemo(() => state.topics.filter((t) => t.courseId === course.id && t.kind !== "lab"), [state.topics, course.id]);
  const cos = state.courseOutcomes.filter((c) => c.courseId === course.id);
  const modules = useMemo(() => [...new Set(topics.map((t) => t.moduleName.trim() || "Topics"))], [topics]);
  const [picked, setPicked] = useState<string[]>(modules);
  const [plan, setPlan] = useState<PaperPlan>({ objective: 10, objectiveMarks: 1, descriptive: 4, descriptiveMarks: 5 });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const total = plan.objective * plan.objectiveMarks + plan.descriptive * plan.descriptiveMarks;
  const num = (k: keyof PaperPlan, max: number) => (e: { target: { value: string } }) => setPlan((p) => ({ ...p, [k]: Math.min(max, Math.max(0, Number(e.target.value) || 0)) }));
  async function go() {
    setMsg(""); setBusy(true);
    try {
      const use = topics.filter((t) => picked.includes(t.moduleName.trim() || "Topics"));
      const r = await generatePaper(course.id, plan, use, cos, []);
      if (!r.questions.length) throw new Error("The AI did not return a usable question. Try again, or type the questions.");
      onAdd(r.questions);
      const lack = r.shortBy + r.dropped;
      setMsg(`${r.questions.length} question${r.questions.length === 1 ? "" : "s"} added, each with a CO and a Bloom's level.${lack ? ` ${lack} could not be made, so press Generate again for the rest.` : ""} Read them before publishing.`);
    } catch (e) {
      setMsg(e instanceof Error && e.message ? e.message : AI_MESSAGES.ai_failed);
    } finally { setBusy(false); }
  }
  return (
    <div data-testid="ot-ai" className="grid gap-3 rounded-2xl border border-line bg-mist/40 p-4 dark:bg-dark-bg">
      <p className="text-sm font-bold"><Sparkles className="mr-1 inline h-4 w-4" aria-hidden /> Generate a full question paper with AI</p>
      <p className="text-xs text-muted">Say how many objective and how many descriptive questions you want. The AI writes them from your syllabus topics, spreads them over the COs, and tags each with a CO and a Bloom&apos;s level, with a model answer. It only sees course content, never student names or marks. It uses AI credits.</p>
      <div className="grid gap-3 sm:grid-cols-4">
        <label className="grid gap-1 text-xs font-bold">Objective questions<input data-testid="ot-ai-obj" type="number" min={0} max={40} value={plan.objective} onChange={num("objective", 40)} className={input} /></label>
        <label className="grid gap-1 text-xs font-bold">Marks each<input type="number" min={1} max={5} value={plan.objectiveMarks} onChange={num("objectiveMarks", 5)} className={input} /></label>
        <label className="grid gap-1 text-xs font-bold">Descriptive questions<input data-testid="ot-ai-desc" type="number" min={0} max={20} value={plan.descriptive} onChange={num("descriptive", 20)} className={input} /></label>
        <label className="grid gap-1 text-xs font-bold">Marks each<input type="number" min={1} max={20} value={plan.descriptiveMarks} onChange={num("descriptiveMarks", 20)} className={input} /></label>
      </div>
      <p className="text-sm font-bold" data-testid="ot-ai-total">{plan.objective} objective and {plan.descriptive} descriptive, {total} marks in all</p>
      {modules.length === 0 ? <p className="text-sm">Add the syllabus topics and COs first (Syllabus section).</p> : (
        <fieldset className="grid gap-1"><legend className="text-xs font-bold">Parts of the syllabus to draw from</legend>
          {modules.map((m) => (
            <label key={m} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={picked.includes(m)} onChange={(e) => setPicked(e.target.checked ? [...picked, m] : picked.filter((x) => x !== m))} /> {m}</label>
          ))}
        </fieldset>
      )}
      <button type="button" data-testid="ot-ai-go" className={btn} disabled={busy || !picked.length || total === 0 || cos.length === 0} onClick={() => void go()}>{busy ? "Writing the questions… this can take a minute" : "Generate the paper"}</button>
      {cos.length === 0 && <p className="text-xs font-bold text-amber-900">This course has no COs yet. Add them under Syllabus first.</p>}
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
