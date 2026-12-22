"use client";

/** One test question: a summary row that opens into an editor. Bloom's level and CO are required, and say so until chosen. */
import { useState } from "react";
import { ArrowDown, ArrowUp, Pencil, Trash2 } from "lucide-react";
import { draftModelAnswer } from "@/lib/assignment-ai";
import { MathText } from "@/components/MathText";
import { BLOOM_LEVELS, type BloomLevel } from "@/lib/assessment-framework";
import type { CourseOutcome } from "@/lib/store";
import { KIND_LABEL, questionProblem, type OtKind, type OtQuestion } from "@/lib/online-test";

const input = "w-full rounded-xl border border-line bg-white px-3 py-2 text-sm dark:bg-dark-bg";
const quiet = "inline-flex min-h-9 items-center gap-1 rounded-lg border border-line px-2.5 py-1 text-xs font-semibold hover:bg-mist disabled:opacity-40 dark:hover:bg-dark-bg";

export function OnlineQuestionCard({ courseId, q, index, count, cos, perQuestion, locked, onChange, onRemove, onMove, startOpen }: {
  courseId?: string; q: OtQuestion; index: number; count: number; cos: CourseOutcome[]; perQuestion: boolean; locked: boolean;
  onChange: (q: OtQuestion) => void; onRemove: () => void; onMove: (d: -1 | 1) => void; startOpen?: boolean;
}) {
  const [open, setOpen] = useState(Boolean(startOpen));
  const problem = questionProblem(q, cos);
  const co = cos.find((c) => c.id === q.co);
  const set = (p: Partial<OtQuestion>) => onChange({ ...q, ...p });
  const [drafting, setDrafting] = useState(false);
  const [draftErr, setDraftErr] = useState("");
  async function draft() {
    setDrafting(true); setDraftErr("");
    try { set({ modelAnswer: await draftModelAnswer({ courseId: courseId!, prompt: q.text, marks: Math.min(20, Math.max(1, Math.round(q.marks))), bl: q.bloom || 2 }) }); }
    catch (e) { setDraftErr(e instanceof Error ? e.message : "The AI could not draft the answer."); }
    finally { setDrafting(false); }
  }
  return (
    <li data-testid="ot-question" data-problem={problem ? "yes" : "no"} className={`rounded-2xl border p-3 ${problem ? "border-amber-400 bg-amber-50/60 dark:bg-amber-950/20" : "border-line bg-white dark:bg-dark-card"}`}>
      <div className="flex flex-wrap items-start gap-2">
        <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-mist text-xs font-black dark:bg-dark-bg">{index + 1}</span>
        <div className="min-w-0 flex-1 text-sm"><MathText text={q.text || "(empty question)"} /></div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
          <span className="rounded-full bg-mist px-2 py-0.5 dark:bg-dark-bg">{q.kind === "objective" ? "Objective" : "Descriptive"}</span>
          <span data-testid="ot-tag-co" className={`rounded-full px-2 py-0.5 ${co ? "bg-sky-100 text-sky-900" : "bg-amber-200 text-amber-950"}`}>{co ? co.code : "No CO"}</span>
          <span data-testid="ot-tag-bloom" className={`rounded-full px-2 py-0.5 ${q.bloom ? "bg-violet-100 text-violet-900" : "bg-amber-200 text-amber-950"}`}>{q.bloom ? `BL${q.bloom} ${BLOOM_LEVELS[q.bloom as BloomLevel].name}` : "No Bloom's level"}</span>
          <span className="rounded-full bg-mist px-2 py-0.5 dark:bg-dark-bg">{q.marks} {q.marks === 1 ? "mark" : "marks"}</span>
          {perQuestion && <span className="rounded-full bg-mist px-2 py-0.5 dark:bg-dark-bg">{q.timeSec ? `${q.timeSec}s` : "default time"}</span>}
        </div>
      </div>
      {problem && <p role="alert" className="mt-2 text-xs font-bold text-amber-900 dark:text-amber-200">Still to do: {problem}.</p>}
      {!locked && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <button type="button" className={quiet} onClick={() => setOpen(!open)} aria-expanded={open} data-testid="ot-edit"><Pencil className="h-3.5 w-3.5" aria-hidden /> {open ? "Close" : "Edit"}</button>
          <button type="button" className={quiet} disabled={index === 0} onClick={() => onMove(-1)} aria-label="Move up"><ArrowUp className="h-3.5 w-3.5" aria-hidden /></button>
          <button type="button" className={quiet} disabled={index === count - 1} onClick={() => onMove(1)} aria-label="Move down"><ArrowDown className="h-3.5 w-3.5" aria-hidden /></button>
          <button type="button" className={`${quiet} text-red-700`} onClick={() => { if (window.confirm(`Remove question ${index + 1}?`)) onRemove(); }}><Trash2 className="h-3.5 w-3.5" aria-hidden /> Remove</button>
        </div>
      )}
      {open && !locked && (
        <div className="mt-3 grid gap-3 border-t border-line pt-3">
          <div className="flex flex-wrap gap-4" role="radiogroup" aria-label="Kind of question">
            {(Object.keys(KIND_LABEL) as OtKind[]).map((k) => (
              <label key={k} className="flex items-center gap-2 text-sm"><input type="radio" name={`kind-${q.key}`} checked={q.kind === k} onChange={() => set({ kind: k, marks: q.kind === k ? q.marks : k === "objective" ? 1 : 5 })} /> {KIND_LABEL[k]}</label>
            ))}
          </div>
          <label className="grid gap-1 text-xs font-bold">Question (write maths between $ signs, for example $E=mc^2$)
            <textarea data-testid="ot-text" rows={3} value={q.text} onChange={(e) => set({ text: e.target.value })} className={`${input} font-normal`} />
          </label>
          {/[$\\]/.test(q.text) && <div className="rounded-xl bg-mist/60 p-3 text-sm dark:bg-dark-bg" aria-label="Preview"><p className="mb-1 text-[11px] font-bold text-muted">How the student sees it</p><MathText text={q.text} /></div>}
          {q.kind === "objective" ? (
            <fieldset className="grid gap-2"><legend className="text-xs font-bold">Options. Mark the correct one (required).</legend>
              {q.options.map((o, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input type="radio" name={`ans-${q.key}`} checked={q.correct === i} onChange={() => set({ correct: i })} aria-label={`Option ${"ABCD"[i]} is correct`} />
                  <span className="w-5 text-xs font-black">{"ABCD"[i]}</span>
                  <input data-testid={`ot-opt-${i}`} className={input} value={o} onChange={(e) => set({ options: q.options.map((x, j) => (j === i ? e.target.value : x)) as OtQuestion["options"] })} />
                </div>
              ))}
            </fieldset>
          ) : (
            <div className="grid gap-1">
              <label className="grid gap-1 text-xs font-bold">Correct answer: model answer or marking points (required; students never see it before you release their result)
                <textarea data-testid="ot-model" rows={4} value={q.modelAnswer} onChange={(e) => set({ modelAnswer: e.target.value })} className={`${input} font-normal`} />
              </label>
              {courseId && q.text.trim().length > 4 && !q.modelAnswer.trim() && (
                <button type="button" data-testid="ot-draft-answer" disabled={drafting} className={quiet} onClick={() => void draft()}>{drafting ? "Drafting…" : "Draft the answer with AI (you can edit it)"}</button>)}
              {draftErr && <p role="alert" className="text-xs font-bold text-red-800">{draftErr}</p>}
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-4">
            <label className="grid gap-1 text-xs font-bold">Course Outcome (required)
              <select data-testid="ot-co" value={q.co} onChange={(e) => set({ co: e.target.value })} className={input}>
                <option value="">Choose the CO</option>
                {cos.map((c) => <option key={c.id} value={c.id}>{c.code}: {c.statement.slice(0, 50)}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-xs font-bold">Bloom&apos;s level (required)
              <select data-testid="ot-bloom" value={q.bloom || ""} onChange={(e) => set({ bloom: Number(e.target.value) })} className={input}>
                <option value="">Choose the level</option>
                {([1, 2, 3, 4, 5, 6] as BloomLevel[]).map((b) => <option key={b} value={b}>BL{b} {BLOOM_LEVELS[b].name}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-xs font-bold">Marks
              <input type="number" min={0.5} step={0.5} value={q.marks} onChange={(e) => set({ marks: Number(e.target.value) })} className={input} />
            </label>
            {perQuestion && (
              <label className="grid gap-1 text-xs font-bold">Seconds for this question
                <input type="number" min={5} step={5} placeholder="test default" value={q.timeSec ?? ""} onChange={(e) => set({ timeSec: e.target.value ? Number(e.target.value) : null })} className={input} />
              </label>
            )}
          </div>
        </div>
      )}
    </li>
  );
}
