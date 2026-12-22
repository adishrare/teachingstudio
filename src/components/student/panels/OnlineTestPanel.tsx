"use client";

/** A student's online tests for one course. Opening one starts with the camera and microphone check. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { MonitorPlay } from "lucide-react";
import { EmptyNote, PanelHeader } from "@/components/student/PanelHeader";
import { durationText, studentTests, type StudentTestRow } from "@/lib/online-test-student";
import { whenText } from "@/lib/online-test";

const STATUS = { upcoming: "Opens later", open: "Open now", ended: "Closed", closed: "Closed" } as const;

const badge = (t: StudentTestRow) => t.released ? "Result ready" : t.attempt === "submitted" || t.attempt === "blocked" ? "Done, result pending" : t.attempt ? "In progress" : STATUS[t.status];

export function OnlineTestPanel({ courseId }: { courseId: string }) {
  const [rows, setRows] = useState<StudentTestRow[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    void studentTests(courseId).then((r) => (r.ok ? setRows(r.tests) : (setError(r.error), setRows([]))));
  }, [courseId]);
  return (
    <div className="space-y-6" data-testid="student-ot-panel">
      <PanelHeader title="Online test" note="You need a working camera and microphone. Both are checked before you can start." />
      {rows === null && <p className="text-sm text-muted">Loading…</p>}
      {error && <p role="alert" className="text-sm font-semibold text-red-800">{error}</p>}
      {rows?.length === 0 && !error && <EmptyNote>Your teacher has not published an online test for this course yet.</EmptyNote>}
      <ul className="space-y-2">
        {rows?.map((t) => (
          <li key={t.id}>
            <Link data-testid="student-ot-row" href={`/student/online-test/?course=${courseId}&test=${t.id}${t.released || t.attempt === "submitted" || t.attempt === "blocked" ? "&view=result" : ""}`} className="flex flex-wrap items-center gap-3 rounded-2xl border border-line px-4 py-3 hover:bg-sand/20">
              <MonitorPlay className="h-5 w-5 shrink-0 text-clay" aria-hidden />
              <span className="min-w-0 flex-1">
                <strong className="block truncate text-sm">{t.title}</strong>
                <span className="text-xs text-muted">{t.questionCount} questions · {t.totalMarks} marks · {durationText(t.minutes)} · opens {whenText(t.startAt)}, closes {whenText(t.endAt)}</span>
              </span>
              <span data-testid="student-ot-badge" className={`rounded-full px-2.5 py-1 text-xs font-bold ${t.status === "open" && !t.attempt ? "bg-deep-sage/15 text-deep-sage" : "bg-sand/50 text-ink"}`}>{badge(t)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
