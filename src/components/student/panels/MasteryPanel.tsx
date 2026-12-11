"use client";

/** A student's Mastery checks for one course, with the ranking and badges. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Target } from "lucide-react";
import { MasteryLeaderboard } from "@/components/mastery/MasteryLeaderboard";
import { EmptyNote, PanelHeader } from "@/components/student/PanelHeader";
import { percent, studentMastery, type StudentMasterySet } from "@/lib/mastery";

const STATUS: Record<StudentMasterySet["status"], string> = {
  not_started: "Not started",
  in_progress: "In progress",
  passed: "Passed",
  forced: "Ended early",
};

export function MasteryPanel({ courseId, courseCode }: { courseId: string; courseCode: string }) {
  const [sets, setSets] = useState<StudentMasterySet[] | null>(null);
  useEffect(() => {
    void studentMastery(courseId).then(setSets).catch(() => setSets([]));
  }, [courseId]);

  return (
    <div className="space-y-6">
      <PanelHeader title="Mastery check" note="Short checks that open the next topic. 80% passes; only the questions you missed come back." />
      <section aria-label="Mastery checks" className="space-y-2">
        {sets === null && <p className="text-sm text-muted">Loading…</p>}
        {sets?.length === 0 && <EmptyNote>Your teacher has not released a Mastery check for this course yet. When one is released it appears here and on your home page.</EmptyNote>}
        {sets?.map((s) => {
          const pct = percent(s.correctCount, s.total);
          const done = s.status === "passed" || s.status === "forced";
          return (
            <Link key={s.id} href={`/student/mastery/?course=${courseId}&set=${s.id}`} className="flex flex-wrap items-center gap-3 rounded-2xl border border-line px-4 py-3 hover:bg-sand/20">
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
      <MasteryLeaderboard courseId={courseId} courseCode={courseCode} />
    </div>
  );
}
