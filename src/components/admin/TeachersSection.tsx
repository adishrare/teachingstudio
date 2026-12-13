"use client";

/** Teachers of the department (DA-9, DA-20 to DA-23): each course shown with its context, never ranked against others. */
import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { adminTeacher, adminTeachers, type TeacherCourse, type TeacherRow } from "@/lib/admin";
import { Bar, Empty, card, quiet } from "./ui";

export function TeachersSection({ dept, year }: { dept: string; year: string | null }) {
  const [rows, setRows] = useState<TeacherRow[] | null>(null);
  const [open, setOpen] = useState<{ name: string; email: string; courses: TeacherCourse[] } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setRows(null);
    adminTeachers(dept, year).then(setRows).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [dept, year]);

  async function view(id: string) {
    try {
      setOpen(await adminTeacher(dept, year, id));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  if (open) {
    return (
      <section className="space-y-4">
        <button type="button" onClick={() => setOpen(null)} className="inline-flex items-center gap-1 text-sm font-semibold text-slate underline dark:text-sky"><ArrowLeft className="h-4 w-4" aria-hidden /> All teachers</button>
        <div><h2 className="text-xl font-bold">{open.name}</h2><p className="text-sm text-muted">{open.email}</p></div>
        <p className="max-w-3xl text-xs text-muted">
          These figures help with planning and support. They are not a score: class size, subject type and the same subject in earlier years sit beside each course, and Wingfold Edu never ranks teachers. Opening this page was recorded in the audit log.
        </p>
        {open.courses.length === 0 ? <Empty>No courses in this academic year.</Empty> : open.courses.map((c) => (
          <div key={c.courseId} className={card}>
            <div className="flex flex-wrap items-baseline gap-x-3">
              <h3 className="text-base font-bold">{c.code} · {c.name}</h3>
              <span className="text-xs text-muted capitalize">{c.type} · Semester {c.semester}{c.section ? ` · Section ${c.section}` : ""} · {c.year} · {c.classSize} students</span>
            </div>
            <dl className="mt-3 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
              <div><dt className="text-xs text-muted">Syllabus taught</dt><dd><Bar value={c.syllabus.topics ? (100 * c.syllabus.taught) / c.syllabus.topics : null} label="Syllabus taught" /> <span className="text-xs text-muted">{c.syllabus.taught}/{c.syllabus.topics} topics</span></dd></div>
              <div><dt className="text-xs text-muted">Classes held · average attendance</dt><dd>{c.classesHeld} · <Bar value={c.attendance} label="Attendance" /></dd></div>
              <div><dt className="text-xs text-muted">Tests held · class average</dt><dd>{c.tests} · <Bar value={c.testMean} label="Test average" /></dd></div>
              <div><dt className="text-xs text-muted">Assignments · submitted</dt><dd>{c.assignments} · <Bar value={c.assignmentRate} label="Assignments submitted" /></dd></div>
              <div><dt className="text-xs text-muted">Live class sessions held</dt><dd className="tabular-nums">{c.liveSessions}</dd></div>
            </dl>
            {c.earlier.length > 0 && (
              <p className="mt-3 border-t border-line pt-2 text-xs text-muted">
                Same subject in earlier years: {c.earlier.map((e) => `${e.year}: ${e.classSize} students, test average ${e.testMean === null ? "–" : `${Math.round(e.testMean)}%`}`).join(" · ")}
              </p>
            )}
          </div>
        ))}
      </section>
    );
  }
  return (
    <section className="space-y-4">
      <div><h2 className="text-xl font-bold">Teachers</h2><p className="mt-1 text-sm text-muted">Faculty of the department and what they teach this year.</p></div>
      {error && <p role="alert" className="rounded-lg bg-peach-tint p-3 text-sm text-rose">{error}</p>}
      {rows === null ? <p className="text-sm text-muted">Loading…</p> : rows.length === 0 ? <Empty>No faculty have this department on their profile yet.</Empty> : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((t) => (
            <li key={t.id} className={`${card} flex flex-col`}>
              <strong>{t.name}</strong>
              <span className="text-xs text-muted">{t.email}</span>
              <p className="mt-3 text-sm">{t.courses} course{t.courses === 1 ? "" : "s"} · {t.students} student{t.students === 1 ? "" : "s"}</p>
              <button type="button" className={`${quiet} mt-3 self-start`} onClick={() => void view(t.id)}>Open</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
