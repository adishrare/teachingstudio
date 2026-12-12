"use client";

/** A guest collaborator's home: the courses they have been invited to. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { StudentShell } from "@/components/student/StudentShell";
import { LoadErrorScreen, LoadingScreen } from "@/components/LoadStatus";
import { myCollabCourses, CONTRIBUTION_LABEL, type MyCollabCourse } from "@/lib/collab";
import { getCurrentUser, type CurrentUser } from "@/lib/workspace";

export default function CollaboratorHome() {
  const router = useRouter();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [courses, setCourses] = useState<MyCollabCourse[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const u = await getCurrentUser();
      if (!u) return router.push("/collaborator-signin/");
      if (u.role !== "collaborator") return router.push("/dashboard/");
      setUser(u);
      try {
        setCourses(await myCollabCourses());
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [router]);

  if (error) return <LoadErrorScreen message={error} />;
  if (!user || !courses) return <LoadingScreen />;
  return (
    <StudentShell title="Collaborations" userName={courses[0]?.myName ?? user.fullName} guest>
      <h1 className="text-2xl font-extrabold">Your courses</h1>
      <p className="mt-1 text-sm text-muted">Courses where a teacher has invited you to work with the class.</p>
      {courses.length === 0 ? (
        <p className="mt-6 rounded-xl border border-dashed border-line p-8 text-center text-sm text-muted">
          You have no active course. If you expected one, ask the teacher to check your email address and the dates of the invitation.
        </p>
      ) : (
        <ul className="mt-5 grid gap-3 sm:grid-cols-2">
          {courses.map((c) => (
            <li key={c.collabId}>
              <Link href={`/collaborator/course/?id=${c.courseId}`} className="flex items-center gap-3 rounded-xl border border-line bg-white p-4 hover:bg-mist dark:bg-dark-card">
                <div className="min-w-0 flex-1">
                  <strong className="block">{c.code} · {c.name}{c.section ? ` · Section ${c.section}` : ""}</strong>
                  <span className="text-xs text-muted">Teacher: {c.teacher}{c.contributions.length ? ` · ${c.contributions.map((x) => CONTRIBUTION_LABEL[x] ?? x).join(", ")}` : ""}</span>
                  {c.endsOn && <span className="block text-xs text-muted">Until {c.endsOn}</span>}
                </div>
                <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </StudentShell>
  );
}
