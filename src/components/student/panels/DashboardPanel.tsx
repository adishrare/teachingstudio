"use client";

/** The first thing a student sees in a course: four figures and what needs doing next. */
import { useEffect, useState } from "react";
import { ArrowRight, CalendarCheck, ClipboardList, Target, Trophy } from "lucide-react";
import { PanelHeader } from "@/components/student/PanelHeader";
import { masteryLeaderboard, studentMastery, type Leaderboard, type StudentMasterySet } from "@/lib/mastery";
import { attendanceSummary, myAttendance, myTestResults, testPercent, timeLeft } from "@/lib/student-data";
import { getSupabaseClient } from "@/lib/supabase";
import { SupportNoticeCard } from "./SupportPanel";

interface Due {
  id: string;
  courseId: string;
  title: string;
  dueAt: string | null;
  state: string;
}

export function DashboardPanel({ courseId, onOpen }: { courseId: string; onOpen: (section: string) => void }) {
  const [att, setAtt] = useState<{ percent: number; held: number } | null>(null);
  const [avg, setAvg] = useState<{ percent: number; n: number } | null | undefined>(undefined);
  const [sets, setSets] = useState<StudentMasterySet[] | null>(null);
  const [board, setBoard] = useState<Leaderboard | null>(null);
  const [due, setDue] = useState<Due[] | null>(null);

  useEffect(() => {
    void myAttendance(courseId).then((r) => setAtt(attendanceSummary(r))).catch(() => setAtt({ percent: 0, held: 0 }));
    void myTestResults(courseId)
      .then((r) => {
        const p = r.map((t) => testPercent(t)).filter((x): x is number => x !== null);
        setAvg(p.length ? { percent: Math.round((p.reduce((a, b) => a + b, 0) * 10) / p.length) / 10, n: p.length } : null);
      })
      .catch(() => setAvg(null));
    void studentMastery(courseId).then(setSets).catch(() => setSets([]));
    void masteryLeaderboard(courseId).then(setBoard).catch(() => setBoard(null));
    const sb = getSupabaseClient();
    if (!sb) return setDue([]);
    void sb.rpc("my_assignments").then(({ data }) =>
      setDue(
        ((data as Due[] | null) ?? [])
          .filter((a) => a.courseId === courseId && a.state === "open" && a.dueAt && new Date(a.dueAt).getTime() > Date.now())
          .sort((a, b) => new Date(a.dueAt as string).getTime() - new Date(b.dueAt as string).getTime())
      )
    );
  }, [courseId]);

  const open = (sets ?? []).filter((s) => s.status === "not_started" || s.status === "in_progress");
  const me = board?.rows.find((r) => r.me);
  const tiles = [
    {
      key: "attendance",
      icon: CalendarCheck,
      label: "Attendance",
      value: att === null ? "…" : att.held === 0 ? "–" : `${att.percent}%`,
      note: att && att.held > 0 ? (att.percent < 75 ? "Below 75%" : `${att.held} classes`) : "No class recorded yet",
      warn: !!att && att.held > 0 && att.percent < 75,
    },
    {
      key: "tests",
      icon: Trophy,
      label: "Test average",
      value: avg === undefined ? "…" : avg ? `${avg.percent}%` : "–",
      note: avg ? `${avg.n} ${avg.n === 1 ? "test" : "tests"} marked` : "No marks yet",
      warn: false,
    },
    {
      key: "mastery",
      icon: Target,
      label: "Mastery checks",
      value: sets === null ? "…" : `${(sets ?? []).filter((s) => s.status === "passed" || s.status === "forced").length}/${(sets ?? []).length}`,
      note: me?.rank ? `You are #${me.rank} in the class` : open.length ? `${open.length} waiting for you` : "Nothing pending",
      warn: false,
    },
    {
      key: "assignments",
      icon: ClipboardList,
      label: "Assignments due",
      value: due === null ? "…" : String(due.length),
      note: due && due[0] ? `Next: ${timeLeft(due[0].dueAt)}` : "Nothing due",
      warn: false,
    },
  ];

  return (
    <div className="space-y-6">
      <PanelHeader title="Dashboard" note="Where you stand in this course, and what needs doing next." />
      <SupportNoticeCard courseId={courseId} onOpen={() => onOpen("support")} />
      <ul className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {tiles.map(({ key, icon: Icon, label, value, note, warn }) => (
          <li key={key}>
            <button type="button" onClick={() => onOpen(key)} className="group h-full w-full rounded-2xl border border-line bg-white p-4 text-left transition-colors hover:border-clay/60 hover:bg-sand/20 dark:bg-dark-card">
              <span className="flex items-center justify-between text-muted">
                <Icon className="h-4 w-4" aria-hidden />
                <ArrowRight className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
              </span>
              <span className="mt-3 block text-2xl font-black tabular-nums">{value}</span>
              <span className="block text-xs font-bold">{label}</span>
              <span className={`mt-0.5 block text-xs ${warn ? "font-bold text-rose" : "text-muted"}`}>{note}</span>
            </button>
          </li>
        ))}
      </ul>
      <section aria-label="Next up" className="rounded-2xl border border-line p-5">
        <h2 className="text-sm font-black">Next up</h2>
        {open.length === 0 && (due ?? []).length === 0 ? (
          <p className="mt-2 text-sm text-muted">You are up to date. New work appears here when your teacher releases it.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line text-sm">
            {open.map((s) => (
              <li key={s.id} className="flex items-center gap-3 py-2">
                <Target className="h-4 w-4 shrink-0 text-clay" aria-hidden />
                <span className="min-w-0 flex-1 truncate">Mastery check: <strong>{s.title}</strong></span>
                <button type="button" onClick={() => onOpen("mastery")} className="text-xs font-bold text-slate underline dark:text-sky">{s.status === "in_progress" ? "Continue" : "Start"}</button>
              </li>
            ))}
            {(due ?? []).slice(0, 5).map((a) => (
              <li key={a.id} className="flex items-center gap-3 py-2">
                <ClipboardList className="h-4 w-4 shrink-0 text-slate" aria-hidden />
                <span className="min-w-0 flex-1 truncate">Assignment: <strong>{a.title}</strong></span>
                <span className="text-xs font-bold text-clay">{timeLeft(a.dueAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
