"use client";

/** A student's Mastery checks for one course, with the ranking and badges. */
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Target } from "lucide-react";
import { LoadingScreen } from "@/components/LoadStatus";
import { MasteryLeaderboard } from "@/components/mastery/MasteryLeaderboard";
import { CourseHeading, StudentShell } from "@/components/student/StudentShell";
import { useStudentCourse } from "@/components/student/useStudentCourse";
import { percent, studentMastery, type StudentMasterySet } from "@/lib/mastery";

const STATUS: Record<StudentMasterySet["status"], string> = {
  not_started: "Not started",
  in_progress: "In progress",
  passed: "Passed",
  forced: "Ended early",
};

function Inner() {
  const { user, course, courseId, ready } = useStudentCourse();
  const [sets, setSets] = useState<StudentMasterySet[] | null>(null);

  useEffect(() => {
    if (!ready || !courseId) return;
    void studentMastery(courseId).then(setSets).catch(() => setSets([]));
  }, [ready, courseId]);

  if (!user || !ready) return <LoadingScreen />;
  return (
    <StudentShell title="Mastery check" userName={user.fullName || user.email}>
      <CourseHeading course={course} section="Mastery check" />
      {!course && <p className="rounded-2xl bg-white p-5 text-sm text-muted shadow-xs dark:bg-dark-card">Choose a course on the left.</p>}
      {course && (
        <div className="space-y-6">
          <section aria-label="Mastery checks" className="space-y-2">
            {sets === null && <p className="text-sm text-muted">Loading…</p>}
            {sets?.length === 0 && (
              <p className="rounded-2xl bg-white p-5 text-sm text-muted shadow-xs dark:bg-dark-card">
                Your teacher has not released a Mastery check for this course yet. When one is released it appears here and on your home page.
              </p>
            )}
            {sets?.map((s) => {
              const pct = percent(s.correctCount, s.total);
              const done = s.status === "passed" || s.status === "forced";
              return (
                <Link
                  key={s.id}
                  href={`/student/mastery/?course=${courseId}&set=${s.id}`}
                  className="flex flex-wrap items-center gap-3 rounded-2xl bg-white px-4 py-3 shadow-xs hover:bg-sand/30 dark:bg-dark-card"
                >
                  {done ? <CheckCircle2 className="h-5 w-5 shrink-0 text-deep-sage" aria-hidden /> : <Target className="h-5 w-5 shrink-0 text-clay" aria-hidden />}
                  <span className="min-w-0 flex-1">
                    <strong className="block truncate text-sm">{s.title}</strong>
                    <span className="text-xs text-muted">
                      {STATUS[s.status]}
                      {s.status !== "not_started" && ` · ${pct}% right · round ${s.round}`} · pass mark {s.passPercent}%
                    </span>
                  </span>
                  <span className="text-sm font-bold text-slate dark:text-sky">{done ? "Review" : s.status === "in_progress" ? "Continue" : "Start"}</span>
                </Link>
              );
            })}
          </section>
          <MasteryLeaderboard courseId={courseId} courseCode={course.code} />
        </div>
      )}
    </StudentShell>
  );
}

export default function StudentChecksPage() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <Inner />
    </Suspense>
  );
}
