"use client";

/** A student's assignments for one course, with the time left on each. */
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { ClipboardList } from "lucide-react";
import { LoadingScreen } from "@/components/LoadStatus";
import { CourseHeading, StudentShell } from "@/components/student/StudentShell";
import { useStudentCourse } from "@/components/student/useStudentCourse";
import { timeLeft } from "@/lib/student-data";
import { getSupabaseClient } from "@/lib/supabase";

interface Row {
  id: string;
  courseId: string;
  title: string;
  dueAt: string | null;
  state: string;
}

function Inner() {
  const { user, course, courseId, ready } = useStudentCourse();
  const [rows, setRows] = useState<Row[] | null>(null);

  useEffect(() => {
    if (!ready || !courseId) return;
    const sb = getSupabaseClient();
    if (!sb) return setRows([]);
    void sb.rpc("my_assignments").then(({ data }) => setRows(((data as Row[] | null) ?? []).filter((a) => a.courseId === courseId && a.state !== "draft")));
  }, [ready, courseId]);

  if (!user || !ready) return <LoadingScreen />;
  return (
    <StudentShell title="Assignments" userName={user.fullName || user.email}>
      <CourseHeading course={course} section="Assignments" />
      {!course && <p className="rounded-2xl bg-white p-5 text-sm text-muted shadow-xs dark:bg-dark-card">Choose a course on the left.</p>}
      {course && rows === null && <p className="text-sm text-muted">Loading…</p>}
      {rows?.length === 0 && <p className="rounded-2xl bg-white p-5 text-sm text-muted shadow-xs dark:bg-dark-card">No assignment has been released in this course yet.</p>}
      <ul className="space-y-2">
        {rows?.map((a) => {
          const left = timeLeft(a.dueAt);
          return (
            <li key={a.id}>
              <Link href={`/assignment/answer/?id=${a.id}`} className="flex flex-wrap items-center gap-3 rounded-2xl bg-white px-4 py-3 shadow-xs hover:bg-sand/30 dark:bg-dark-card">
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
    </StudentShell>
  );
}

export default function StudentAssignmentsPage() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <Inner />
    </Suspense>
  );
}
