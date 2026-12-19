"use client";

import { useMemo, useState } from "react";
import { BarChart3, BookOpen, CheckSquare, FlaskConical, Plus, Printer, ScanFace, Settings, Trash2 } from "lucide-react";
import { LabGroupsManager } from "@/components/course/LabGroupsManager";
import { courseLabGroups, groupStudents } from "@/lib/lab-groups";
import { SelfieAttendancePanel } from "@/components/course/SelfieAttendancePanel";
import { announceTrashed, moveToTrash } from "@/lib/trash";
import { labTopics, theoryTopics, withCoverage as coverageOf } from "@/lib/lab-syllabus";
import { materialCountByTopic } from "@/lib/materials";
import { preparedBy, printReport } from "@/components/reports/print";
import { NameMissingNote } from "@/components/reports/NameMissingNote";
import {
  cleanText,
  createId,
  type AttendanceEntry,
  type AttendanceSession,
  type Course,
  type SyllabusTopic,
  type WorkspaceState,
} from "@/lib/store";

export function AttendancePanel({
  course,
  state,
  onUpdateState,
}: {
  course: Course;
  state: WorkspaceState;
  onUpdateState: (next: WorkspaceState) => void;
}) {
  // Two pages: Attendance (theory, lab, selfie, reports) and Settings (lab groups).
  const [page, setPage] = useState<"attendance" | "settings">("attendance");
  const [tab, setTab] = useState<"theory" | "lab" | "selfie" | "reports">("theory");
  const [rollMode, setRollMode] = useState<"institute" | "university">("institute");
  const [reportView, setReportView] = useState<"visual" | "numeral">("visual");
  const [labGroupId, setLabGroupId] = useState("");
  const [reportScope, setReportScope] = useState("theory");

  // New attendance column inputs
  const today = new Date().toLocaleDateString("en-CA");
  const nowTime = new Date().toTimeString().slice(0, 5);
  const [newDate, setNewDate] = useState(today);
  const [newTime, setNewTime] = useState(() => slotTimeFor(course, today) ?? nowTime);
  const [newTopics, setNewTopics] = useState<string[]>([]);
  const [editTopicsOf, setEditTopicsOf] = useState<string | null>(null);

  // Any topic of the lesson plan can be chosen, with or without study material; the list shows whether material is available.
  const materialCounts = materialCountByTopic(state, course.id);
  const teachable = useMemo(() => theoryTopics(state, course.id), [state, course.id]);
  // Lab classes record the experiments done; they need no study material.
  const experiments = useMemo(() => labTopics(state, course.id), [state, course.id]);
  const topicTitle = (id: string) => state.topics.find((t) => t.id === id)?.title ?? "a removed topic";

  const allStudents = state.students.filter((s) => s.courseId === course.id);
  const labGroups = courseLabGroups(state, course.id);
  // What the grid and the reports show: theory classes for everyone, or one lab group's sessions for its students.
  const scopeId = tab === "lab" ? labGroupId || labGroups[0]?.id || "" : tab === "reports" && reportScope !== "theory" ? reportScope : "";
  const scopeGroup = labGroups.find((g) => g.id === scopeId);
  const isLab = tab === "lab" || (tab === "reports" && reportScope !== "theory");
  const courseStudents = isLab ? groupStudents(state, scopeGroup) : allStudents;
  const sessions = state.attendanceSessions
    .filter((s) => s.courseId === course.id && (isLab ? Boolean(scopeGroup) && s.labGroupLabel === scopeGroup!.name : !s.labGroupLabel))
    .sort((a, b) => `${a.sessionDate} ${a.sessionTime}`.localeCompare(`${b.sessionDate} ${b.sessionTime}`));

  function getEntry(sessionId: string, studentId: string): AttendanceEntry | undefined {
    return state.attendanceEntries.find(
      (e) => e.sessionId === sessionId && e.studentId === studentId
    );
  }

  /** Save sessions and keep each topic's "actual date covered" in step with them (3.11). */
  function withCoverage(next: WorkspaceState): WorkspaceState {
    return coverageOf(next, course.id);
  }

  function setSessionTopics(sessionId: string, topicIds: string[]) {
    onUpdateState(withCoverage({ ...state, attendanceSessions: state.attendanceSessions.map((x) => (x.id === sessionId ? { ...x, topicIds } : x)) }));
  }

  function handleAddSession() {
    if (isLab && !scopeGroup) return;
    const newSess: AttendanceSession = {
      id: createId(),
      courseId: course.id,
      sessionDate: newDate || today,
      sessionTime: newTime || nowTime,
      labGroupLabel: isLab ? scopeGroup?.name : undefined,
      ...(newTopics.length ? { topicIds: newTopics } : {}),
    };
    const newEntries: AttendanceEntry[] = courseStudents.map((st) => ({
      id: createId(),
      sessionId: newSess.id,
      studentId: st.id,
      present: false,
      remark: "",
      remarkVisibleToStudent: false,
      remarkSource: "user",
    }));
    onUpdateState(
      withCoverage({
        ...state,
        attendanceSessions: [...state.attendanceSessions, newSess],
        attendanceEntries: [...state.attendanceEntries, ...newEntries],
      })
    );
    setNewTopics([]);
  }

  function upsertEntry(
    sessionId: string,
    studentId: string,
    patch: Partial<Pick<AttendanceEntry, "present" | "remark" | "remarkVisibleToStudent">>
  ) {
    const existing = getEntry(sessionId, studentId);
    if (existing) {
      onUpdateState({
        ...state,
        attendanceEntries: state.attendanceEntries.map((e) =>
          e.id === existing.id ? { ...e, ...patch } : e
        ),
      });
    } else {
      onUpdateState({
        ...state,
        attendanceEntries: [
          ...state.attendanceEntries,
          {
            id: createId(),
            sessionId,
            studentId,
            present: patch.present ?? false,
            remark: patch.remark ?? "",
            remarkVisibleToStudent: patch.remarkVisibleToStudent ?? false,
            remarkSource: "user",
          },
        ],
      });
    }
  }

  /** Move one class day, with its marks and remarks, to the Trash; coverage dates are recalculated (3.11). */
  function handleDeleteSession(s: AttendanceSession) {
    const { state: next, item } = moveToTrash(state, {
      kind: "attendance_day",
      label: `Class on ${fmtShort(s.sessionDate)} at ${s.sessionTime}${s.labGroupLabel ? ` (${s.labGroupLabel})` : ""}`,
      courseId: course.id,
      take: {
        attendanceSessions: (x: AttendanceSession) => x.id === s.id,
        attendanceEntries: (e: AttendanceEntry) => e.sessionId === s.id,
      },
    });
    onUpdateState(withCoverage(next));
    if (editTopicsOf === s.id) setEditTopicsOf(null);
    announceTrashed(item);
  }

  function handleMarkAllPresent(sessionId: string, markPresent: boolean) {
    const updated = [...state.attendanceEntries];
    for (const st of courseStudents) {
      const idx = updated.findIndex((e) => e.sessionId === sessionId && e.studentId === st.id);
      if (idx >= 0) {
        updated[idx] = { ...updated[idx]!, present: markPresent };
      } else {
        updated.push({
          id: createId(),
          sessionId,
          studentId: st.id,
          present: markPresent,
          remark: "",
          remarkVisibleToStudent: false,
          remarkSource: "user",
        });
      }
    }
    onUpdateState({ ...state, attendanceEntries: updated });
  }

  // Reports calculations
  const totalSlots = sessions.length * courseStudents.length;
  const totalPresent = sessions.reduce(
    (sum, s) =>
      sum +
      courseStudents.filter((st) => getEntry(s.id, st.id)?.present).length,
    0
  );
  const classAvgPct = totalSlots > 0 ? Math.round((totalPresent / totalSlots) * 100) : 0;
  const totalRemarks = state.attendanceEntries.filter(
    (e) => sessions.some((s) => s.id === e.sessionId) && e.remark.trim().length > 0
  ).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black">{page === "settings" ? "Attendance Settings" : "Attendance Records"}</h1>
          <p className="text-xs text-muted">
            Mark daily or multi-session attendance, record student remarks, and export attendance reports.
          </p>
        </div>

        <div role="tablist" aria-label="Attendance pages" className="flex rounded-xl bg-mist p-1 text-xs font-bold dark:bg-dark-bg">
          {([["attendance", "Attendance", CheckSquare], ["settings", "Settings", Settings]] as const).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={page === id}
              onClick={() => setPage(id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 ${page === id ? "bg-white text-ink shadow-2xs dark:bg-dark-card dark:text-dark-text" : "text-muted"}`}
            >
              <Icon className="h-3.5 w-3.5" /> {label}
            </button>
          ))}
        </div>
      </div>

      {page === "settings" ? (
        <div className="space-y-3">
          <p className="text-xs text-muted">
            Divide the students into lab groups here. Lab Attendance, Continuous Assessment and every other place that needs the groups use these.
          </p>
          <LabGroupsManager course={course} state={state} onUpdateState={onUpdateState} />
        </div>
      ) : (
        <>
      <div role="tablist" aria-label="Kinds of attendance" className="flex w-fit flex-wrap rounded-xl bg-mist p-1 text-xs font-bold dark:bg-dark-bg">
        {([["theory", "Theory Attendance", CheckSquare], ["lab", "Lab Attendance", FlaskConical], ["selfie", "Selfie", ScanFace], ["reports", "Reports", BarChart3]] as const).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => {
              setTab(id);
              setNewTopics([]);
              setEditTopicsOf(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 ${tab === id ? "bg-white text-ink shadow-2xs dark:bg-dark-card dark:text-dark-text" : "text-muted"}`}
          >
            <Icon className="h-3.5 w-3.5" /> {label}
          </button>
        ))}
      </div>

      {tab === "selfie" ? (
        <SelfieAttendancePanel course={course} state={state} onUpdateState={onUpdateState} />
      ) : tab === "theory" || tab === "lab" ? (
        tab === "lab" && !scopeGroup ? (
          <div className="rounded-xl border border-dashed border-mist p-6 text-center text-xs text-muted">
            <p className="font-bold text-ink dark:text-dark-text">No lab groups yet.</p>
            <p className="mt-1">Divide the students into groups in Settings; lab attendance is taken for one group at a time.</p>
            <button type="button" onClick={() => setPage("settings")} className="mt-3 rounded-lg bg-slate px-3 py-1.5 font-bold text-white">
              Go to Settings
            </button>
          </div>
        ) : (
        <div className="space-y-4">
          {/* Controls bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-mist/60 p-3 dark:bg-dark-bg">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setRollMode((m) => (m === "institute" ? "university" : "institute"))}
                className="rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-ink shadow-2xs dark:bg-dark-card dark:text-dark-text"
              >
                Showing: {rollMode === "institute" ? "Institute Roll No" : "University Roll No"}
              </button>

              {tab === "lab" && labGroups.length > 0 && (
                <select aria-label="Lab group" value={scopeId} onChange={(e) => setLabGroupId(e.target.value)} className="rounded-lg bg-white px-3 py-1.5 text-xs font-bold dark:bg-dark-card">
                  {labGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({g.studentIds.length} students{g.labDay ? ` · ${g.labDay} ${g.labTime ?? ""}` : ""})
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                aria-label="Class date"
                value={newDate}
                onChange={(e) => {
                  setNewDate(e.target.value);
                  const slot = slotTimeFor(course, e.target.value);
                  if (slot) setNewTime(slot);
                }}
                className="rounded-lg bg-white px-2.5 py-1.5 text-xs dark:bg-dark-card"
              />
              <input
                type="time"
                aria-label="Class time"
                value={newTime}
                onChange={(e) => setNewTime(e.target.value)}
                className="rounded-lg bg-white px-2.5 py-1.5 text-xs dark:bg-dark-card"
              />
              <TopicPicker label={isLab ? "Experiments done" : "Topics taught"} lab={isLab} options={isLab ? experiments : teachable} counts={isLab ? undefined : materialCounts} value={newTopics} onChange={setNewTopics} />
              <button
                type="button"
                onClick={handleAddSession}
                className="inline-flex items-center gap-1 rounded-lg bg-slate px-3 py-1.5 text-xs font-bold text-white"
              >
                <Plus className="h-3.5 w-3.5" /> Add Class Column
              </button>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-mist dark:border-dark-bg">
            <table className="w-full text-left text-xs">
              <thead className="bg-mist text-[11px] uppercase text-muted dark:bg-dark-bg">
                <tr>
                  <th className="px-3 py-2.5 sticky left-0 bg-mist dark:bg-dark-bg">
                    {rollMode === "institute" ? "Institute Roll" : "University Roll"} &amp; Name
                  </th>
                  {sessions.map((s) => {
                    const allPresent =
                      courseStudents.length > 0 &&
                      courseStudents.every((st) => getEntry(s.id, st.id)?.present);
                    return (
                      <th key={s.id} scope="col" className="min-w-[132px] px-3 py-2 align-top normal-case">
                        <label className="mb-1 inline-flex cursor-pointer items-center gap-1.5 text-[10px] font-bold text-slate">
                          <input
                            type="checkbox"
                            role="switch"
                            checked={allPresent}
                            onChange={() => handleMarkAllPresent(s.id, !allPresent)}
                            aria-label={`All present on ${s.sessionDate} at ${s.sessionTime}`}
                            className="peer sr-only"
                          />
                          <span aria-hidden="true" className="relative h-3.5 w-6 rounded-full bg-stone transition-colors peer-checked:bg-slate after:absolute after:left-0.5 after:top-0.5 after:h-2.5 after:w-2.5 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-2.5" />
                          All present
                        </label>
                        <div className="flex items-center justify-between gap-1">
                          <p className="text-[11px] font-bold text-ink dark:text-dark-text">
                            {fmtShort(s.sessionDate)} · {s.sessionTime}
                          </p>
                          <button
                            type="button"
                            data-print-hide
                            onClick={() => handleDeleteSession(s)}
                            aria-label={`Delete class on ${s.sessionDate} at ${s.sessionTime}`}
                            title="Move this class day to the Trash"
                            className="rounded p-0.5 text-muted hover:bg-white hover:text-rose dark:hover:bg-dark-card"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          {(s.topicIds ?? []).map((id) => (
                            <span key={id} className="max-w-[9rem] truncate rounded bg-sky-tint px-1.5 py-0.5 text-[10px] font-semibold text-ink" title={topicTitle(id)}>
                              {topicTitle(id)}
                            </span>
                          ))}
                          <button
                            type="button"
                            onClick={() => setEditTopicsOf(editTopicsOf === s.id ? null : s.id)}
                            aria-label={`Topics taught on ${s.sessionDate} at ${s.sessionTime}`}
                            className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[10px] font-semibold text-muted hover:bg-white hover:text-ink dark:hover:bg-dark-card"
                          >
                            <BookOpen className="h-3 w-3" /> {s.topicIds?.length ? "Edit" : "Topics"}
                          </button>
                        </div>
                        {editTopicsOf === s.id && (
                          <div className="mt-1">
                            <TopicList lab={isLab} options={isLab ? experiments : teachable} counts={isLab ? undefined : materialCounts} value={s.topicIds ?? []} onChange={(ids) => setSessionTopics(s.id, ids)} />
                          </div>
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-mist dark:divide-dark-bg">
                {courseStudents.map((st) => (
                  <tr key={st.id}>
                    <td className="px-3 py-2.5 sticky left-0 bg-white dark:bg-dark-card">
                      <p className="font-bold">{st.name}</p>
                      <p className="text-[11px] text-muted">
                        {rollMode === "institute" ? st.instituteRollNo : st.universityRollNo}
                      </p>
                    </td>
                    {sessions.map((s) => {
                      const entry = getEntry(s.id, st.id);
                      const present = entry?.present ?? false;
                      return (
                        <td key={s.id} className="px-3 py-2.5 align-top space-y-1.5">
                          <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                            <input
                              type="checkbox"
                              checked={present}
                              onChange={(e) => upsertEntry(s.id, st.id, { present: e.target.checked })}
                              className="rounded"
                            />
                            <span className={present ? "text-deep-sage" : "text-muted"}>
                              {present ? "Present" : "Absent"}
                            </span>
                          </label>
                          <input
                            type="text"
                            placeholder="Remark (optional)"
                            value={entry?.remark ?? ""}
                            onChange={(e) =>
                              upsertEntry(s.id, st.id, { remark: cleanText(e.target.value) })
                            }
                            className="w-full rounded-md border border-mist bg-mist/30 px-2 py-1 text-[11px] dark:border-dark-bg dark:bg-dark-bg"
                          />
                          {entry?.remark && (
                            <label className="flex items-center gap-1.5 text-[10px] text-muted">
                              <input
                                type="checkbox"
                                checked={entry.remarkVisibleToStudent}
                                onChange={(e) =>
                                  upsertEntry(s.id, st.id, { remarkVisibleToStudent: e.target.checked })
                                }
                              />
                              Visible to student ({entry.remarkSource})
                            </label>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        )
      ) : (
        <div id="attendance-report" className="space-y-6">
          {/* Class Report */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold">Class &amp; Individual Attendance Reports{scopeGroup ? ` — ${scopeGroup.name}` : " — Theory"}</h2>
            <div className="flex items-center gap-2" data-print-hide>
              {labGroups.length > 0 && (
                <select aria-label="Report for" value={reportScope} onChange={(e) => setReportScope(e.target.value)} className="rounded-xl bg-mist px-3 py-1.5 text-xs font-bold dark:bg-dark-bg">
                  <option value="theory">Theory attendance</option>
                  {labGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      Lab: {g.name}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                onClick={() => setReportView((v) => (v === "visual" ? "numeral" : "visual"))}
                className="rounded-xl bg-mist px-3 py-1.5 text-xs font-bold text-ink dark:bg-dark-bg dark:text-dark-text"
              >
                View: {reportView === "visual" ? "Visual Bars" : "Numerals"}
              </button>
              <button
                type="button"
                onClick={() => printReport("attendance-report", { title: "Attendance report", subtitle: `${course.code} · ${course.name}`, preparedBy: preparedBy(state.profile) })}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate px-3.5 py-1.5 text-xs font-bold text-white"
              >
                <Printer className="h-3.5 w-3.5" /> Export / Print PDF
              </button>
            </div>
          </div>
          <div data-print-hide>
            <NameMissingNote profile={state.profile} />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-xl bg-sage-tint p-4 dark:bg-dark-bg">
              <p className="text-xs font-bold text-muted">Class Average Attendance</p>
              <p className="mt-1 text-2xl font-black text-deep-sage">{classAvgPct}%</p>
            </div>
            <div className="rounded-xl bg-sky-tint p-4 dark:bg-dark-bg">
              <p className="text-xs font-bold text-muted">Classes Recorded</p>
              <p className="mt-1 text-2xl font-black text-sky">{sessions.length}</p>
            </div>
            <div className="rounded-xl bg-peach-tint p-4 dark:bg-dark-bg">
              <p className="text-xs font-bold text-muted">Recorded Remarks</p>
              <p className="mt-1 text-2xl font-black text-sky">{totalRemarks}</p>
            </div>
          </div>

          {/* Individual Report */}
          <div className="overflow-x-auto rounded-xl border border-mist dark:border-dark-bg">
            <table className="w-full text-left text-xs">
              <thead className="bg-mist text-[11px] uppercase text-muted dark:bg-dark-bg">
                <tr>
                  <th className="px-3 py-2.5">Student</th>
                  <th className="px-3 py-2.5">Present / Total</th>
                  <th className="px-3 py-2.5">Attendance %</th>
                  <th className="px-3 py-2.5">Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-mist dark:divide-dark-bg">
                {courseStudents.map((st) => {
                  const presentCount = sessions.filter((s) => getEntry(s.id, st.id)?.present).length;
                  const pct = sessions.length > 0 ? Math.round((presentCount / sessions.length) * 100) : 0;
                  const remarks = sessions
                    .map((s) => getEntry(s.id, st.id)?.remark)
                    .filter((r): r is string => Boolean(r && r.trim()));
                  return (
                    <tr key={st.id}>
                      <td className="px-3 py-2.5 font-bold">
                        {st.name}
                        <span className="block text-[11px] font-normal text-muted">{st.instituteRollNo}</span>
                      </td>
                      <td className="px-3 py-2.5">
                        {presentCount} / {sessions.length}
                      </td>
                      <td className="px-3 py-2.5 min-w-[160px]">
                        {reportView === "visual" ? (
                          <div className="flex items-center gap-2">
                            <div className="h-2.5 flex-1 rounded-full bg-mist dark:bg-dark-bg overflow-hidden">
                              <div
                                className={`h-full rounded-full ${pct >= 75 ? "bg-sage" : "bg-peach"}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className="font-bold">{pct}%</span>
                          </div>
                        ) : (
                          <span className="font-bold">{pct}% present ({100 - pct}% absent)</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-muted">
                        {remarks.length > 0 ? remarks.join("; ") : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The start time of the course's class on that date (the first slot of the day), if any. */
export function slotTimeFor(course: Course, date: string): string | null {
  const d = new Date(`${date}T00:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  const slots = course.weeklySchedule.filter((s) => s.day === DAYS[d.getDay()]).sort((a, b) => a.startTime.localeCompare(b.startTime));
  return slots[0]?.startTime ?? null;
}

const fmtShort = (iso: string) => {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
};

/** Checkboxes of the topics; for theory classes each shows whether study material is available. */
function TopicList({ options, value, onChange, lab, counts }: { options: SyllabusTopic[]; value: string[]; onChange: (ids: string[]) => void; lab?: boolean; counts?: Record<string, number> }) {
  if (!options.length && lab) {
    return <p className="max-w-[16rem] p-2 text-[11px] font-normal text-muted">Add the experiments in Syllabus → Laboratory syllabus first; the experiments done in this class are chosen from them.</p>;
  }
  if (!options.length) {
    return <p className="max-w-[16rem] p-2 text-[11px] font-normal text-muted">Add the syllabus topics first (Course Overview → Syllabus); the lesson plan is made from them.</p>;
  }
  return (
    <ul className="max-h-56 min-w-[14rem] space-y-1 overflow-auto rounded-lg border border-line bg-white p-2 text-left text-[11px] font-normal normal-case shadow-lg dark:bg-dark-card">
      {options.map((t) => (
        <li key={t.id}>
          <label className="flex cursor-pointer items-start gap-2 text-ink dark:text-dark-text">
            <input type="checkbox" className="mt-0.5" checked={value.includes(t.id)} onChange={(e) => onChange(e.target.checked ? [...value, t.id] : value.filter((x) => x !== t.id))} />
            <span>
              {t.title}
              <span className="block text-[10px] text-muted">
                {t.moduleName} · {Math.max(1, t.lectureHours)} {lab ? (Math.max(1, t.lectureHours) === 1 ? "class" : "classes") : "h"}
                {counts && <> · <span className={(counts[t.id] ?? 0) > 0 ? "font-semibold text-deep-sage" : ""}>{(counts[t.id] ?? 0) > 0 ? "Study material available" : "Study material not available"}</span></>}
              </span>
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}

function TopicPicker({ label, options, value, onChange, lab, counts }: { label: string; options: SyllabusTopic[]; value: string[]; onChange: (ids: string[]) => void; lab?: boolean; counts?: Record<string, number> }) {
  return (
    <details className="relative">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-xs font-semibold dark:bg-dark-card">
        <BookOpen className="h-3.5 w-3.5" /> {value.length ? `${label}: ${value.length}` : label}
      </summary>
      <div className="absolute right-0 z-20 mt-1">
        <TopicList options={options} value={value} onChange={onChange} lab={lab} counts={counts} />
      </div>
    </details>
  );
}
