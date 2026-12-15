"use client";

/** A student's assignments for one course, with the time left on each. */
import { segments } from "@/lib/highlights";
import { useEffect, useState } from "react";
import Link from "next/link";
import { ClipboardList, ChevronDown } from "lucide-react";
import { EmptyNote, PanelHeader } from "@/components/student/PanelHeader";
import { myAssignmentResults, timeLeft, type AssignmentResult } from "@/lib/student-data";
import { getSupabaseClient } from "@/lib/supabase";

interface Row {
  id: string;
  courseId: string;
  title: string;
  dueAt: string | null;
  state: string;
  minAttendancePct?: number | null;
  attendancePct?: number | null;
  eligible?: boolean;
}

export function AssignmentsPanel({ courseId }: { courseId: string }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [results, setResults] = useState<AssignmentResult[]>([]);
  const [openRes, setOpenRes] = useState<string | null>(null);
  useEffect(() => {
    const sb = getSupabaseClient();
    if (!sb) return setRows([]);
    void sb.rpc("my_assignments").then(({ data }) => setRows(((data as Row[] | null) ?? []).filter((a) => a.courseId === courseId && a.state !== "draft")));
  }, [courseId]);
  useEffect(() => {
    void myAssignmentResults(courseId).then((r) => {
      setResults(r);
      setOpenRes(r[0]?.id ?? null);
    }).catch(() => setResults([]));
  }, [courseId]);

  return (
    <div className="space-y-5">
      <PanelHeader title="Assignments" note="Open an assignment to answer it, or to see your result once it is evaluated." />
      {rows === null && <p className="text-sm text-muted">Loading…</p>}
      {rows?.length === 0 && <EmptyNote>No assignment has been released in this course yet.</EmptyNote>}
      <ul className="space-y-2">
        {rows?.map((a) => {
          const left = timeLeft(a.dueAt);
          return (
            <li key={a.id}>
              <Link href={`/assignment/answer/?id=${a.id}`} className="flex flex-wrap items-center gap-3 rounded-2xl border border-line px-4 py-3 hover:bg-sand/20">
                <ClipboardList className="h-5 w-5 shrink-0 text-slate" aria-hidden />
                <span className="min-w-0 flex-1">
                  <strong className="block truncate text-sm">{a.title}</strong>
                  <span className="text-xs text-muted">{a.dueAt ? `Due ${new Date(a.dueAt).toLocaleString()}` : "No due date"}</span>
                  {a.eligible === false && (
                    <span className="block text-xs font-bold text-clay">Needs {a.minAttendancePct}% attendance. Yours is {a.attendancePct ?? 0}%.</span>
                  )}
                </span>
                {left && <span className={`text-xs font-bold ${left === "closed" ? "text-muted" : "text-clay"}`}>{left}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
      {results.length > 0 && (
        <section aria-label="Results" className="space-y-3 pt-2">
          <h2 className="border-b border-line pb-2 text-base font-black">Results</h2>
          {results.map((a) => {
            const got = a.questions.reduce((t, q) => t + (q.obtained ?? 0), 0);
            const max = a.questions.filter((q) => q.obtained !== null).reduce((t, q) => t + q.maxMarks, 0);
            const isOpen = openRes === a.id;
            return (
              <div key={a.id} className="rounded-2xl border border-line">
                <button type="button" aria-expanded={isOpen} onClick={() => setOpenRes(isOpen ? null : a.id)} className="flex w-full flex-wrap items-center gap-3 px-5 py-4 text-left">
                  <span className="min-w-0 flex-1">
                    <strong className="block truncate text-sm">{a.title}</strong>
                    <span className="text-xs text-muted">{a.classMean !== null ? `Class average ${a.classMean}` : "Class average appears when at least 3 students have marks"}</span>
                  </span>
                  <span className="text-xl font-black tabular-nums">
                    {got}
                    <span className="text-sm font-bold text-muted"> / {max}</span>
                  </span>
                  <ChevronDown aria-hidden className={`h-4 w-4 text-muted transition-transform ${isOpen ? "rotate-180" : ""}`} />
                </button>
                {isOpen && (
                  <ol className="space-y-4 border-t border-line px-5 py-4">
                    {a.questions.map((q, i) => (
                      <li key={q.id} className="text-sm">
                        <p className="flex items-start gap-2 font-bold">
                          <span className="min-w-0 flex-1">
                            {i + 1}. {q.prompt}
                          </span>
                          <span className="shrink-0 text-xs font-normal text-muted">{q.obtained === null ? "not marked yet" : `${q.obtained} / ${q.maxMarks}`}</span>
                        </p>
                        {(q.co || q.bloom) && <p className="mt-0.5 text-xs text-muted">{[q.co, q.bloom ? `Level ${q.bloom}` : null].filter(Boolean).join(" · ")}</p>}
                        {q.answer && (
                          <p className="mt-1.5 whitespace-pre-wrap rounded-lg bg-mist px-3 py-2 text-xs">
                            {segments(q.answer, q.highlights).map((p, i) =>
                              p.index >= 0 ? (
                                <mark key={i} className="rounded bg-amber-200 px-0.5" title={q.highlights[p.index]?.comment}>
                                  {p.text}
                                  <sup className="ml-0.5 font-bold">{p.index + 1}</sup>
                                </mark>
                              ) : (
                                <span key={i}>{p.text}</span>
                              )
                            )}
                          </p>
                        )}
                        {q.highlights.length > 0 && (
                          <ol className="mt-1.5 list-decimal space-y-0.5 pl-5 text-xs">
                            {q.highlights.map((h, i) => (
                              <li key={i}>
                                <em>“{q.answer.slice(h.start, h.end).slice(0, 60)}{h.end - h.start > 60 ? "…" : ""}”</em>: {h.comment}
                              </li>
                            ))}
                          </ol>
                        )}
                        {q.comment && <p className="mt-1.5 text-xs"><strong>Teacher's comment:</strong> {q.comment}</p>}
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
