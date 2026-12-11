"use client";

/**
 * Student home (Section 4.1, first version): enrolled courses and released assignments.
 * Live assessments are joined by scanning the projector QR code in class.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BookOpen, ClipboardList, QrCode, Target } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { LoadErrorScreen, LoadingScreen } from "@/components/LoadStatus";
import { MasteryLeaderboard } from "@/components/mastery/MasteryLeaderboard";
import { myMasteryNotices, type MasteryNotice } from "@/lib/mastery";
import { getSupabaseClient } from "@/lib/supabase";
import { canTeach, getCurrentUser, type CurrentUser } from "@/lib/workspace";

interface CourseRow {
  id: string;
  name: string;
  code: string;
  section: string | null;
}
interface AssignmentRow {
  id: string;
  courseId: string;
  title: string;
  dueAt: string | null;
  state: string;
}

export default function StudentHomePage() {
  const router = useRouter();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [courses, setCourses] = useState<CourseRow[] | null>(null);
  const [assignments, setAssignments] = useState<AssignmentRow[]>([]);
  const [notices, setNotices] = useState<MasteryNotice[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    async function init() {
      const u = await getCurrentUser();
      if (!u) {
        router.push("/login/");
        return;
      }
      if (canTeach(u)) {
        router.push("/dashboard/");
        return;
      }
      setUser(u);
      const supabase = getSupabaseClient();
      if (!supabase) {
        setCourses([]);
        return;
      }
      const [c, a] = await Promise.all([
        supabase.from("courses").select("id, name, code, section").order("code"),
        supabase.rpc("my_assignments"),
      ]);
      if (c.error) {
        setLoadError(c.error.message);
        return;
      }
      setCourses((c.data ?? []) as CourseRow[]);
      setAssignments(((a.data as AssignmentRow[]) ?? []).filter((x) => x.state !== "draft"));
      setNotices(await myMasteryNotices().catch(() => []));
    }
    void init();
  }, [router]);

  if (loadError) return <LoadErrorScreen message={loadError} />;
  if (!courses || !user) return <LoadingScreen />;

  return (
    <AppShell title="My courses" userName={user.fullName || user.email}>
      {getSupabaseClient() && courses.length > 0 && (
        <div className="mb-6 space-y-4">
          {courses.map((c) => (
            <MasteryLeaderboard key={c.id} courseId={c.id} courseCode={c.code} />
          ))}
        </div>
      )}
      {notices.length > 0 && (
        <section aria-label="Mastery checks to take" className="mb-6 space-y-2">
          {notices.map((n) => (
            <Link
              key={n.setId}
              href={`/student/mastery/?course=${n.courseId}&set=${n.setId}`}
              className="flex flex-wrap items-center gap-3 rounded-2xl border border-clay/40 bg-sand/30 px-4 py-3 shadow-xs hover:bg-sand/50"
            >
              <Target className="h-5 w-5 shrink-0 text-clay" aria-hidden />
              <span className="min-w-0 flex-1 text-sm">
                <strong>Mastery check: {n.title}</strong>
                <span className="block text-xs text-muted">
                  {n.courseCode} · {n.status === "in_progress" ? `${Math.round((n.correctCount * 100) / Math.max(1, n.total))}% right so far, round ${n.round}. Carry on.` : "Your teacher has asked you to take this. It opens the next topic."}
                </span>
              </span>
              <span className="text-sm font-bold text-slate">{n.status === "in_progress" ? "Continue" : "Start"}</span>
            </Link>
          ))}
        </section>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <section className="space-y-3 lg:col-span-2">
          <h2 className="flex items-center gap-2 text-sm font-black">
            <BookOpen className="h-4 w-4 text-slate" /> Courses
          </h2>
          {courses.length === 0 && (
            <p className="rounded-2xl bg-white p-5 text-sm text-muted shadow-xs dark:bg-dark-card">
              You are not enrolled in any course yet. Your teacher adds you using your institute email ({user.email}).
            </p>
          )}
          {courses.map((c) => {
            const list = assignments.filter((a) => a.courseId === c.id);
            return (
              <div key={c.id} className="rounded-2xl bg-white p-5 shadow-xs dark:bg-dark-card">
                <p className="text-xs font-bold text-muted">
                  {c.code}
                  {c.section ? ` · Section ${c.section}` : ""}
                </p>
                <p className="text-base font-black">{c.name}</p>
                <Link
                  href={`/student/materials/?course=${c.id}`}
                  className="mt-2 inline-flex items-center gap-2 text-sm font-bold text-slate underline dark:text-sky"
                >
                  <BookOpen className="h-4 w-4" /> Study materials
                </Link>
                <Link
                  href={`/student/forum/?course=${c.id}`}
                  className="ml-4 mt-2 inline-flex items-center gap-2 text-sm font-bold text-slate underline dark:text-sky"
                >
                  Discussion
                </Link>
                {list.length > 0 && (
                  <ul className="mt-3 space-y-1.5">
                    {list.map((a) => (
                      <li key={a.id}>
                        <Link
                          href={`/assignment/answer/?id=${a.id}`}
                          className="inline-flex items-center gap-2 text-sm font-bold text-slate underline"
                        >
                          <ClipboardList className="h-4 w-4" /> {a.title}
                          {a.dueAt && (
                            <span className="text-xs font-normal text-muted">
                              (due {new Date(a.dueAt).toLocaleDateString()})
                            </span>
                          )}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </section>
        <aside className="h-fit rounded-2xl bg-white p-5 text-sm shadow-xs dark:bg-dark-card">
          <h2 className="flex items-center gap-2 font-black">
            <QrCode className="h-4 w-4 text-slate" /> Live assessment in class
          </h2>
          <p className="mt-2 text-muted">
            When your teacher shows a question, scan the QR code on the screen with your phone camera. Each question
            has its own code. Stay in the app until you have answered; leaving it locks you out of the session.
          </p>
        </aside>
      </div>
    </AppShell>
  );
}
