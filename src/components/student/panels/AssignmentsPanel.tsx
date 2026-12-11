"use client";

/** A student's assignments for one course, with the time left on each. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { ClipboardList } from "lucide-react";
import { EmptyNote, PanelHeader } from "@/components/student/PanelHeader";
import { timeLeft } from "@/lib/student-data";
import { getSupabaseClient } from "@/lib/supabase";

interface Row {
  id: string;
  courseId: string;
  title: string;
  dueAt: string | null;
  state: string;
}

export function AssignmentsPanel({ courseId }: { courseId: string }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => {
    const sb = getSupabaseClient();
    if (!sb) return setRows([]);
    void sb.rpc("my_assignments").then(({ data }) => setRows(((data as Row[] | null) ?? []).filter((a) => a.courseId === courseId && a.state !== "draft")));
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
                </span>
                {left && <span className={`text-xs font-bold ${left === "closed" ? "text-muted" : "text-clay"}`}>{left}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
