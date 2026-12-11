"use client";

/** A student's own test marks, with the class average and quartiles (never other students' names). */
import { useEffect, useState } from "react";
import { EmptyNote, PanelHeader } from "@/components/student/PanelHeader";
import { myTestResults, standing, testPercent, type TestResult } from "@/lib/student-data";

export function TestsPanel({ courseId }: { courseId: string }) {
  const [rows, setRows] = useState<TestResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    myTestResults(courseId).then(setRows).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [courseId]);

  const marked = (rows ?? []).filter((t) => t.obtained !== null);
  const pcts = marked.map((t) => testPercent(t)).filter((p): p is number => p !== null);
  const overall = pcts.length ? Math.round((pcts.reduce((a, b) => a + b, 0) * 10) / pcts.length) / 10 : null;

  return (
    <div className="space-y-5">
      <PanelHeader
        title="Tests"
        note="Your marks in each class test, and where you stand in the class."
        aside={overall !== null ? <p className="rounded-xl bg-sand/30 px-3 py-1.5 text-sm">Average <strong>{overall}%</strong> over {marked.length} {marked.length === 1 ? "test" : "tests"}</p> : undefined}
      />
      {error && <p role="alert" className="rounded-xl bg-peach-tint px-4 py-3 text-sm text-rose">{error}</p>}
      {!error && rows === null && <p className="text-sm text-muted">Loading your marks…</p>}
      {rows?.length === 0 && <EmptyNote>Your teacher has not held a test in this course yet.</EmptyNote>}
      <ul className="space-y-3">
        {rows?.map((t) => {
          const pct = testPercent(t);
          const note = standing(t);
          return (
            <li key={t.testId} className="rounded-2xl border border-line p-5">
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
    </div>
  );
}
