"use client";

/** The NBA course file (DPR CF-1 to CF-3): see what is missing, then compile one bookmarked PDF. */
import { useMemo, useState } from "react";
import { compileCourseFile, courseFileMissing, courseFilePdf } from "@/lib/course-file";
import { saveBlob, safeName } from "@/lib/question-paper-export";
import { useDepartmentSettings } from "@/lib/department-settings";
import type { Course, WorkspaceState } from "@/lib/store";

export function CourseFilePanel({ course, state }: { course: Course; state: WorkspaceState }) {
  const dept = useDepartmentSettings();
  const sections = useMemo(() => compileCourseFile(state, course, dept.courseFileOrder ?? undefined), [state, course, dept.courseFileOrder]);
  const { todo, later } = useMemo(() => courseFileMissing(sections), [sections]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function exportPdf() {
    setBusy(true);
    setError("");
    try {
      saveBlob(`${safeName(`${course.code} course file`)}.pdf`, await courseFilePdf(sections, course, state.profile.fullName, dept.courseFileCovers ?? [], dept.institute?.name ? { name: dept.institute.name, universityName: dept.institute.autonomous ? "" : dept.institute.university_name, address: dept.institute.address, logo: dept.institute.logo_data } : null));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-5" data-testid="course-file">
      <div>
        <h2 className="text-xl font-bold">Course file</h2>
        <p className="mt-1 max-w-3xl text-sm text-muted">One PDF with a bookmark for every section, in the usual NBA order: course details, syllabus, outcomes, CO–PO matrix, lesson plan, timetable, attendance, question papers, assignments, rubrics, marks, attainment, and more. It is built from what you have already entered.</p>
      </div>
      <div className="rounded-2xl bg-white p-5 shadow-xs dark:bg-dark-card" data-testid="cf-missing">
        <h3 className="text-sm font-black">{todo.length ? `${todo.length} item${todo.length === 1 ? "" : "s"} to complete before you export` : "Nothing is missing"}</h3>
        {todo.length > 0 && (
          <ul className="mt-2 space-y-1 text-sm">
            {todo.map((m, i) => (<li key={i}><b>{m.section}:</b> {m.item}</li>))}
          </ul>
        )}
        {later.length > 0 && (
          <div className="mt-3 text-sm text-muted">
            <p className="font-semibold">Not available yet (these fill in when the feature is added):</p>
            <ul className="mt-1 list-disc pl-5">{later.map((m, i) => (<li key={i}>{m.section}</li>))}</ul>
          </div>
        )}
      </div>
      <ol className="list-decimal space-y-0.5 pl-6 text-sm">
        {sections.map((s) => (<li key={s.id}>{s.title}{s.missing.length > 0 && <span className="ml-2 text-xs text-clay">{s.notYet ? "not available yet" : "incomplete"}</span>}</li>))}
      </ol>
      {error && <p role="alert" className="text-sm font-medium text-rose">{error}</p>}
      <button type="button" disabled={busy} onClick={exportPdf} data-testid="cf-export" className="rounded-xl bg-slate px-4 py-2 text-sm font-bold text-white disabled:opacity-60">{busy ? "Compiling…" : todo.length ? "Export anyway as PDF" : "Export as PDF"}</button>
    </section>
  );
}
