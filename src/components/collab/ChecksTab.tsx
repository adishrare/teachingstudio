"use client";

/**
 * A collaborator's Mastery checks. Questions are typed (LaTeX between $ signs) or read out of a Word or PDF file,
 * checked here, and saved as a draft the teacher releases. The student sees the same screen as for any check.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { FileUp, Trash2 } from "lucide-react";
import { MathText } from "@/components/MathText";
import { collabCheck, collabChecks, deleteCollabCheck, saveCollabCheck, type CollabCheck } from "@/lib/collab";
import { parseQuestions, questionsToText } from "@/lib/mcq-parser";
import { extractSyllabusFile } from "@/lib/syllabus-parser";

const input = "w-full rounded-xl border border-line bg-white px-3 py-2 text-sm dark:bg-dark-bg";
const btn = "rounded-lg bg-slate px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const quiet = "rounded-lg border border-line px-3 py-1.5 text-sm font-semibold hover:bg-mist";

const FORMAT = `1. What is the unit of capacitance, $C$?
A) Henry
B) Farad
C) Ohm
D) Siemens
Answer: B
Explanation: $C = Q/V$ is measured in farads.
Level: 2`;

const STATUS: Record<string, string> = {
  draft: "Waiting for the teacher",
  ready: "Released to students",
  off: "Switched off by the teacher",
  failed: "Failed",
  generating: "Preparing",
};

export function ChecksTab({ courseId }: { courseId: string }) {
  const [sets, setSets] = useState<CollabCheck[] | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<{ id?: string; title: string; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setSets(await collabChecks(courseId));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [courseId]);
  useEffect(() => {
    void load();
  }, [load]);

  async function open(s: CollabCheck) {
    try {
      const full = await collabCheck(s.id);
      setEditing({ id: s.id, title: full.title, text: questionsToText(full.questions) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  if (editing) return <Editor courseId={courseId} start={editing} locked={editing.id ? sets?.find((s) => s.id === editing.id)?.status !== "draft" : false} onClose={() => { setEditing(null); void load(); }} />;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-sm text-muted">
          Add multiple-choice questions for the class. They reach students only after the course teacher releases the check.
        </p>
        <button type="button" className={btn} onClick={() => setEditing({ title: "", text: "" })}>New Mastery check</button>
      </div>
      {error && <p role="alert" className="text-sm text-rose">{error}</p>}
      {sets === null ? <p className="text-sm text-muted">Loading…</p> : sets.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-muted">You have not added a check yet.</p>
      ) : (
        <ul className="space-y-2">
          {sets.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-white p-4 dark:bg-dark-card">
              <div className="min-w-0 flex-1">
                <strong className="block truncate text-sm">{s.title}</strong>
                <span className="text-xs text-muted">{s.questions} questions · {STATUS[s.status] ?? s.status}{s.started > 0 ? ` · ${s.started} students started` : ""}</span>
              </div>
              <button type="button" className={quiet} onClick={() => void open(s)}>{s.status === "draft" ? "Edit" : "View"}</button>
              {s.status === "draft" && (
                <button type="button" aria-label={`Delete ${s.title}`} className={quiet} onClick={async () => { if (window.confirm(`Delete "${s.title}"?`)) { try { await deleteCollabCheck(s.id); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } void load(); } }}>
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Editor({ courseId, start, locked, onClose }: { courseId: string; start: { id?: string; title: string; text: string }; locked: boolean; onClose: () => void }) {
  const [title, setTitle] = useState(start.title);
  const [text, setText] = useState(start.text);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [showFormat, setShowFormat] = useState(false);
  const parsed = useMemo(() => (text.trim() ? parseQuestions(text) : null), [text]);

  async function fromFile(file: File) {
    setError("");
    setBusy("Reading the file…");
    try {
      const r = await extractSyllabusFile(file, setBusy);
      if (r.needsOcr || !r.text.trim()) throw new Error("This file has no readable text. Use a Word file or a PDF whose text can be selected.");
      setText((t) => (t.trim() ? `${t.trim()}\n\n${r.text}` : r.text));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  }

  async function save() {
    setError("");
    if (!parsed || parsed.questions.length === 0) return setError("There are no usable questions yet.");
    if (parsed.problems.length > 0 && !window.confirm(`${parsed.problems.length} question(s) cannot be used and will be left out. Save the other ${parsed.questions.length}?`)) return;
    setBusy("Saving…");
    try {
      await saveCollabCheck(courseId, title.trim(), parsed.questions.map((q) => ({ text: q.text, options: q.options, correct: q.correct, explanation: q.explanation, bloom: q.bloom })), start.id);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy("");
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold">{start.id ? (locked ? "Mastery check" : "Edit Mastery check") : "New Mastery check"}</h2>
        <button type="button" className={quiet} onClick={onClose}>Back</button>
      </div>
      {locked && <p className="rounded-xl bg-mist p-3 text-sm">The teacher has released this check, so it can no longer be changed.</p>}
      <label className="block text-sm font-semibold">
        Title
        <input value={title} onChange={(e) => setTitle(e.target.value)} disabled={locked} maxLength={120} placeholder="For example: Op-amp basics" className={`${input} mt-1 font-normal`} />
      </label>
      {!locked && (
        <div className="flex flex-wrap items-center gap-3">
          <label className={`${quiet} inline-flex cursor-pointer items-center gap-2`}>
            <FileUp className="h-4 w-4" /> Upload a Word or PDF file
            <input type="file" className="hidden" accept=".docx,.pdf,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void fromFile(f); }} />
          </label>
          <button type="button" className="text-sm font-semibold underline" onClick={() => setShowFormat((v) => !v)}>{showFormat ? "Hide" : "How to write the questions"}</button>
          {busy && <span role="status" className="text-sm text-muted">{busy}</span>}
        </div>
      )}
      {showFormat && (
        <div className="rounded-xl bg-mist p-4 text-sm">
          <p>Number each question, give four options A to D, then the answer. Explanation and Level (1 to 6, Bloom) are optional. Write equations in LaTeX between $ signs. In a Word file, type equations the same way: Word&apos;s own equation objects cannot be read.</p>
          <pre className="mt-2 overflow-x-auto whitespace-pre-wrap rounded-lg bg-white p-3 text-xs dark:bg-dark-card">{FORMAT}</pre>
        </div>
      )}
      <label className="block text-sm font-semibold">
        Questions
        <textarea value={text} onChange={(e) => setText(e.target.value)} disabled={locked} rows={14} spellCheck={false} placeholder={FORMAT} className={`${input} mt-1 font-mono leading-6 font-normal`} />
      </label>
      {parsed && (
        <div className="space-y-3" aria-live="polite">
          <p className="text-sm font-semibold">{parsed.questions.length} question{parsed.questions.length === 1 ? "" : "s"} read{parsed.problems.length > 0 ? `, ${parsed.problems.length} with a problem` : ""}</p>
          {parsed.problems.length > 0 && (
            <ul className="space-y-1 rounded-xl bg-peach-tint p-3 text-sm text-rose">{parsed.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
          )}
          <ol className="space-y-3">
            {parsed.questions.map((q) => (
              <li key={q.number} className="rounded-xl border border-line bg-white p-4 text-sm dark:bg-dark-card">
                <p className="font-semibold"><span className="text-muted">{q.number}.</span> <MathText text={q.text} /></p>
                <ul className="mt-2 space-y-1">
                  {q.options.map((o, i) => (
                    <li key={i} className={i === q.correct ? "font-semibold text-deep-sage" : ""}>
                      {String.fromCharCode(65 + i)}) <MathText text={o} />{i === q.correct ? " ✓" : ""}
                    </li>
                  ))}
                </ul>
                {q.explanation && <p className="mt-2 text-xs text-muted"><MathText text={q.explanation} /></p>}
              </li>
            ))}
          </ol>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-rose">{error}</p>}
      {!locked && (
        <div className="flex justify-end gap-2">
          <button type="button" className={quiet} onClick={onClose}>Cancel</button>
          <button type="button" className={btn} disabled={Boolean(busy) || !title.trim() || !parsed || parsed.questions.length === 0} onClick={() => void save()}>Save for the teacher to release</button>
        </div>
      )}
    </section>
  );
}
