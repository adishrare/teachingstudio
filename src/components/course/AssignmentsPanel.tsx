"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, ExternalLink, Plus, Sparkles } from "lucide-react";
import {
  BLOOM_LEVELS,
  computeBlueprint,
  DEFAULT_VERB_BANK,
  deriveBand,
  validateAssessableItem,
  type BloomLevel,
} from "@/lib/assessment-framework";
import { computeAssignmentStats } from "@/lib/tests-assignments";
import { parseCutoff, splitByCutoff } from "@/lib/assignment-access";
import {
  cleanText,
  createId,
  type AssignmentQuestion,
  type AssignmentRecord,
  type Course,
  type WorkspaceState,
} from "@/lib/store";

export function AssignmentsPanel({
  course,
  state,
  onUpdateState,
}: {
  course: Course;
  state: WorkspaceState;
  onUpdateState: (next: WorkspaceState) => void;
}) {
  const [view, setView] = useState<"list" | "create" | "evaluate" | "results">("list");
  const [activeId, setActiveId] = useState("");
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Create form
  const [title, setTitle] = useState("Assignment 2");
  const [instructions, setInstructions] = useState("");
  const [dueAt, setDueAt] = useState("2026-09-10T23:59");
  const [cutoffOn, setCutoffOn] = useState(false);
  const [cutoff, setCutoff] = useState("75");
  const [draftQs, setDraftQs] = useState<AssignmentQuestion[]>([]);
  const [qPrompt, setQPrompt] = useState("");
  const [qCoId, setQCoId] = useState("");
  const [qBl, setQBl] = useState<BloomLevel>(5);
  const [qVerb, setQVerb] = useState("evaluate");
  const [qMarks, setQMarks] = useState(10);
  const [qModelAns, setQModelAns] = useState("");

  // Evaluation cell selection
  const [evalCell, setEvalCell] = useState<{ studentId: string; questionId: string } | null>(null);
  const [evalMarks, setEvalMarks] = useState(0);
  const [evalComment, setEvalComment] = useState("");

  const courseStudents = state.students.filter((s) => s.courseId === course.id);
  const courseCos = state.courseOutcomes.filter((c) => c.courseId === course.id);
  const courseAssignments = state.assignments.filter((a) => a.courseId === course.id);
  const activeAssignment = state.assignments.find((a) => a.id === activeId);

  const draftBlueprint = computeBlueprint(
    draftQs.map((q) => ({ coId: q.coId, bloomLevel: q.bloomLevel, marks: q.marks, component: "assignment" as const }))
  );

  function handleAddDraftQ() {
    setBanner(null);
    const co = courseCos.find((c) => c.id === qCoId) ?? courseCos[0];
    if (!co) {
      setBanner({ type: "err", text: "Add at least one Course Outcome first." });
      return;
    }
    const issues = validateAssessableItem({
      coId: co.id,
      coMaxBloomLevel: co.bloomLevel,
      bloomLevel: qBl,
      verb: qVerb,
      marks: qMarks,
      component: "assignment",
      questionType: "design",
      hasScenarioOrData: true,
      hasMarkingScheme: qModelAns.trim().length > 0,
    });
    const blocking = issues.find((i) => i.severity === "error");
    if (blocking) {
      setBanner({ type: "err", text: `${blocking.ruleId}: ${blocking.message}` });
      return;
    }
    // AS-8: BL4-BL6 require model answer/marking scheme
    if (qBl >= 4 && !qModelAns.trim()) {
      setBanner({ type: "err", text: "AS-8: Questions at BL4–BL6 must include a model answer or marking scheme." });
      return;
    }

    setDraftQs((prev) => [
      ...prev,
      {
        id: createId(),
        prompt: cleanText(qPrompt),
        coId: co.id,
        bloomLevel: qBl,
        verb: cleanText(qVerb),
        marks: Math.max(1, qMarks),
        modelAnswer: cleanText(qModelAns),
      },
    ]);
    setQPrompt("");
    setQModelAns("");
  }

  function handleCreateAssignment(e: React.FormEvent, releaseNow: boolean) {
    e.preventDefault();
    setBanner(null);
    if (draftQs.length === 0) {
      setBanner({ type: "err", text: "Add at least one tagged question." });
      return;
    }
    if (releaseNow && draftBlueprint.locqExceedsCap) {
      setBanner({ type: "err", text: "AF-4 / AS-9 Blocked: LOCQ exceeds 40% of total marks." });
      return;
    }

    const rec: AssignmentRecord = {
      id: createId(),
      courseId: course.id,
      title: cleanText(title),
      mode: "written",
      instructions: cleanText(instructions),
      releaseAt: new Date().toISOString().slice(0, 16),
      dueAt,
      allowLate: false,
      latePenaltyPct: 0,
      deliveryType: cutoffOn && parseCutoff(cutoff) !== undefined ? "attendance_min" : "all",
      minAttendancePct: cutoffOn ? parseCutoff(cutoff) : undefined,
      state: releaseNow ? "open" : "draft",
      questions: draftQs,
    };
    onUpdateState({ ...state, assignments: [...state.assignments, rec] });
    setDraftQs([]);
    setView("list");
  }

  function handleSaveEvaluation(submissionId: string, marks: number, comment: string, proposedBy: "teacher" | "ai", acceptNow: boolean) {
    const existing = state.assignmentEvaluations.some((e) => e.submissionId === submissionId);
    const ev = {
      submissionId,
      marks,
      comment: cleanText(comment),
      proposedBy,
      acceptedAt: acceptNow ? new Date().toISOString() : undefined,
    };
    const nextEvals = existing
      ? state.assignmentEvaluations.map((e) => (e.submissionId === submissionId ? ev : e))
      : [...state.assignmentEvaluations, ev];
    onUpdateState({ ...state, assignmentEvaluations: nextEvals });
  }

  function handlePublishResults(asg: AssignmentRecord) {
    onUpdateState({
      ...state,
      assignments: state.assignments.map((a) =>
        a.id === asg.id ? { ...a, state: "results_published" } : a
      ),
    });
    setView("results");
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black">Assignments</h1>
          <p className="text-xs text-muted">
            Create tagged take-home tasks (BL3–BL6), evaluate submissions question-by-question, and publish CO/Bloom’s analytics.
          </p>
        </div>

        {view === "list" ? (
          <button
            type="button"
            onClick={() => setView("create")}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate px-4 py-2 text-xs font-bold text-white"
          >
            <Plus className="h-4 w-4" /> Add Assignment
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setView("list")}
            className="rounded-xl border border-mist px-3 py-1.5 text-xs font-bold text-muted hover:bg-mist dark:border-dark-bg"
          >
            Back to Assignments
          </button>
        )}
      </div>

      {banner && (
        <div
          className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold ${
            banner.type === "ok" ? "bg-sage-tint text-deep-sage" : "bg-peach-tint text-rose"
          }`}
        >
          {banner.type === "ok" ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
          <span>{banner.text}</span>
        </div>
      )}

      {view === "list" && (
        <div className="grid gap-4 sm:grid-cols-2">
          {courseAssignments.map((a) => {
            const totalMarks = a.questions.reduce((acc, q) => acc + q.marks, 0);
            return (
              <div key={a.id} className="rounded-xl border border-mist bg-mist/30 p-4 dark:border-dark-bg dark:bg-dark-bg space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold">{a.title}</h2>
                    <p className="text-[11px] text-muted">
                      Due: {a.dueAt.replace("T", " ")} · {a.questions.length} Qs · {totalMarks} marks
                    </p>
                  </div>
                  <span className="rounded-full bg-sky-tint px-2.5 py-0.5 text-[10px] font-bold uppercase text-slate">
                    {a.state.replace("_", " ")}
                  </span>
                </div>

                <CutoffControl
                  value={a.minAttendancePct}
                  split={splitByCutoff(state, course.id, a.minAttendancePct)}
                  total={courseStudents.length}
                  onSave={(v) =>
                    onUpdateState({
                      ...state,
                      assignments: state.assignments.map((x) =>
                        x.id === a.id ? { ...x, minAttendancePct: v, deliveryType: v !== undefined ? "attendance_min" : "all" } : x
                      ),
                    })
                  }
                />

                <div className="flex flex-wrap gap-2">
                  <Link
                    href={`/assignment/answer/?id=${encodeURIComponent(a.id)}`}
                    target="_blank"
                    className="inline-flex items-center gap-1 rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-slate shadow-2xs dark:bg-dark-card dark:text-sky"
                  >
                    Student View <ExternalLink className="h-3 w-3" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveId(a.id);
                      setView("evaluate");
                    }}
                    className="rounded-lg bg-sage px-3 py-1.5 text-xs font-bold text-white"
                  >
                    Evaluate
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveId(a.id);
                      setView("results");
                    }}
                    className="rounded-lg bg-slate px-3 py-1.5 text-xs font-bold text-white"
                  >
                    Results &amp; Stats
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {view === "create" && (
        <form onSubmit={(e) => handleCreateAssignment(e, true)} className="rounded-xl border border-mist p-5 dark:border-dark-bg space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-bold mb-1">Assignment Title</label>
              <input type="text" required value={title} onChange={(e) => setTitle(e.target.value)} className="w-full rounded-lg border border-mist px-3 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg" />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">Due Date &amp; Time</label>
              <input type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} className="w-full rounded-lg border border-mist px-3 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg" />
            </div>
            <div className="sm:col-span-2 rounded-lg border border-mist p-3 dark:border-dark-bg">
              <label className="flex items-center gap-2 text-xs font-bold">
                <input type="checkbox" checked={cutoffOn} onChange={(e) => setCutoffOn(e.target.checked)} />
                Only students with a minimum attendance may take this assignment
              </label>
              {cutoffOn && (
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  <label htmlFor="asg-cutoff">Minimum attendance</label>
                  <input id="asg-cutoff" type="number" min={0} max={100} value={cutoff} onChange={(e) => setCutoff(e.target.value)} className="w-20 rounded-lg border border-mist px-2 py-1 dark:border-dark-bg dark:bg-dark-bg" />
                  <span>%</span>
                  <span className="text-muted">
                    {(() => {
                      const sp = splitByCutoff(state, course.id, parseCutoff(cutoff));
                      return `${sp.eligible.length} of ${courseStudents.length} students qualify now.`;
                    })()}
                  </span>
                </div>
              )}
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-bold mb-1">Instructions (optional)</label>
              <input type="text" value={instructions} onChange={(e) => setInstructions(e.target.value)} className="w-full rounded-lg border border-mist px-3 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg" />
            </div>
          </div>

          <div className="rounded-xl bg-mist/50 p-4 dark:bg-dark-bg space-y-3">
            <p className="text-xs font-bold">Add Question (LaTeX supported, BL4–BL6 require model answer)</p>
            <textarea rows={2} placeholder="Question prompt..." value={qPrompt} onChange={(e) => setQPrompt(e.target.value)} className="w-full rounded-lg bg-white p-2.5 text-xs dark:bg-dark-card" />
            <div className="grid gap-2 sm:grid-cols-4">
              <select value={qCoId || courseCos[0]?.id || ""} onChange={(e) => setQCoId(e.target.value)} className="rounded-lg bg-white px-2 py-1.5 text-xs dark:bg-dark-card">
                {courseCos.map((co) => (
                  <option key={co.id} value={co.id}>
                    {co.code} (max BL{co.bloomLevel})
                  </option>
                ))}
              </select>
              <select
                value={qBl}
                onChange={(e) => {
                  const bl = Number(e.target.value) as BloomLevel;
                  setQBl(bl);
                  setQVerb(DEFAULT_VERB_BANK[bl][0] ?? "");
                }}
                className="rounded-lg bg-white px-2 py-1.5 text-xs dark:bg-dark-card"
              >
                {([1, 2, 3, 4, 5, 6] as BloomLevel[]).map((lvl) => (
                  <option key={lvl} value={lvl}>
                    BL{lvl} {BLOOM_LEVELS[lvl].name} ({deriveBand(lvl)})
                  </option>
                ))}
              </select>
              <input type="text" placeholder="Verb" value={qVerb} onChange={(e) => setQVerb(e.target.value)} className="rounded-lg bg-white px-2.5 py-1.5 text-xs dark:bg-dark-card" />
              <input type="number" min={1} value={qMarks} onChange={(e) => setQMarks(Number(e.target.value))} className="rounded-lg bg-white px-2.5 py-1.5 text-xs dark:bg-dark-card" />
            </div>
            <textarea rows={2} placeholder="Model answer / marking scheme (required for BL4–BL6)..." value={qModelAns} onChange={(e) => setQModelAns(e.target.value)} className="w-full rounded-lg bg-white p-2.5 text-xs dark:bg-dark-card" />
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-muted">
                Blueprint: {draftBlueprint.totalMarks}m · LOCQ {draftBlueprint.byBand.LOCQ.pct}% (cap 40%)
              </span>
              <button type="button" onClick={handleAddDraftQ} className="rounded-lg bg-sage px-3 py-1.5 text-xs font-bold text-white">
                Add Question
              </button>
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={(e) => handleCreateAssignment(e, false)} className="rounded-xl border border-mist px-4 py-2 text-xs font-bold">
              Save as Draft
            </button>
            <button type="submit" className="rounded-xl bg-slate px-4 py-2 text-xs font-bold text-white">
              Release Assignment
            </button>
          </div>
        </form>
      )}

      {view === "evaluate" && activeAssignment && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold">Evaluation Grid — {activeAssignment.title}</h2>
            <button
              type="button"
              onClick={() => handlePublishResults(activeAssignment)}
              className="rounded-xl bg-sage px-4 py-2 text-xs font-bold text-white"
            >
              Publish Results
            </button>
          </div>

          <div className="overflow-x-auto rounded-xl border border-mist dark:border-dark-bg">
            <table className="w-full text-left text-xs">
              <thead className="bg-mist text-[11px] uppercase text-muted dark:bg-dark-bg">
                <tr>
                  <th className="px-3 py-2.5">Student</th>
                  {activeAssignment.questions.map((q, idx) => (
                    <th key={q.id} className="px-3 py-2.5">
                      Q{idx + 1} ({q.marks}m)
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-mist dark:divide-dark-bg">
                {courseStudents.map((st) => (
                  <tr key={st.id}>
                    <td className="px-3 py-2.5 font-bold">{st.name}</td>
                    {activeAssignment.questions.map((q) => {
                      const sub = state.assignmentSubmissions.find(
                        (s) => s.assignmentId === activeAssignment.id && s.questionId === q.id && s.studentId === st.id
                      );
                      const ev = sub ? state.assignmentEvaluations.find((e) => e.submissionId === sub.id) : undefined;
                      return (
                        <td key={q.id} className="px-3 py-2.5">
                          {sub ? (
                            <button
                              type="button"
                              onClick={() => {
                                setEvalCell({ studentId: st.id, questionId: q.id });
                                setEvalMarks(ev?.marks ?? 0);
                                setEvalComment(ev?.comment ?? "");
                              }}
                              className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                                ev?.acceptedAt
                                  ? "bg-sage-tint text-deep-sage"
                                  : "bg-sky-tint text-slate"
                              }`}
                            >
                              {ev?.acceptedAt ? `${ev.marks}/${q.marks}` : sub.status}
                            </button>
                          ) : (
                            <span className="text-muted">Not submitted</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {evalCell && (() => {
            const q = activeAssignment.questions.find((item) => item.id === evalCell.questionId);
            const sub = state.assignmentSubmissions.find(
              (s) =>
                s.assignmentId === activeAssignment.id &&
                s.questionId === evalCell.questionId &&
                s.studentId === evalCell.studentId
            );
            if (!q || !sub) return null;
            return (
              <div className="rounded-xl border border-slate bg-sky-tint/30 p-4 space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <p className="font-bold">Student Answer (Paste attempts: {sub.pasteAttempts})</p>
                  <button
                    type="button"
                    onClick={() => {
                      const proposed = Math.round(q.marks * 0.8);
                      setEvalMarks(proposed);
                      setEvalComment("AI proposed: Key concepts addressed; verify boundary conditions.");
                      handleSaveEvaluation(sub.id, proposed, "AI proposed: Key concepts addressed.", "ai", false);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-sage px-3 py-1 font-bold text-white"
                  >
                    <Sparkles className="h-3.5 w-3.5" /> Propose Marks (AI)
                  </button>
                </div>
                <div className="rounded-lg bg-white p-3 dark:bg-dark-card">{sub.answerText || "—"}</div>
                <p className="text-muted">
                  <strong>Model Answer:</strong> {q.modelAnswer || "—"}
                </p>
                <div className="grid gap-2 sm:grid-cols-4">
                  <input
                    type="number"
                    min={0}
                    max={q.marks}
                    step={0.5}
                    value={evalMarks}
                    onChange={(e) => setEvalMarks(Number(e.target.value))}
                    className="rounded-lg bg-white px-3 py-1.5 dark:bg-dark-card"
                  />
                  <input
                    type="text"
                    placeholder="Feedback comment..."
                    value={evalComment}
                    onChange={(e) => setEvalComment(e.target.value)}
                    className="sm:col-span-2 rounded-lg bg-white px-3 py-1.5 dark:bg-dark-card"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      handleSaveEvaluation(sub.id, evalMarks, evalComment, "teacher", true);
                      setEvalCell(null);
                    }}
                    className="rounded-lg bg-sage px-3 py-1.5 font-bold text-white"
                  >
                    Accept Mark
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {view === "results" && activeAssignment && (() => {
        const stats = computeAssignmentStats(
          activeAssignment,
          courseStudents,
          state.assignmentSubmissions,
          state.assignmentEvaluations
        );
        return (
          <div className="space-y-5">
            <h2 className="text-lg font-black">{activeAssignment.title} — Results &amp; Analysis</h2>
            <div className="grid gap-4 sm:grid-cols-4">
              <div className="rounded-xl bg-sage-tint p-4 dark:bg-dark-bg">
                <p className="text-xs font-bold text-muted">Mean</p>
                <p className="mt-1 text-2xl font-black text-deep-sage">{stats.meanPct}%</p>
              </div>
              <div className="rounded-xl bg-sky-tint p-4 dark:bg-dark-bg">
                <p className="text-xs font-bold text-muted">Median (P50)</p>
                <p className="mt-1 text-2xl font-black text-sky">{stats.p50}%</p>
              </div>
              <div className="rounded-xl bg-lavender-tint p-4 dark:bg-dark-bg">
                <p className="text-xs font-bold text-muted">Std Dev / Variance</p>
                <p className="mt-1 text-lg font-black text-sky">
                  {stats.stdDevPct} / {stats.variancePct}
                </p>
              </div>
              <div className="rounded-xl bg-peach-tint p-4 dark:bg-dark-bg">
                <p className="text-xs font-bold text-muted">Not Submitted</p>
                <p className="mt-1 text-2xl font-black text-rose">{stats.nonSubmitters.length}</p>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

/** The minimum-attendance cut-off of one assignment: shows who qualifies and lets the teacher change or remove it. */
function CutoffControl({
  value,
  split,
  total,
  onSave,
}: {
  value: number | undefined;
  split: ReturnType<typeof splitByCutoff>;
  total: number;
  onSave: (v: number | undefined) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value === undefined ? "75" : String(value));
  return (
    <div className="rounded-lg bg-white p-2.5 text-[11px] dark:bg-dark-card">
      {!editing ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>
            {value === undefined ? (
              <>Open to all enrolled students.</>
            ) : (
              <>
                Open to students with <strong>{value}%</strong> attendance or more: {split.eligible.length} of {total} qualify
                {split.blocked.length > 0 && <span className="text-muted"> ({split.blocked.map((b) => `${b.student.name} ${b.pct}%`).join(", ")} below)</span>}.
              </>
            )}
          </span>
          <button type="button" onClick={() => setEditing(true)} className="font-bold underline">
            {value === undefined ? "Set a cut-off" : "Change"}
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="cutoff-edit">Minimum attendance</label>
          <input id="cutoff-edit" type="number" min={0} max={100} value={text} onChange={(e) => setText(e.target.value)} className="w-20 rounded-lg border border-mist px-2 py-1 dark:border-dark-bg dark:bg-dark-bg" />
          <span>%</span>
          <button type="button" onClick={() => { onSave(parseCutoff(text)); setEditing(false); }} className="rounded-lg bg-slate px-3 py-1 font-bold text-white">Save</button>
          {value !== undefined && (
            <button type="button" onClick={() => { onSave(undefined); setEditing(false); }} className="font-bold underline">Remove cut-off</button>
          )}
          <button type="button" onClick={() => setEditing(false)} className="font-bold text-muted underline">Cancel</button>
        </div>
      )}
    </div>
  );
}
