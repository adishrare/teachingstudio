"use client";

/** Copying check for a closed assignment (SIM-1 to SIM-4): teacher only, runs here, changes no marks. */
import { useMemo, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { checkCopying, DEFAULTS, groupFlags, highlightAnswer, type Flag } from "@/lib/similarity";
import type { AssignmentRecord, WorkspaceState } from "@/lib/store";

function Marked({ text, flag }: { text: string; flag: Flag }) {
  return (
    <p className="whitespace-pre-wrap rounded-lg bg-white p-2.5 text-xs dark:bg-dark-card">
      {highlightAnswer(text, flag.passages).map((p, i) =>
        p.hit ? (
          <mark key={i} className="rounded bg-amber-200 px-0.5 dark:bg-amber-700/60">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        )
      )}
    </p>
  );
}

export function CopyingCheck({ assignment, state }: { assignment: AssignmentRecord; state: WorkspaceState }) {
  const [qid, setQid] = useState(assignment.questions[0]?.id ?? "");
  const [threshold, setThreshold] = useState(DEFAULTS.threshold);
  const [open, setOpen] = useState<string | null>(null);
  const q = assignment.questions.find((x) => x.id === qid);
  const nameOf = (id: string) => state.students.find((s) => s.id === id)?.name ?? "A student";

  const answers = useMemo(
    () =>
      state.assignmentSubmissions
        .filter((x) => x.assignmentId === assignment.id && x.questionId === qid && ["submitted", "late"].includes(x.status))
        .map((x) => ({ studentId: x.studentId, text: x.answerText })),
    [state.assignmentSubmissions, assignment.id, qid]
  );
  const flags = useMemo(
    () => (q ? checkCopying(answers, { threshold, ignore: [q.prompt, q.modelAnswer] }) : []),
    [answers, q, threshold]
  );
  const groups = useMemo(() => groupFlags(flags), [flags]);
  const textOf = (id: string) => answers.find((a) => a.studentId === id)?.text ?? "";
  

  return (
    <section aria-label="Copying check" className="rounded-xl border border-mist p-4 text-xs space-y-3 dark:border-dark-bg">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-bold">
          <ShieldAlert className="h-4 w-4 text-slate" /> Copying check
        </h3>
        <div className="flex flex-wrap items-center gap-3">
          <label>
            Question{" "}
            <select value={qid} onChange={(e) => { setQid(e.target.value); setOpen(null); }} className="rounded-lg bg-mist px-2 py-1 dark:bg-dark-bg">
              {assignment.questions.map((x, i) => (
                <option key={x.id} value={x.id}>
                  Q{i + 1}
                </option>
              ))}
            </select>
          </label>
          <label>
            Flag from{" "}
            <input type="number" min={30} max={100} step={5} value={threshold} onChange={(e) => setThreshold(Math.max(30, Math.min(100, Number(e.target.value) || DEFAULTS.threshold)))} className="w-16 rounded-lg bg-mist px-2 py-1 dark:bg-dark-bg" aria-label="Flag from similarity percent" />% similar
          </label>
        </div>
      </div>
      <p className="text-muted">
        Only you see this. A flag points to answers worth reading side by side: it is not proof, and no mark is changed. The comparison runs in your browser; answers are not sent anywhere.
      </p>
      {answers.length < 2 ? (
        <p>Fewer than two submitted answers to this question, so there is nothing to compare.</p>
      ) : flags.length === 0 ? (
        <p className="font-bold text-deep-sage">No pair of answers to this question is {threshold}% similar or more ({answers.length} answers compared; answers under {DEFAULTS.minWords} words are skipped).</p>
      ) : (
        <>
          <p className="font-bold">
            {flags.length} pair{flags.length === 1 ? "" : "s"} flagged{groups.some((g) => g.length > 2) ? `, in ${groups.length} group${groups.length === 1 ? "" : "s"} (${groups.map((g) => g.length).join(", ")} students)` : ""}.
          </p>
          <ul className="space-y-2">
            {flags.map((f) => {
              const key = `${f.a}:${f.b}`;
              return (
                <li key={key} className="rounded-lg border border-mist p-3 dark:border-dark-bg">
                  <button type="button" onClick={() => setOpen(open === key ? null : key)} aria-expanded={open === key} className="flex w-full items-center justify-between gap-3 text-left font-bold">
                    <span>
                      {nameOf(f.a)} and {nameOf(f.b)}
                    </span>
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-900">{f.score}% similar</span>
                  </button>
                  {open === key && (
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <div>
                        <p className="mb-1 font-bold">{nameOf(f.a)}</p>
                        <Marked text={textOf(f.a)} flag={f} />
                      </div>
                      <div>
                        <p className="mb-1 font-bold">{nameOf(f.b)}</p>
                        <Marked text={textOf(f.b)} flag={f} />
                      </div>
                      <p className="sm:col-span-2 text-muted">Longest shared passage: {f.passages[0] ? `${f.passages[0].words} words` : "no single long run (the wording overlaps in many short pieces)"}.</p>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
