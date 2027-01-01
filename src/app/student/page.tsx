"use client";

/**
 * Student home (Section 4.1, first version): enrolled courses and released assignments.
 * Live assessments are joined by scanning the projector QR code in class.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { MasteryLeaderboard } from "@/components/mastery/MasteryLeaderboard";
import { useRouter } from "next/navigation";
import { ArrowRight, BookOpen, CalendarClock, ClipboardList, MessageSquare, QrCode, Target, Trophy } from "lucide-react";
import { ExitSurveyCard } from "@/components/student/ExitSurveyCard";
import { ConnectionCheck } from "@/components/ConnectionCheck";
import { StudentShell } from "@/components/student/StudentShell";
import { LoadErrorScreen, LoadingScreen } from "@/components/LoadStatus";
import { myMasteryNotices, type MasteryNotice } from "@/lib/mastery";
import { myTestResults, testPercent } from "@/lib/student-data";
import { BAND_STYLE, PROGRESS_LABELS, completionBand, completionPercent, partPercent, liveStateLabel, myCourseProgress, myLiveAssessments, timeLeft, type CourseProgress, type LiveAssessment } from "@/lib/student-data";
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
  const [live, setLive] = useState<LiveAssessment[]>([]);
  const [progress, setProgress] = useState<CourseProgress[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [classes, setClasses] = useState<{ courseId: string; startTime: string; endTime: string; room: string }[]>([]);
  const [latest, setLatest] = useState<{ courseId: string; name: string; obtained: number; fullMarks: number; date: string }[]>([]);
  const [replies, setReplies] = useState<{ postId: string; courseId: string; code: string; title: string; at: string; by: string }[]>([]);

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
      if (u.role === "collaborator") {
        router.push("/collaborator/");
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
      setLive(await myLiveAssessments().catch(() => []));
      setProgress(await myCourseProgress().catch(() => []));
      // ST-4: today's classes, the latest result of each course, and replies to my forum posts. Each is optional; a failure just hides it.
      const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date().getDay()];
      const schRes = await supabase.from("courses").select("id, weekly_schedule");
      const sch = schRes.error ? [] : (schRes.data ?? []);
      setClasses(
        (sch as { id: string; weekly_schedule: { day: string; startTime: string; endTime: string; room: string }[] | null }[])
          .flatMap((c) => (Array.isArray(c.weekly_schedule) ? c.weekly_schedule : []).filter((x) => x.day === day).map((x) => ({ courseId: c.id, startTime: x.startTime, endTime: x.endTime, room: x.room })))
          .sort((a, b) => a.startTime.localeCompare(b.startTime))
      );
      const res = await Promise.all(((c.data ?? []) as CourseRow[]).map((cr) => myTestResults(cr.id).then((t) => t.filter((x) => x.obtained !== null).sort((a, b) => b.date.localeCompare(a.date))[0]).then((t) => (t ? { courseId: cr.id, name: t.name, obtained: t.obtained as number, fullMarks: t.fullMarks, date: t.date } : null)).catch(() => null)));
      setLatest(res.filter((x): x is NonNullable<typeof x> => x !== null));
      const fr = await supabase.rpc("my_forum_replies");
      setReplies(Array.isArray(fr.data) ? (fr.data as typeof replies) : []);
    }
    void init();
  }, [router]);

  if (loadError) return <LoadErrorScreen message={loadError} />;
  if (!courses || !user) return <LoadingScreen />;

  return (
    <StudentShell title="Home" userName={user.fullName || user.email}>
      <div className="mb-3 flex justify-end">
        <Link href="/library/" className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate hover:underline dark:text-sky"><BookOpen className="h-4 w-4" aria-hidden /> My library</Link>
      </div>
      <ExitSurveyCard />
      {live.length > 0 && (
        <section aria-label="Live assessment" className="mb-6 space-y-2">
          {live.map((l) => (
            <div key={l.sessionId} className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate/40 bg-white px-4 py-3 shadow-xs hover:bg-sand/30 dark:bg-dark-card">
              <QrCode className="h-5 w-5 shrink-0 text-slate" aria-hidden />
              <span className="min-w-0 flex-1 text-sm">
                <strong>Live assessment: {l.code}</strong>
                <span className="block text-xs text-muted">{liveStateLabel(l.state)}</span>
              </span>
              <span className="text-xs font-bold text-slate">Scan the QR code</span>
            </div>
          ))}
          <ConnectionCheck compact />
        </section>
      )}
      {classes.length > 0 && (
        <section aria-label="Today's classes" className="mb-6 rounded-2xl bg-white p-5 shadow-xs dark:bg-dark-card">
          <h2 className="mb-2 flex items-center gap-2 text-sm font-black"><CalendarClock className="h-4 w-4 text-slate" /> Today&apos;s classes</h2>
          <ul className="space-y-1.5 text-sm">
            {classes.map((k, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2">
                <span className="font-bold tabular-nums">{k.startTime} to {k.endTime}</span>
                <Link href={`/student/course/?id=${k.courseId}`} className="font-bold text-slate underline dark:text-sky">{courses.find((c) => c.id === k.courseId)?.name ?? "Course"}</Link>
                {k.room && <span className="text-xs text-muted">Room {k.room}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {(latest.length > 0 || replies.length > 0) && (
        <section aria-label="Latest news" className="mb-6 grid gap-4 sm:grid-cols-2">
          {latest.length > 0 && (
            <div className="rounded-2xl bg-white p-5 shadow-xs dark:bg-dark-card">
              <h2 className="mb-2 flex items-center gap-2 text-sm font-black"><Trophy className="h-4 w-4 text-slate" /> Latest results</h2>
              <ul className="space-y-1.5 text-sm">
                {latest.map((r) => (
                  <li key={r.courseId}>
                    <Link href={`/student/course/?id=${r.courseId}`} className="font-bold text-slate underline dark:text-sky">{courses.find((c) => c.id === r.courseId)?.code}</Link>{" "}
                    {r.name}: <b>{r.obtained}/{r.fullMarks}</b>{testPercent({ obtained: r.obtained, fullMarks: r.fullMarks }) !== null && <span className="text-xs text-muted"> ({testPercent({ obtained: r.obtained, fullMarks: r.fullMarks })}%)</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {replies.length > 0 && (
            <div className="rounded-2xl bg-white p-5 shadow-xs dark:bg-dark-card">
              <h2 className="mb-2 flex items-center gap-2 text-sm font-black"><MessageSquare className="h-4 w-4 text-slate" /> Replies to your forum posts</h2>
              <ul className="space-y-1.5 text-sm">
                {replies.slice(0, 5).map((r, i) => (
                  <li key={i}>
                    <Link href={`/student/course/?id=${r.courseId}&section=forum`} className="font-bold text-slate underline dark:text-sky">{r.title}</Link>
                    <span className="text-xs text-muted"> · {r.code} · {r.by === "teacher" ? "your teacher replied" : r.by === "admin" ? "an administrator replied" : "a classmate replied"}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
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
      {(() => {
        const due = assignments.filter((a) => a.state === "open" && a.dueAt && new Date(a.dueAt).getTime() > Date.now()).sort((a, b) => new Date(a.dueAt as string).getTime() - new Date(b.dueAt as string).getTime()).slice(0, 5);
        return due.length > 0 ? (
          <section aria-label="Assignments due" className="mb-6 rounded-2xl bg-white p-5 shadow-xs dark:bg-dark-card">
            <h2 className="mb-2 flex items-center gap-2 text-sm font-black"><ClipboardList className="h-4 w-4 text-slate" /> Due soon</h2>
            <ul className="space-y-1.5 text-sm">
              {due.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-2">
                  <Link href={`/assignment/answer/?id=${a.id}`} className="font-bold text-slate underline dark:text-sky">{a.title}</Link>
                  <span className="text-xs text-muted">{courses.find((c) => c.id === a.courseId)?.code}</span>
                  <span className="ml-auto text-xs font-bold text-clay">{timeLeft(a.dueAt)}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null;
      })()}
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start lg:gap-6">
      <section aria-label="My courses" className="order-2 min-w-0 lg:col-start-1 lg:row-start-1">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-black">
          <BookOpen className="h-4 w-4 text-slate" /> My courses
        </h2>
        {courses.length === 0 && (
          <p className="rounded-2xl border border-line bg-white p-5 text-sm text-muted dark:bg-dark-card">
            You are not enrolled in any course yet. Your teacher adds you using your institute email ({user.email}).
          </p>
        )}
        <ul className="grid gap-4 sm:grid-cols-2">
          {courses.map((c) => {
            const list = assignments.filter((a) => a.courseId === c.id && a.state === "open" && a.dueAt && new Date(a.dueAt).getTime() > Date.now());
            const checks = notices.filter((n) => n.courseId === c.id).length;
            return (
              <li key={c.id}>
                <Link
                  href={`/student/course/?id=${c.id}`}
                  className="group flex h-full flex-col rounded-2xl border border-line bg-white p-5 shadow-xs transition-colors hover:border-clay/60 hover:bg-sand/20 dark:bg-dark-card"
                >
                  <span className="text-xs font-bold text-muted">
                    {c.code}
                    {c.section ? ` · Section ${c.section}` : ""}
                  </span>
                  <span className="mt-1 text-lg font-black leading-snug">{c.name}</span>
                  {(() => {
                    const pr = progress.find((x) => x.courseId === c.id);
                    const pct = pr ? completionPercent(pr) : null;
                    const rows = pr ? PROGRESS_LABELS.filter((l) => pr[l.key].total > 0) : [];
                    if (!pr || rows.length === 0)
                      return <span className="mt-3 block text-xs text-muted">Your teacher has not released any work yet.</span>;
                    return (
                      <span className="mt-3 block space-y-2">
                        {pct !== null && <ProgressBar label="Overall" percent={pct} name={`${c.code} completion`} strong />}
                        {rows.map((l) => {
                          const part = pr[l.key];
                          return (
                            <ProgressBar
                              key={l.key}
                              label={l.label}
                              percent={partPercent(part) ?? 0}
                              name={`${c.code} ${l.label}`}
                              detail={`${part.done}/${part.total}`}
                            />
                          );
                        })}
                      </span>
                    );
                  })()}
                  <span className="mt-3 flex flex-wrap gap-2 text-xs font-bold">
                    {list.length > 0 && <span className="rounded-full bg-sand/50 px-2.5 py-1">{list.length} {list.length === 1 ? "assignment" : "assignments"} due</span>}
                    {checks > 0 && <span className="rounded-full bg-sand/50 px-2.5 py-1">{checks} Mastery {checks === 1 ? "check" : "checks"}</span>}
                    
                  </span>
                  <span className="mt-auto inline-flex items-center gap-1.5 pt-4 text-sm font-bold text-slate dark:text-sky">
                    Open course <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
      {courses.length > 0 && (
        <aside aria-label="Leaderboard" className="order-1 mb-6 space-y-4 lg:col-start-2 lg:row-start-1 lg:sticky lg:top-4 lg:mb-0">
          {courses.map((c) => (
            <MasteryLeaderboard key={c.id} courseId={c.id} courseCode={c.code} compact />
          ))}
        </aside>
      )}
      </div>
      <p className="mt-6 flex items-start gap-2 text-xs text-muted">
        <QrCode className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        In a live assessment, scan the QR code your teacher shows on the screen. Stay in the app until you have answered.
      </p>
    </StudentShell>
  );
}

/** A labelled completion bar, coloured by band: over 80 green, 50 to 80 light green, 30 to under 50 light red, under 30 dark red. */
function ProgressBar({ label, percent, name, detail, strong }: { label: string; percent: number; name: string; detail?: string; strong?: boolean }) {
  const st = BAND_STYLE[completionBand(percent)];
  return (
    <span className="block">
      <span className={`flex items-baseline justify-between gap-2 ${strong ? "text-xs" : "text-[11px]"}`}>
        <span className={strong ? "font-bold" : "text-muted"}>{label}</span>
        <span className={`font-black tabular-nums ${st.text}`}>
          {detail && <span className="mr-1.5 font-medium text-muted">{detail}</span>}
          {percent}%{strong ? ` · ${st.word}` : ""}
        </span>
      </span>
      <span
        className={`mt-0.5 block overflow-hidden rounded-full bg-mist ${strong ? "h-2.5" : "h-1.5"}`}
        role="progressbar"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={name}
      >
        <span className={`block h-full rounded-full ${st.bar}`} style={{ width: `${percent}%` }} />
      </span>
    </span>
  );
}
