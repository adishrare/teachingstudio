"use client";

/**
 * The student's frame: the same header as the teacher's, and a left tree of their courses with the
 * sections of each (study materials, mastery check, assignments, tests, attendance, forum).
 * On a phone the tree folds into a course picker above the page.
 */
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { BookOpen, CalendarCheck, ClipboardList, Home, MessagesSquare, Target, Trophy } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { myCourses, type StudentCourse } from "@/lib/student-data";

export const STUDENT_SECTIONS = [
  { path: "/student/materials/", label: "Study materials", icon: BookOpen },
  { path: "/student/checks/", label: "Mastery check", icon: Target },
  { path: "/student/assignments/", label: "Assignments", icon: ClipboardList },
  { path: "/student/tests/", label: "Tests", icon: Trophy },
  { path: "/student/attendance/", label: "Attendance", icon: CalendarCheck },
  { path: "/student/forum/", label: "Discussion", icon: MessagesSquare },
] as const;

function Tree() {
  const pathname = usePathname() ?? "";
  const current = useSearchParams().get("course") ?? "";
  const [courses, setCourses] = useState<StudentCourse[] | null>(null);

  useEffect(() => {
    void myCourses().then(setCourses).catch(() => setCourses([]));
  }, []);

  const at = (p: string) => pathname.replace(/\/?$/, "/") === p;
  return (
    <nav aria-label="Your courses" className="space-y-1 text-sm">
      <Link
        href="/student/"
        aria-current={at("/student/") ? "page" : undefined}
        className={`flex items-center gap-2 rounded-xl px-3 py-2 font-bold ${at("/student/") ? "bg-sand/50 text-ink" : "text-muted hover:bg-white dark:hover:bg-dark-card"}`}
      >
        <Home className="h-4 w-4" aria-hidden /> Home
      </Link>
      {courses === null && <p className="px-3 py-2 text-xs text-muted">Loading your courses…</p>}
      {courses?.length === 0 && <p className="px-3 py-2 text-xs text-muted">No courses yet.</p>}
      {courses?.map((c) => (
        <details key={c.id} open={c.id === current} className="rounded-xl">
          <summary className="cursor-pointer list-none rounded-xl px-3 py-2 font-bold hover:bg-white dark:hover:bg-dark-card">
            <span className="block truncate">{c.code}</span>
            <span className="block truncate text-xs font-normal text-muted">
              {c.name}
              {c.section ? ` · ${c.section}` : ""}
            </span>
          </summary>
          <ul className="ml-3 mt-1 space-y-0.5 border-l border-line pl-2">
            {STUDENT_SECTIONS.map(({ path, label, icon: Icon }) => {
              const active = at(path) && c.id === current;
              return (
                <li key={path}>
                  <Link
                    href={`${path}?course=${c.id}`}
                    aria-current={active ? "page" : undefined}
                    className={`flex items-center gap-2 rounded-lg px-2 py-1.5 ${active ? "bg-sand/50 font-bold text-ink" : "text-muted hover:text-ink dark:hover:text-dark-text"}`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden /> {label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </details>
      ))}
    </nav>
  );
}

export function StudentShell({ title, userName, children }: { title: string; userName?: string; children: React.ReactNode }) {
  return (
    <AppShell title={title} userName={userName} student>
      <div className="grid gap-6 lg:grid-cols-[14rem_minmax(0,1fr)]">
        <aside className="lg:sticky lg:top-20 lg:h-fit print:hidden">
          <Suspense fallback={null}>
            <Tree />
          </Suspense>
        </aside>
        <div className="min-w-0">{children}</div>
      </div>
    </AppShell>
  );
}

/** A course's code and name as a page heading, for the section pages. */
export function CourseHeading({ course, section }: { course: StudentCourse | undefined; section: string }) {
  return (
    <header className="mb-4">
      <p className="text-xs font-bold text-muted">
        {course ? `${course.code}${course.section ? ` · Section ${course.section}` : ""}` : "Course"}
      </p>
      <h1 className="text-xl font-black">{section}</h1>
      {course && <p className="text-sm text-muted">{course.name}</p>}
    </header>
  );
}
