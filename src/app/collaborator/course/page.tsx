"use client";

/** One course as a guest collaborator sees it: read-only figures, and the few things a collaborator may add. */
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { StudentShell } from "@/components/student/StudentShell";
import { LoadErrorScreen, LoadingScreen } from "@/components/LoadStatus";
import { ForumView } from "@/components/ForumView";
import { MetricsView } from "@/components/collab/MetricsView";
import { MaterialsTab } from "@/components/collab/MaterialsTab";
import { ChecksTab } from "@/components/collab/ChecksTab";
import { AwardsTab } from "@/components/collab/AwardsTab";
import { forumBackend } from "@/lib/forum-backend";
import { myCollabCourses, type MyCollabCourse } from "@/lib/collab";
import { getCurrentUser, type CurrentUser } from "@/lib/workspace";

const TABS = [
  { id: "overview", label: "Course figures" },
  { id: "materials", label: "Study materials" },
  { id: "mastery", label: "Mastery checks" },
  { id: "messages", label: "Messages" },
  { id: "awards", label: "Awards" },
] as const;
type Tab = (typeof TABS)[number]["id"];

function Inner() {
  const router = useRouter();
  const params = useSearchParams();
  const courseId = params.get("id") ?? "";
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [course, setCourse] = useState<MyCollabCourse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("overview");

  useEffect(() => {
    void (async () => {
      const u = await getCurrentUser();
      if (!u) return router.push("/collaborator-signin/");
      if (u.role !== "collaborator") return router.push("/dashboard/");
      setUser(u);
      try {
        const mine = await myCollabCourses();
        const c = mine.find((x) => x.courseId === courseId);
        if (!c) return setError("You are not a collaborator of this course, or the invitation has ended.");
        setCourse(c);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [router, courseId]);

  if (error) return <LoadErrorScreen message={error} />;
  if (!user || !course) return <LoadingScreen />;
  return (
    <StudentShell title={course.code} userName={course.myName} guest>
      <Link href="/collaborator/" className="inline-flex items-center gap-1 text-sm font-semibold text-slate underline dark:text-sky"><ArrowLeft className="h-4 w-4" aria-hidden /> Your courses</Link>
      <h1 className="mt-2 text-2xl font-extrabold">{course.code} · {course.name}</h1>
      <p className="text-sm text-muted">Teacher: {course.teacher}. You can look at the class figures and add material, Mastery checks, messages and awards. You cannot change anything else.</p>
      <div role="tablist" aria-label="Sections" className="mt-4 flex flex-wrap gap-1 border-b border-line">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} className={`-mb-px rounded-t-lg border-b-2 px-4 py-2 text-sm font-semibold ${tab === t.id ? "border-slate text-slate dark:text-sky" : "border-transparent text-muted hover:text-ink"}`}>
            {t.label}
          </button>
        ))}
      </div>
      <div className="mt-5">
        {tab === "overview" && <MetricsView courseId={courseId} />}
        {tab === "materials" && <MaterialsTab courseId={courseId} />}
        {tab === "mastery" && <ChecksTab courseId={courseId} />}
        {tab === "messages" && <ForumView ctx={{ channel: "COURSE", courseId }} title="Messages" backend={forumBackend()} />}
        {tab === "awards" && <AwardsTab courseId={courseId} />}
      </div>
    </StudentShell>
  );
}

export default function CollaboratorCoursePage() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <Inner />
    </Suspense>
  );
}
