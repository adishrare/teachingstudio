"use client";

/** A student's own test marks, with the class average and quartiles (never other students' names). */
import { Suspense, useEffect, useState } from "react";
import { LoadErrorScreen, LoadingScreen } from "@/components/LoadStatus";
import { CourseHeading, StudentShell } from "@/components/student/StudentShell";
import { useStudentCourse } from "@/components/student/useStudentCourse";
import { myTestResults, standing, testPercent, type TestResult } from "@/lib/student-data";

function Inner() {
  const { user, course, courseId, ready } = useStudentCourse();
  const [rows, setRows] = useState<TestResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!ready || !courseId) return;
    myTestResults(courseId).then(setRows).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [ready, courseId]);

  if (error) return <LoadErrorScreen message={error} />;
  if (!user || !ready) return <LoadingScreen />;
  const marked = (rows ?? []).filter((t) => t.obtained !== null);
  const pcts = marked.map((t) => testPercent(t)).filter((p): p is number => p !== null);
  const overall = pcts.length ? Math.round((pcts.reduce((a, b) => a + b, 0) * 10) / pcts.length) / 10 : null;

  return (
    <StudentShell title="Tests" userName={user.fullName || user.email}>
      <CourseHeading course={course} section="Tests" />
      {!course && <p className="rounded-2xl bg-white p-5 text-sm text-muted shadow-xs dark:bg-dark-card">Choose a course on the left.</p>}
      {course && rows === null && <p className="text-sm text-muted">Loading your marks…</p>}
      {course && rows?.length === 0 && (
        <p className="rounded-2xl bg-white p-5 text-sm text-muted shadow-xs dark:bg-dark-card">Your teacher has not held a test in this course yet.</p>
      )}
      {overall !== null && (
        <p className="mb-4 rounded-2xl bg-sand/30 px-4 py-3 text-sm">
          Average of your marked tests: <strong>{overall}%</strong> across {marked.length} {marked.length === 1 ? "test" : "tests"}.
        </p>
      )}
      <ul className="space-y-3">
        {rows?.map((t) => {
          const pct = testPercent(t);
          const note = standing(t);
          return (
            <li key={t.testId} className="rounded-2xl bg-white p-5 shadow-xs dark:bg-dark-card">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-base font-black">{t.name}</h2>
                <span className="text-xs text-muted">{new Date(t.date).toLocaleDateString()}</span>
              </div>
              {t.obtained === null ? (
                <p className="mt-2 text-sm text-muted">Your marks are not entered yet.</p>
              ) : (
                <>
                  <p className="mt-2 text-2xl font-black tabular-nums">
                    {t.obtained} <span className="text-base font-bold text-muted">/ {t.fullMarks}</span>
                    <span className="ml-3 text-base text-slate dark:text-sky">{pct}%</span>
                  </p>
                  <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-mist" role="progressbar" aria-valuenow={pct ?? 0} aria-valuemin={0} aria-valuemax={100} aria-label={`${t.name} score`}>
                    <div className="h-full rounded-full bg-slate" style={{ width: `${Math.min(100, pct ?? 0)}%` }} />
                  </div>
                </>
              )}
              {t.mean !== null ? (
                <p className="mt-3 text-xs text-muted">
                  Class ({t.n} students): average {t.mean}, middle {t.p50}, middle half between {t.p25} and {t.p75}.
                  {note ? <strong className="ml-1 text-ink dark:text-dark-text">{note}.</strong> : null}
                </p>
              ) : (
                t.obtained !== null && <p className="mt-3 text-xs text-muted">Class figures appear once at least 3 students have marks.</p>
              )}
            </li>
          );
        })}
      </ul>
    </StudentShell>
  );
}

export default function StudentTestsPage() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <Inner />
    </Suspense>
  );
}
