"use client";

/** Admin console: the institute's academic calendar. Upload, check, publish; every teacher is then asked to review their lesson plans. */
import { useCallback, useEffect, useState } from "react";
import { calendarOverview, withdrawCalendar, type SavedCalendar } from "@/lib/calendar-api";
import { CalendarUpload } from "@/components/course/CalendarUpload";
import { Empty } from "./ui";

const KIND: Record<string, string> = { holiday: "Holiday", no_class: "No classes", exam: "Exam", semester_start: "Semester starts", last_teaching_day: "Last teaching day", event: "Event" };

export function CalendarSection({ institute }: { institute: boolean }) {
  const [cal, setCal] = useState<SavedCalendar | null | undefined>(undefined);
  const load = useCallback(async () => setCal((await calendarOverview()).find((c) => c.scope === "institute") ?? null), []);
  useEffect(() => { void load(); }, [load]);
  if (!institute) return <Empty>Only the institute administrator can publish the academic calendar.</Empty>;
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-bold">Academic calendar</h2>
        <p className="mt-1 max-w-2xl text-sm text-muted">Upload the institute&apos;s academic calendar. The system reads the dates (from the file&apos;s text, by OCR, or with AI looking at the pages, whichever suits the file), you check them, then publish. Every teacher then sees a note asking them to review their lesson plan; nothing in a teacher&apos;s plan changes until the teacher accepts. A calendar holds dates only, no student information.</p>
      </div>
      {cal === undefined ? <p className="text-sm text-muted">Loading…</p> : cal ? (
        <div className="space-y-2 rounded-xl border border-line p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p><b>{cal.title}</b> · {cal.events.length} dates · published {new Date(cal.createdAt).toLocaleDateString("en-IN")}</p>
            <button type="button" onClick={async () => { if (confirm("Withdraw this calendar? Teachers keep their lesson plans but no longer see it.") && (await withdrawCalendar(cal.id))) void load(); }} className="rounded-lg border border-line px-3 py-1.5 text-xs font-bold">Withdraw</button>
          </div>
          <div className="max-h-72 overflow-auto rounded-lg border border-line">
            <table className="w-full text-left text-xs"><thead className="bg-mist text-muted"><tr><th className="px-2 py-1.5">Date</th><th className="px-2 py-1.5">What</th><th className="px-2 py-1.5">Title</th></tr></thead>
              <tbody className="divide-y divide-line">{cal.events.map((e, i) => <tr key={i}><td className="px-2 py-1.5">{e.from === e.to ? e.from : `${e.from} to ${e.to}`}</td><td className="px-2 py-1.5">{KIND[e.kind] ?? e.kind}{e.noTeaching ? " (no teaching)" : ""}</td><td className="px-2 py-1.5">{e.title}</td></tr>)}</tbody></table>
          </div>
        </div>
      ) : <p className="text-sm text-muted">No institute calendar is published yet.</p>}
      <div className="rounded-xl border border-line p-4">
        <h3 className="mb-2 text-sm font-bold">{cal ? "Publish a new calendar (replaces the one above)" : "Upload the calendar"}</h3>
        <CalendarUpload scope="institute" onSaved={() => void load()} />
      </div>
    </div>
  );
}
