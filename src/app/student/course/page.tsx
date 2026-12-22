"use client";

/**
 * A student's course workspace, arranged like the teacher's: a grouped side panel on the left and the
 * chosen section on the right. Sections change in place, so the menu never repeats.
 */
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ChevronRight, LayoutGrid, Lightbulb } from "lucide-react";
import { LoadingScreen } from "@/components/LoadStatus";
import { StudentShell } from "@/components/student/StudentShell";
import { useStudentCourse } from "@/components/student/useStudentCourse";
import { AssignmentsPanel } from "@/components/student/panels/AssignmentsPanel";
import { CaPanel } from "@/components/student/panels/CaPanel";
import { PerformancePanel } from "@/components/student/panels/PerformancePanel";
import { AttendancePanel } from "@/components/student/panels/AttendancePanel";
import { DashboardPanel } from "@/components/student/panels/DashboardPanel";
import { AskPanel } from "@/components/student/panels/AskPanel";
import { PracticePanel } from "@/components/student/panels/PracticePanel";
import { AppsPanel } from "@/components/student/panels/AppsPanel";
import { SupportPanel } from "@/components/student/panels/SupportPanel";
import { ForumPanel } from "@/components/student/panels/ForumPanel";
import { MasteryPanel } from "@/components/student/panels/MasteryPanel";
import { MaterialsPanel } from "@/components/student/panels/MaterialsPanel";
import { SurveyPanel } from "@/components/student/panels/SurveyPanel";
import { OnlineTestPanel } from "@/components/student/panels/OnlineTestPanel";
import { TestsPanel } from "@/components/student/panels/TestsPanel";

interface Sec {
  id: string;
  label: string;
}
type Node = Sec | { group: string; label: string; items: Sec[] };

/** The same grouping as the teacher's course page, limited to what a student has. */
const TREE: Node[] = [
  { id: "dashboard", label: "Dashboard" },
  { id: "online-test", label: "Online test" },
  { group: "learning", label: "Learning Materials", items: [{ id: "materials", label: "Study materials" }, { id: "ask", label: "Ask my course" }, { id: "practice", label: "Practice" }, { id: "apps", label: "Apps" }] },
  {
    group: "assessments",
    label: "Tests and Assessments",
    items: [
      { id: "attendance", label: "Attendance" },
      { id: "ca", label: "Continuous assessment" },
      { id: "tests", label: "Tests" },
      { id: "assignments", label: "Assignments" },
      { id: "mastery", label: "Mastery check" },
    ],
  },
  { group: "performance", label: "Attainment and Performance", items: [{ id: "performance", label: "Performance" }, { id: "survey", label: "Course exit survey" }] },
  { id: "support", label: "Support" },
  { id: "forum", label: "Forum discussion" },
];
const isGroup = (n: Node): n is Extract<Node, { group: string }> => "group" in n;
const groupOf = (id: string) => TREE.find((n) => isGroup(n) && n.items.some((i) => i.id === id));
const ALL = TREE.flatMap((n) => (isGroup(n) ? n.items : [n]));

function SideButton({ sec, active, onOpen }: { sec: Sec; active: boolean; onOpen: (id: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(sec.id)}
      aria-current={active ? "page" : undefined}
      className={`w-full rounded-lg border-l-2 px-3 py-2 text-left text-sm transition-colors ${
        active ? "border-clay bg-white font-semibold text-ink shadow-xs dark:border-sand" : "border-transparent text-muted hover:bg-white/60 hover:text-ink dark:hover:bg-white"
      }`}
    >
      {sec.label}
    </button>
  );
}

