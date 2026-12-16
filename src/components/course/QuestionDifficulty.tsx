"use client";

/** Question difficulty from the live-question answers (Rasch model). For the course teacher only; never shown next to a student's name. */
import { useState } from "react";
import { loadCalibration, saveCalibration, type Calibration } from "@/lib/calibration";
import { MIN_ANSWERS_OK, MIN_STUDENTS } from "@/lib/irt";

const wordTone = (w: string | null) => (w === "easy" ? "bg-sage-tint text-deep-sage" : w === "hard" ? "bg-peach-tint text-rose" : w === "medium" ? "bg-sky-tint text-sky" : "bg-mist text-muted");

export function QuestionDifficulty({ courseId }: { courseId: string }) {
  const [cal, setCal] = useState<Calibration | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  async function run() {
    setBusy(true); setNote("");
    const c = await loadCalibration(courseId);
    setCal(c);
    if (!c) setNote("Could not load the answers. Only the course teacher can do this.");
    setBusy(false);
  }
  async function save() {
    if (!cal) return;
    setBusy(true);
    const n = await saveCalibration(courseId, cal);
    setNote(n ? `Saved ${n} question difficult${n === 1 ? "y" : "ies"}. Adaptive practice now uses them.` : "Nothing could be saved yet: no question has enough answers.");
    setBusy(false);
  }
  const usable = cal?.questions.filter((q) => q.fit.difficulty !== null && q.fit.status !== "few").length ?? 0;
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-bold">How hard is each question?</h2>
      <p className="text-sm text-muted">
        This puts every live question on one difficulty scale using all the answers students have given (first attempts only). It lets practice pick questions that suit each student, and shows
        which questions are too easy, too hard or unclear. It needs at least {MIN_STUDENTS} students, and about {MIN_ANSWERS_OK} answers per question for a firm figure. Nothing is shown about any student here.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} onClick={() => void run()} className="rounded-lg bg-ink px-3 py-2 text-sm font-bold text-white disabled:opacity-50">{cal ? "Work it out again" : "Work out question difficulty"}</button>
        {cal && cal.enough && usable > 0 && <button type="button" disabled={busy} onClick={() => void save()} className="rounded-lg border border-line px-3 py-2 text-sm font-bold disabled:opacity-50">Save for adaptive practice</button>}
        {busy && <span role="status" className="text-xs font-bold text-slate">Working…</span>}
      </div>
      {note && <p role="status" className="text-sm font-bold">{note}</p>}
      {cal && !cal.enough && <p className="text-sm text-muted">{cal.students} student{cal.students === 1 ? "" : "s"} so far. Difficulty needs at least {MIN_STUDENTS} students who answered several of the same questions. Run more live assessments and try again.</p>}
      {cal && cal.enough && (
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-left text-sm">
            <thead className="bg-mist text-xs text-muted"><tr><th className="px-3 py-2">Question</th><th className="px-3 py-2">Answers</th><th className="px-3 py-2">Got it right</th><th className="px-3 py-2">Difficulty</th><th className="px-3 py-2">Check</th></tr></thead>
            <tbody className="divide-y divide-line">
              {cal.questions.map((q) => (
                <tr key={q.id}>
                  <td className="px-3 py-2"><b>{q.text}</b><div className="text-xs text-muted">{q.co ?? "—"}{q.bloom ? ` · Bloom ${q.bloom}` : ""}</div></td>
                  <td className="px-3 py-2">{q.fit.n}</td>
                  <td className="px-3 py-2">{q.fit.n ? `${Math.round(q.fit.facility * 100)}%` : "—"}</td>
                  <td className="px-3 py-2">{q.fit.difficulty === null ? <span className="text-xs text-muted">not enough</span> : <><span className={`rounded px-2 py-0.5 text-xs font-bold ${wordTone(q.words)}`}>{q.words}</span><div className="text-xs text-muted">{q.fit.difficulty > 0 ? "+" : ""}{q.fit.difficulty} ± {q.fit.se}</div></>}</td>
                  <td className="px-3 py-2 text-xs text-muted">{q.advice ?? "Looks fine."}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {cal && cal.enough && !cal.converged && <p className="text-xs text-muted">The estimate did not fully settle; treat the figures as rough.</p>}
    </section>
  );
}
