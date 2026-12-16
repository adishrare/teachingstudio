"use client";

/**
 * The academic calendar and the course completion objective, for one course. The teacher sets when the syllabus should be finished (and optional
 * module milestones); the plan is checked against the calendar's closed days and proposed again; nothing changes until the teacher accepts it.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { calendarOverview, getObjective, markCalendarReviewed, saveObjective, withdrawCalendar, type SavedCalendar } from "@/lib/calendar-api";
import { mergeCalendars, replan, type Objective } from "@/lib/plan-calendar";
import { theoryTopics } from "@/lib/lab-syllabus";
import type { Course, WorkspaceState } from "@/lib/store";
import { CalendarUpload } from "./CalendarUpload";
import { fmtDay } from "./LessonPlanPanel";

export function CalendarPlanPanel({ course, state, onUpdateState }: { course: Course; state: WorkspaceState; onUpdateState: (next: WorkspaceState) => void }) {
  const [cals, setCals] = useState<SavedCalendar[] | null>(null);
  const [obj, setObj] = useState<Objective>({ revisionDays: 7, milestones: [] });
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [upload, setUpload] = useState(false);
  const [proposal, setProposal] = useState<ReturnType<typeof replan> | null>(null);
  const [msg, setMsg] = useState("");
  const semester = state.semesters.find((s) => s.id === course.semesterId);
  const topics = useMemo(() => theoryTopics(state, course.id), [state, course.id]);
  const modules = useMemo(() => [...new Set(topics.map((t) => t.moduleName).filter(Boolean))], [topics]);

  const load = useCallback(async () => {
    const [c, o] = await Promise.all([calendarOverview(), getObjective(course.id)]);
    setCals(c); if (o) setObj(o); setLoaded(true);
  }, [course.id]);
  useEffect(() => { void load(); }, [load]);

  const inst = cals?.find((c) => c.scope === "institute");
  const own = cals?.find((c) => c.scope === "teacher" && c.mine);
  const events = useMemo(() => mergeCalendars(inst?.events ?? [], own?.events ?? []), [inst, own]);
  const needsReview = inst && !inst.reviewed;

  function check() {
    const r = replan({ topics: state.topics.filter((t) => t.courseId === course.id && t.kind !== "lab"), schedule: course.weeklySchedule, start: semester?.commencementDate ?? "", events, objective: obj, today: new Date().toLocaleDateString("en-CA") });
    setProposal(r); setMsg("");
  }
  async function saveObj() {
    setMsg((await saveObjective(course.id, obj)) ? "Objective saved." : "The objective could not be saved.");
  }
  async function accept() {
    if (!proposal) return;
    const byId = new Map(proposal.topics.map((t) => [t.id, t]));
    onUpdateState({ ...state, topics: state.topics.map((t) => byId.get(t.id) ?? t) });
    await saveObjective(course.id, obj);
    if (inst) await markCalendarReviewed(inst.id);
    if (own) await markCalendarReviewed(own.id);
    setProposal(null); setMsg(`Lesson plan updated: ${proposal.changes.length} topic date${proposal.changes.length === 1 ? "" : "s"} changed.`);
    void load();
  }
  async function keep() {
    if (inst) await markCalendarReviewed(inst.id);
    setMsg("Marked as reviewed. Your lesson plan was left as it is."); void load();
  }
  const setMilestone = (i: number, patch: Partial<Objective["milestones"][number]>) => setObj((o) => ({ ...o, milestones: o.milestones.map((m, k) => (k === i ? { ...m, ...patch } : m)) }));
  const r = proposal?.report;

  return (
    <section className="space-y-3 rounded-xl border border-line bg-white p-4 text-sm dark:bg-dark-card" aria-label="Calendar and completion objective">
      {needsReview && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-butter-tint px-3 py-2 text-xs">
          <span><b>The institute published a new academic calendar</b> ({inst!.title}). Please check whether your lesson plan needs restructuring.</span>
          <span className="flex gap-2"><button type="button" onClick={() => { setOpen(true); check(); }} className="rounded-lg bg-slate px-3 py-1.5 font-bold text-white">Check my plan</button><button type="button" onClick={() => void keep()} className="rounded-lg border border-line px-3 py-1.5 font-bold">Keep my plan</button></span>
        </div>
      )}
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center justify-between text-left font-heading text-base font-bold">
        <span>Calendar and completion objective</span><span className="text-xs font-semibold text-muted">{open ? "Hide" : "Open"}</span>
      </button>
      {open && !loaded && <p className="text-xs text-muted">Loading…</p>}
      {open && loaded && (
        <div className="space-y-4">
          <div className="space-y-1 text-xs">
            <p className="font-bold">Calendars that apply to this course</p>
            {!cals?.length ? <p className="text-muted">None yet. Upload an academic calendar, or wait for the institute to publish one.</p> : cals.map((c) => (
              <p key={c.id}>{c.scope === "institute" ? "Institute" : "Yours"}: <b>{c.title}</b> · {c.events.length} dates{c.scope === "teacher" && c.mine && <button type="button" onClick={async () => { if (await withdrawCalendar(c.id)) void load(); }} className="ml-2 font-bold underline">Remove</button>}</p>
            ))}
            <button type="button" onClick={() => setUpload(!upload)} className="mt-1 rounded-lg border border-line px-3 py-1.5 font-bold">{upload ? "Close" : own ? "Replace my calendar" : "Upload my own calendar"}</button>
            <p className="text-muted">Your own calendar applies only to your courses and adds to the institute&apos;s.</p>
          </div>
          {upload && <CalendarUpload scope="teacher" onSaved={() => { setUpload(false); void load(); }} />}

          <div className="space-y-2 border-t border-line pt-3">
            <p className="text-xs font-bold">Completion objective</p>
            <div className="flex flex-wrap items-end gap-3 text-xs">
              <label className="font-bold">Finish the syllabus by
                <input type="date" value={obj.finishBy ?? ""} onChange={(e) => setObj({ ...obj, finishBy: e.target.value || undefined })} className="mt-1 block rounded-lg border border-line bg-white px-2 py-1.5 font-normal dark:bg-dark-bg" />
              </label>
              <label className="font-bold">Days kept for revision
                <input type="number" min={0} max={60} value={obj.revisionDays} onChange={(e) => setObj({ ...obj, revisionDays: Math.max(0, Math.min(60, Number(e.target.value) || 0)) })} className="mt-1 block w-20 rounded-lg border border-line bg-white px-2 py-1.5 font-normal dark:bg-dark-bg" />
              </label>
            </div>
            <p className="text-[11px] text-muted">With no finish date, the plan keeps the revision days free before the calendar&apos;s last teaching day. A finish date later than the last teaching day is cut back to it.</p>
            {obj.milestones.map((m, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 text-xs">
                <select aria-label={`Module, milestone ${i + 1}`} value={m.moduleName} onChange={(e) => setMilestone(i, { moduleName: e.target.value })} className="rounded-lg border border-line bg-white px-2 py-1.5 dark:bg-dark-bg"><option value="">Choose a module</option>{modules.map((x) => <option key={x}>{x}</option>)}</select>
                <span>done by</span>
                <input type="date" aria-label={`Date, milestone ${i + 1}`} value={m.by} onChange={(e) => setMilestone(i, { by: e.target.value })} className="rounded-lg border border-line bg-white px-2 py-1.5 dark:bg-dark-bg" />
                <button type="button" aria-label={`Remove milestone ${i + 1}`} onClick={() => setObj({ ...obj, milestones: obj.milestones.filter((_, k) => k !== i) })} className="font-bold text-rose">×</button>
              </div>
            ))}
            <div className="flex flex-wrap gap-2 text-xs">
              <button type="button" disabled={obj.milestones.length >= 12 || !modules.length} onClick={() => setObj({ ...obj, milestones: [...obj.milestones, { moduleName: "", by: "" }] })} className="rounded-lg border border-line px-3 py-1.5 font-bold disabled:opacity-50">Add a module milestone</button>
              <button type="button" onClick={() => void saveObj()} className="rounded-lg border border-line px-3 py-1.5 font-bold">Save objective</button>
              <button type="button" onClick={check} className="rounded-lg bg-slate px-3 py-1.5 font-bold text-white">Check my lesson plan</button>
            </div>
          </div>

          {proposal && r && (
            <div className="space-y-2 border-t border-line pt-3 text-xs">
              <p className={`rounded-lg px-3 py-2 font-bold ${r.onTime ? "bg-sage-tint text-deep-sage" : "bg-peach-tint"}`}>
                {r.onTime ? `On track: ${r.hoursToTeach} lecture hours left to teach${r.lastPlanned ? `, the last on ${fmtDay(r.lastPlanned)}` : ""}${r.deadline ? ` (finish by ${fmtDay(r.deadline)})` : ""}.` : `Not on track: ${r.hoursToTeach} lecture hours left to teach; ${r.hoursAvailable} fit${r.deadline ? ` before ${fmtDay(r.deadline)}` : ""}.`}
              </p>
              {r.notes.map((n, i) => <p key={i}>{n}</p>)}
              {r.milestones.length > 0 && <ul className="list-disc pl-5">{r.milestones.map((m, i) => <li key={i}>{m.moduleName}: planned {m.planned ? fmtDay(m.planned) : "—"}, due {fmtDay(m.by)} — <b>{m.ok ? "met" : "not met"}</b></li>)}</ul>}
              {proposal.changes.length === 0 ? <p className="text-muted">No topic dates would change.</p> : (
                <div className="overflow-x-auto rounded-lg border border-line">
                  <table className="w-full text-left"><thead className="bg-mist text-muted"><tr><th className="px-2 py-1.5">Topic</th><th className="px-2 py-1.5">Now</th><th className="px-2 py-1.5">Proposed</th></tr></thead>
                    <tbody className="divide-y divide-line">{proposal.changes.slice(0, 60).map((c) => <tr key={c.topicId}><td className="px-2 py-1.5">{c.title}</td><td className="px-2 py-1.5">{c.from ? fmtDay(c.from) : "—"}</td><td className="px-2 py-1.5 font-bold">{c.to ? fmtDay(c.to) : "—"}</td></tr>)}</tbody></table>
                </div>
              )}
              <div className="flex gap-2">
                <button type="button" onClick={() => void accept()} className="rounded-lg bg-slate px-3 py-1.5 font-bold text-white">Accept this plan</button>
                <button type="button" onClick={() => setProposal(null)} className="rounded-lg border border-line px-3 py-1.5 font-bold">Leave my plan as it is</button>
              </div>
              <p className="text-muted">Topics already taught keep their dates. Only the expected dates of topics still to teach change.</p>
            </div>
          )}
          {msg && <p role="status" className="text-xs font-bold">{msg}</p>}
        </div>
      )}
    </section>
  );
}