function Workspace() {
  const router = useRouter();
  const { user, course, courseId, courses, ready } = useStudentCourse();
  const initial = typeof window === "undefined" ? "dashboard" : new URLSearchParams(window.location.search).get("section") ?? "dashboard";
  const [active, setActive] = useState(ALL.some((s) => s.id === initial) ? initial : "dashboard");
  // A student has few sections, so every group starts open.
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set(TREE.filter(isGroup).map((n) => n.group)));

  function show(id: string) {
    setActive(id);
    const g = groupOf(id);
    if (g && isGroup(g)) setOpenGroups((p) => (p.has(g.group) ? p : new Set(p).add(g.group)));
    window.history.replaceState(null, "", `/student/course/?id=${courseId}&section=${id}`);
  }

  useEffect(() => {
    if (ready && !course && courses.length > 0 && !courseId) router.replace(`/student/course/?id=${courses[0]!.id}`);
  }, [ready, course, courses, courseId, router]);

  if (!user || !ready) return <LoadingScreen />;

  return (
    <StudentShell title={course ? `${course.code}: ${course.name}` : "Course"} userName={user.fullName || user.email}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href="/student/" className="hidden items-center gap-1.5 text-xs font-bold text-slate hover:underline dark:text-sky sm:inline-flex">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Home
        </Link>
        {course && (
          <span className="flex items-center gap-2 text-xs font-medium text-muted">
            {courses.length > 1 && (
              <select
                aria-label="Switch course"
                value={course.id}
                onChange={(e) => router.push(`/student/course/?id=${e.target.value}&section=${active}`)}
                className="rounded-lg border border-line bg-white px-2 py-1 text-xs font-bold text-ink dark:bg-dark-card dark:text-dark-text"
              >
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code}
                    {c.section ? ` · ${c.section}` : ""}
                  </option>
                ))}
              </select>
            )}
            {courses.length <= 1 && <span className="rounded-md border border-line px-2 py-0.5 font-bold text-ink">{course.code}</span>}
            {course.section && <span>Section {course.section}</span>}
          </span>
        )}
      </div>

      {!course ? (
        <p className="rounded-2xl border border-line bg-white p-6 text-sm text-muted dark:bg-dark-card">
          {courses.length === 0 ? "You are not enrolled in any course yet." : "This course was not found. Choose one from Home."}
        </p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          <nav aria-label="Course sections" className="side-panel min-w-0 print:hidden lg:sticky lg:top-24 lg:col-span-3 lg:self-start">
            {/* Phones: every section in one row that scrolls sideways, so the work area starts at once. */}
            <ul className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 lg:hidden">
              {ALL.map((sec) => (
                <li key={sec.id} className="shrink-0">
                  <button
                    type="button"
                    onClick={() => show(sec.id)}
                    aria-current={active === sec.id ? "page" : undefined}
                    className={`min-h-11 whitespace-nowrap rounded-full border px-4 text-sm font-bold ${active === sec.id ? "border-slate bg-slate text-white" : "border-line bg-white text-ink dark:bg-dark-card dark:text-dark-text"}`}
                  >
                    {sec.label}
                  </button>
                </li>
              ))}
            </ul>
            <ul className="hidden flex-col gap-0.5 lg:flex">
              {TREE.map((node) => {
                if (!isGroup(node)) {
                  return (
                    <li key={node.id}>
                      <SideButton sec={node} active={active === node.id} onOpen={show} />
                    </li>
                  );
                }
                const open = openGroups.has(node.group);
                const hasActive = node.items.some((i) => i.id === active);
                return (
                  <li key={node.group}>
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-controls={`side-group-${node.group}`}
                      onClick={() =>
                        setOpenGroups((prev) => {
                          const next = new Set(prev);
                          if (next.has(node.group)) next.delete(node.group);
                          else next.add(node.group);
                          return next;
                        })
                      }
                      className={`flex w-full items-center justify-between gap-2 rounded-lg border-l-2 px-3 py-2 text-left text-sm font-semibold text-ink transition-colors hover:bg-white/60 dark:hover:bg-white ${hasActive && !open ? "border-clay dark:border-sand" : "border-transparent"}`}
                    >
                      {node.label}
                      <ChevronRight aria-hidden className={`h-4 w-4 shrink-0 text-muted transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
                    </button>
                    {open && (
                      <ul id={`side-group-${node.group}`} className="ml-3 mt-0.5 flex flex-col gap-0.5 border-l border-line pl-1.5">
                        {node.items.map((sec) => (
                          <li key={sec.id}>
                            <SideButton sec={sec} active={active === sec.id} onOpen={show} />
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          <div className="side-special mt-4 print:hidden" data-testid="side-special"><Link href="/creative/" className="flex min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-ink hover:bg-white/60 dark:hover:bg-white" data-testid="side-creative"><Lightbulb aria-hidden className="h-4 w-4" /> Creative design</Link><Link href="/store/" className="flex min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-ink hover:bg-white/60 dark:hover:bg-white" data-testid="side-app-store"><LayoutGrid aria-hidden className="h-4 w-4" /> App Store</Link></div>
          </nav>

          <section key={`${course.id}-${active}`} className="min-w-0 rounded-2xl border border-line bg-white p-4 dark:bg-dark-card sm:p-8 lg:col-span-9">
            {active === "dashboard" && <DashboardPanel courseId={course.id} onOpen={show} />}
            {active === "online-test" && <OnlineTestPanel courseId={course.id} />}
            {active === "materials" && <MaterialsPanel courseId={course.id} />}
            {active === "ask" && <AskPanel courseId={course.id} onForum={() => show("forum")} />}
            {active === "practice" && <PracticePanel courseId={course.id} />}
            {active === "apps" && <AppsPanel courseId={course.id} />}
            {active === "attendance" && <AttendancePanel courseId={course.id} />}
            {active === "ca" && <CaPanel courseId={course.id} />}
            {active === "performance" && <PerformancePanel courseId={course.id} />}
            {active === "survey" && <SurveyPanel courseId={course.id} />}
            {active === "tests" && <TestsPanel courseId={course.id} />}
            {active === "assignments" && <AssignmentsPanel courseId={course.id} />}
            {active === "mastery" && <MasteryPanel courseId={course.id} courseCode={course.code} />}
            {active === "support" && <SupportPanel courseId={course.id} />}
            {active === "forum" && <ForumPanel courseId={course.id} />}
          </section>
        </div>
      )}
    </StudentShell>
  );
}

export default function StudentCoursePage() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <Workspace />
    </Suspense>
  );
}
