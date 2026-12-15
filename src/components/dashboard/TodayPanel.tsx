"use client";

/** "Today" on the teacher's home screen (DP-1, DP-4). Each line opens the screen where the work is done. */
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { CalendarClock } from "lucide-react";
import { buildToday } from "@/lib/daily-planner";
import { forumBackend } from "@/lib/forum-backend";
import { buildIcs } from "@/lib/calendar-export";
import { saveBlob } from "@/lib/question-paper-export";
import type { WorkspaceState } from "@/lib/store";

const KIND_LABEL = { class: "Class", live: "Live", marking: "To mark", due: "Due soon", forum: "Forum" } as const;

export function TodayPanel({ state }: { state: WorkspaceState }) {
  const [forum, setForum] = useState<Record<string, number>>({});
  const courseIds = useMemo(() => state.courses.map((c) => c.id).join(","), [state.courses]);
  useEffect(() => {
    let off = false;
    const backend = forumBackend();
    void Promise.all(courseIds.split(",").filter(Boolean).map((id) => backend.stats(id).then((s) => [id, s.unanswered] as const).catch(() => [id, 0] as const))).then((rows) => {
      if (!off) setForum(Object.fromEntries(rows));
    });
    return () => { off = true; };
  }, [courseIds]);
  const items = useMemo(() => buildToday(state, new Date(), forum), [state, forum]);
  if (state.courses.length === 0) return null;
  return (
    <section aria-label="Today" data-testid="today-panel" className="mb-6 rounded-2xl bg-white p-5 shadow-xs dark:bg-dark-card">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-black"><CalendarClock className="h-4 w-4 text-slate" aria-hidden /> Today</h2>
        <button type="button" data-testid="ics-export" onClick={() => saveBlob("Wingfold Edu calendar.ics", new Blob([buildIcs(state)], { type: "text/calendar" }))} className="text-xs font-bold text-slate underline" title="A file for Google, Outlook or Apple Calendar: your weekly classes and deadlines">Add to my calendar (.ics)</button>
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-muted">Nothing needs you today: no classes, nothing waiting to be marked, nothing due soon.</p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {items.map((it, i) => (
            <li key={`${it.kind}-${i}`}>
              <Link href={`/course/?id=${encodeURIComponent(it.courseId)}&section=${it.section}`} className="flex flex-wrap items-center gap-3 py-2 hover:bg-sand/30">
                <span className="w-16 shrink-0 text-xs font-bold text-slate">{KIND_LABEL[it.kind]}</span>
                <span className="min-w-0 flex-1"><b>{it.title}</b><span className="ml-2 text-xs text-muted">{it.detail}</span></span>
                <span className="text-xs font-bold text-clay">{it.courseCode}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
