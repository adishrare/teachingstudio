"use client";

/** Year-end rollover for one course (IA-4): pick the semester to copy into, see what will be copied, copy; Undo takes it back. */
import { useState } from "react";
import { previewRollover, rollCourseForward, rolloverBlocker } from "@/lib/course-rollover";
import type { WorkspaceState } from "@/lib/store";

export function CourseCopyDialog({ state, courseId, onApply, onClose }: { state: WorkspaceState; courseId: string; onApply: (next: WorkspaceState) => void; onClose: () => void }) {
  const course = state.courses.find((c) => c.id === courseId)!;
  const targets = state.semesters.filter((s) => s.id !== course.semesterId);
  const [target, setTarget] = useState(targets[0]?.id ?? "");
  const [done, setDone] = useState<{ id: string; before: WorkspaceState } | null>(null);
  const [error, setError] = useState("");
  const label = (id: string) => { const s = state.semesters.find((x) => x.id === id); return s ? `${state.academicYears.find((y) => y.id === s.academicYearId)?.label ?? ""} ${s.name} semester` : ""; };
  const p = previewRollover(state, courseId);
  const blocker = target ? rolloverBlocker(state, course, target) : "Create the new semester first, then copy the course into it.";

  function copy() {
    setError("");
    try {
      const r = rollCourseForward(state, courseId, target);
      onApply(r.state);
      setDone({ id: r.newCourseId, before: state });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="copy-title" data-testid="copy-dialog" className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-lg dark:bg-dark-card">
        <h2 id="copy-title" className="text-lg font-black">Copy {course.code} to another semester</h2>
        {done ? (
          <>
            <p role="status" className="text-sm">Copied into {label(target)}. Open the new course to add students and set its dates.</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => { onApply(done.before); onClose(); }} className="rounded-lg border border-line px-4 py-2 text-sm font-bold" data-testid="copy-undo">Undo</button>
              <button type="button" onClick={onClose} className="rounded-lg bg-slate px-4 py-2 text-sm font-bold text-white">Done</button>
            </div>
          </>
        ) : (
          <>
            <label className="block text-sm font-semibold">Copy into
              <select value={target} onChange={(e) => setTarget(e.target.value)} className="mt-1 w-full rounded-xl border border-line bg-white px-3 py-2 text-sm dark:bg-dark-bg">
                {targets.length === 0 && <option value="">No other semester yet</option>}
                {targets.map((s) => <option key={s.id} value={s.id}>{label(s.id)}</option>)}
              </select>
            </label>
            <p className="text-sm text-muted">Copied: the course and its timetable, {p.courseOutcomes} course outcomes, {p.programOutcomes} program outcomes, {p.coPoMappings} CO–PO links, {p.topics} syllabus topics (without dates) and {p.questionPaperFormats} question paper formats. Not copied: students, marks, attendance, assessments, assignments, rubrics and materials.</p>
            {(blocker || error) && <p role="alert" className="text-sm font-medium text-rose">{error || blocker}</p>}
            <div className="flex gap-2">
              <button type="button" disabled={Boolean(blocker)} onClick={copy} data-testid="copy-confirm" className="rounded-lg bg-slate px-4 py-2 text-sm font-bold text-white disabled:opacity-50">Copy course</button>
              <button type="button" onClick={onClose} className="rounded-lg border border-line px-4 py-2 text-sm font-bold">Cancel</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
