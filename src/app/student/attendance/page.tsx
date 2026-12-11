"use client";

/** A student's own attendance: the percentage, each class, and the remarks the teacher made visible. */
import { Suspense, useEffect, useState } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import { LoadErrorScreen, LoadingScreen } from "@/components/LoadStatus";
import { CourseHeading, StudentShell } from "@/components/student/StudentShell";
import { useStudentCourse } from "@/components/student/useStudentCourse";
import { attendanceSummary, myAttendance, type AttendanceRow } from "@/lib/student-data";

function Inner() {
  const { user, course, courseId, ready } = useStudentCourse();
  const [rows, setRows] = useState<AttendanceRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!ready || !courseId) return;
    myAttendance(courseId).then(setRows).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [ready, courseId]);

  if (error) return <LoadErrorScreen message={error} />;
  if (!user || !ready) return <LoadingScreen />;
  const sum = attendanceSummary(rows ?? []);
  const low = sum.held > 0 && sum.percent < 75;

  return (
    <StudentShell title="Attendance" userName={user.fullName || user.email}>
      <CourseHeading course={course} section="Attendance" />
      {!course && <p className="rounded-2xl bg-white p-5 text-sm text-muted shadow-xs dark:bg-dark-card">Choose a course on the left.</p>}
      {course && rows === null && <p className="text-sm text-muted">Loading…</p>}
      {rows && rows.length === 0 && (
        <p className="rounded-2xl bg-white p-5 text-sm text-muted shadow-xs dark:bg-dark-card">No class has been recorded for you in this course yet.</p>
      )}
      {rows && rows.length > 0 && (
        <>
          <div className="mb-4 rounded-2xl bg-white p-5 shadow-xs dark:bg-dark-card">
            <p className="text-3xl font-black tabular-nums">{sum.percent}%</p>
            <p className="text-sm text-muted">
              Present in {sum.present} of {sum.held} classes.
            </p>
            <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-mist" role="progressbar" aria-valuenow={sum.percent} aria-valuemin={0} aria-valuemax={100} aria-label="Attendance">
              <div className={`h-full rounded-full ${low ? "bg-rose" : "bg-slate"}`} style={{ width: `${sum.percent}%` }} />
            </div>
            {low && <p className="mt-2 text-xs font-bold text-rose">Below 75%. Speak to your teacher if you have been unwell or away.</p>}
          </div>
          <ul className="divide-y divide-line rounded-2xl bg-white shadow-xs dark:bg-dark-card">
            {[...rows].reverse().map((r) => (
              <li key={r.sessionId} className="flex flex-wrap items-start gap-3 px-4 py-3 text-sm">
                {r.present ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-deep-sage" aria-label="Present" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose" aria-label="Absent" />}
                <span className="w-32 shrink-0 font-bold">
                  {new Date(r.date).toLocaleDateString()} <span className="font-normal text-muted">{r.time}</span>
                </span>
                <span className="min-w-0 flex-1 text-muted">
                  {r.present ? "Present" : "Absent"}
                  {r.remark && (
                    <span className="block text-ink dark:text-dark-text">
                      {r.system ? "Note from EduLoom: " : "Teacher's note: "}
                      {r.remark}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </StudentShell>
  );
}

export default function StudentAttendancePage() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <Inner />
    </Suspense>
  );
}
