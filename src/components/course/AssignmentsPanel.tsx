"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, ExternalLink, Plus } from "lucide-react";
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
import { assignmentPhase, PHASE_LABEL } from "@/lib/assignment-state";
import { buildTargets, checkTargetPlan, questionsFor } from "@/lib/assignment-targets";
import { MathText } from "@/components/MathText";
import { ConfirmDeleteDialog } from "@/components/ConfirmDeleteDialog";
import { getSupabaseClient } from "@/lib/supabase";
import { refreshSubmissions } from "@/lib/assignment-sync";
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
  const [editingId, setEditingId] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<AssignmentRecord | null>(null);
  const [delivery, setDelivery] = useState<"all" | "selected">("all");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [shuffleOn, setShuffleOn] = useState(false);
  const [shuffleK, setShuffleK] = useState("3");
  const [evalReason, setEvalReason] = useState("");
  const [logTick, setLogTick] = useState(0);
  const [markLog, setMarkLog] = useState<{ submission_id: string; old_marks: number; new_marks: number; reason: string; at: string }[]>([]);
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

  const stateRef = useRef(state);
  stateRef.current = state;
  const [refreshing, setRefreshing] = useState(false);
  const courseAsgIds = state.assignments.filter((a) => a.courseId === course.id && a.state !== "draft").map((a) => a.id).join(",");
  /** Closes assignments past their deadline and brings in the students' answers (AS-21, AS-24). */
  async function refresh() {
    const ids = courseAsgIds ? courseAsgIds.split(",") : [];
    setRefreshing(true);
    const fresh = await refreshSubmissions(ids);
    setRefreshing(false);
    if (!fresh) return;
    const cur = stateRef.current;
    onUpdateState({ ...cur, assignmentSubmissions: [...cur.assignmentSubmissions.filter((x) => !ids.includes(x.assignmentId)), ...fresh] });
  }
  // AS-31: marks changed after publishing, with their reasons (kept by the database).
  useEffect(() => {
    const sb = getSupabaseClient();
    const a = state.assignments.find((x) => x.id === activeId);
    if (!sb || view !== "evaluate" || !a || a.state !== "results_published") return setMarkLog([]);
    const ids = stateRef.current.assignmentSubmissions.filter((x) => x.assignmentId === a.id).map((x) => x.id);
    if (ids.length === 0) return setMarkLog([]);
    void sb.from("assignment_mark_log").select("submission_id, old_marks, new_marks, reason, at").in("submission_id", ids).order("at", { ascending: false })
      .then(({ data }) => setMarkLog((data ?? []) as typeof markLog));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, activeId, logTick]);
  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [course.id, courseAsgIds]);

  const courseStudents = state.students.filter((s) => s.courseId === course.id);
  /** Students who actually get this assignment (those left out by "selected students" are not counted anywhere). */
  const givenTo = (a: AssignmentRecord) => courseStudents.filter((st) => questionsFor(a.id, st.id, a.questions, state.assignmentTargets).length > 0);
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

  function resetForm() {
    setEditingId(null);
    setTitle("Assignment 2");
    setInstructions("");
    setDueAt("2026-09-10T23:59");
    setCutoffOn(false);
    setCutoff("75");
    setDelivery("all");
    setSelectedIds([]);
    setShuffleOn(false);
    setShuffleK("3");
    setDraftQs([]);
    setBanner(null);
  }

  /** Opens the form filled with an assignment so the teacher can change it. */
  function openEdit(a: AssignmentRecord) {
    const rows = state.assignmentTargets.filter((t) => t.assignmentId === a.id);
    setEditingId(a.id);
    setTitle(a.title);
    setInstructions(a.instructions);
    setDueAt(a.dueAt);
    setCutoffOn(a.minAttendancePct !== undefined);
    setCutoff(a.minAttendancePct !== undefined ? String(a.minAttendancePct) : "75");
    setDelivery(rows.length > 0 && rows.length < courseStudents.length ? "selected" : "all");
    setSelectedIds(rows.map((t) => t.studentId));
    setShuffleOn(a.shuffleK !== undefined);
    setShuffleK(a.shuffleK !== undefined ? String(a.shuffleK) : "3");
    setDraftQs(a.questions);
    setBanner(null);
    setView("create");
  }

  /** AS-7, AS-8: every question must carry a CO, a Bloom's level and marks; BL4 to BL6 need a model answer. Names the first that fails. */
  function questionProblem(qs: AssignmentQuestion[]): string | null {
    for (let i = 0; i < qs.length; i++) {
      const q = qs[i]!;
      if (!q.coId || !courseCos.some((c) => c.id === q.coId)) return `Question ${i + 1} has no Course Outcome (CO). Every question needs a CO before release.`;
      if (!q.bloomLevel) return `Question ${i + 1} has no Bloom's level.`;
      if (!(q.marks > 0)) return `Question ${i + 1} has no marks.`;
      if (q.bloomLevel >= 4 && !q.modelAnswer.trim()) return `Question ${i + 1} is at BL${q.bloomLevel} and needs a model answer or marking scheme.`;
    }
    return null;
  }

  function handleCreateAssignment(e: React.FormEvent, releaseNow: boolean) {
    e.preventDefault();
    setBanner(null);
    const existing = editingId ? state.assignments.find((x) => x.id === editingId) : undefined;
    const hasAnswers = !!existing && state.assignmentSubmissions.some((x) => x.assignmentId === existing.id && ["submitted", "late"].includes(x.status));
    if (draftQs.length === 0) {
      setBanner({ type: "err", text: "Add at least one tagged question." });
      return;
    }
    if (!cleanText(title)) {
      setBanner({ type: "err", text: "Give the assignment a title." });
      return;
    }
    if (releaseNow) {
      const problem = questionProblem(draftQs);
      if (problem) {
        setBanner({ type: "err", text: problem });
        return;
      }
      if (draftBlueprint.locqExceedsCap) {
        setBanner({ type: "err", text: "AF-4 / AS-9 Blocked: LOCQ exceeds 40% of total marks." });
        return;
      }
    }
    const k = shuffleOn ? Math.round(Number(shuffleK)) : undefined;
    const plan = { selectedIds: delivery === "selected" ? selectedIds : null, shuffleK: k };
    const planProblem = checkTargetPlan(plan, draftQs.length);
    if (planProblem) {
      setBanner({ type: "err", text: planProblem });
      return;
    }
    const cut = cutoffOn ? parseCutoff(cutoff) : undefined;
    const id = existing?.id ?? createId();
    const rec: AssignmentRecord = {
      id,
      courseId: course.id,
      title: cleanText(title),
      mode: existing?.mode ?? "written",
      instructions: cleanText(instructions),
      releaseAt: existing?.releaseAt || new Date().toISOString().slice(0, 16),
      dueAt,
      allowLate: false,
      latePenaltyPct: 0,
      deliveryType: cut !== undefined ? "attendance_min" : delivery === "selected" ? "selected" : "all",
      minAttendancePct: cut,
      shuffleK: k,
      // a draft released now opens; an assignment already open stays as it is
      state: existing && existing.state !== "draft" ? existing.state : releaseNow ? "open" : "draft",
      questions: draftQs,
    };
    // Who gets it can change only until the first answer is in.
    const others = state.assignmentTargets.filter((t) => t.assignmentId !== id);
    const targets = hasAnswers
      ? state.assignmentTargets.filter((t) => t.assignmentId === id)
      : buildTargets({ assignmentId: id, students: courseStudents, questions: draftQs, plan, existing: state.assignmentTargets });
    onUpdateState({
      ...state,
      assignments: existing ? state.assignments.map((x) => (x.id === id ? rec : x)) : [...state.assignments, rec],
      assignmentTargets: [...others, ...targets],
    });
    resetForm();
    setView("list");
  }

  function handleDeleteAssignment(a: AssignmentRecord) {
    const subIds = new Set(state.assignmentSubmissions.filter((x) => x.assignmentId === a.id).map((x) => x.id));
    onUpdateState({
      ...state,
      assignments: state.assignments.filter((x) => x.id !== a.id),
      assignmentSubmissions: state.assignmentSubmissions.filter((x) => x.assignmentId !== a.id),
      assignmentEvaluations: state.assignmentEvaluations.filter((x) => !subIds.has(x.submissionId)),
      assignmentTargets: state.assignmentTargets.filter((x) => x.assignmentId !== a.id),
    });
    setToDelete(null);
    setBanner({ type: "ok", text: `"${a.title}" was deleted.` });
  }

  function handleSaveEvaluation(submissionId: string, marks: number, comment: string, proposedBy: "teacher" | "ai", acceptNow: boolean, changeReason?: string) {
    const existing = state.assignmentEvaluations.some((e) => e.submissionId === submissionId);
    const ev = {
      submissionId,
      marks,
      comment: cleanText(comment),
      proposedBy,
      acceptedAt: acceptNow ? new Date().toISOString() : undefined,
      changeReason: changeReason?.trim() || undefined,
    };
    const nextEvals = existing
      ? state.assignmentEvaluations.map((e) => (e.submissionId === submissionId ? ev : e))
      : [...state.assignmentEvaluations, ev];
    onUpdateState({ ...state, assignmentEvaluations: nextEvals });
  }

  const FINAL = ["submitted", "late"];
  function unmarkedCount(asg: AssignmentRecord) {
    return state.assignmentSubmissions.filter(
      (x) => x.assignmentId === asg.id && FINAL.includes(x.status) && !state.assignmentEvaluations.some((e) => e.submissionId === x.id && e.acceptedAt)
    ).length;
  }
  function startEvaluating(asg: AssignmentRecord) {
    if (assignmentPhase(asg) === "closed" && asg.state !== "under_evaluation") {
      onUpdateState({ ...state, assignments: state.assignments.map((a) => (a.id === asg.id ? { ...a, state: "under_evaluation" } : a)) });
    }
    setActiveId(asg.id);
    setEvalCell(null);
    setView("evaluate");
  }

  function handlePublishResults(asg: AssignmentRecord) {
    // AS-31: results can be published only when every submitted answer has an accepted mark.
    const left = unmarkedCount(asg);
    if (left > 0) {
      setBanner({ type: "err", text: `${left} submitted answer${left === 1 ? " still needs" : "s still need"} an accepted mark before results can be published.` });
      return;
    }
    setBanner(null);
    onUpdateState({
      ...state,
      assignments: state.assignments.map((a) =>
        a.id === asg.id ? { ...a, state: "results_published" } : a
      ),
    });
    setView("results");
  }

  const editing = editingId ? state.assignments.find((x) => x.id === editingId) : undefined;
  const editLocked = !!editing && state.assignmentSubmissions.some((x) => x.assignmentId === editing.id && ["submitted", "late"].includes(x.status));
  const deleteCounts = toDelete
    ? {
        students: new Set(state.assignmentSubmissions.filter((x) => x.assignmentId === toDelete.id && ["submitted", "late"].includes(x.status)).map((x) => x.studentId)).size,
        marks: state.assignmentEvaluations.filter((e) => state.assignmentSubmissions.some((x) => x.id === e.submissionId && x.assignmentId === toDelete.id)).length,
      }
    : null;

  return (
    <div className="space-y-6">
      {toDelete && deleteCounts && (
        <ConfirmDeleteDialog
          title="Delete this assignment?"
          message={
            <>
              <strong>{toDelete.title}</strong> will be deleted for you and for every student.{" "}
              {deleteCounts.students > 0
                ? `The answers of ${deleteCounts.students} student${deleteCounts.students === 1 ? "" : "s"} and ${deleteCounts.marks} mark${deleteCounts.marks === 1 ? "" : "s"} will be lost, and it cannot be undone.`
                : "No student has submitted anything yet."}
            </>
          }
          code={toDelete.id.replace(/\W/g, "").slice(-4).toUpperCase().padStart(4, "7")}
          confirmLabel="Delete assignment"
          onConfirm={() => handleDeleteAssignment(toDelete)}
          onCancel={() => setToDelete(null)}
        />
      )}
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
            onClick={() => {
              resetForm();
              setView("create");
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate px-4 py-2 text-xs font-bold text-white"
          >
            <Plus className="h-4 w-4" /> Add Assignment
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              if (view === "create") resetForm();
              setView("list");
            }}
            className="rounded-xl border border-mist px-3 py-1.5 text-xs font-bold text-muted hover:bg-mist dark:border-dark-bg"
          >
            Back to Assignments
          </button>
        )}
      </div>

      {view === "list" && (
        <p className="text-right text-[11px] text-muted">
          <button type="button" onClick={() => void refresh()} disabled={refreshing} className="font-bold underline disabled:opacity-50">
            {refreshing ? "Updating…" : "Update submissions"}
          </button>
        </p>
      )}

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
            const phase = assignmentPhase(a);
            const submitters = new Set(
              state.assignmentSubmissions.filter((x) => x.assignmentId === a.id && (x.status === "submitted" || x.status === "late")).map((x) => x.studentId)
            );
            const mean = a.state === "results_published" || a.state === "under_evaluation"
              ? computeAssignmentStats(a, givenTo(a), state.assignmentSubmissions, state.assignmentEvaluations, state.assignmentTargets)
              : null;
            return (
              <div key={a.id} className="rounded-xl border border-mist bg-mist/30 p-4 dark:border-dark-bg dark:bg-dark-bg space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold">{a.title}</h2>
                    <p className="text-[11px] text-muted">
                      Release: {a.releaseAt ? a.releaseAt.replace("T", " ") : "on saving"} · Due: {a.dueAt.replace("T", " ")} · {a.questions.length} Qs · {totalMarks} marks
                    </p>
                    <p className="text-[11px] text-muted">
                      Submissions: {submitters.size} of {givenTo(a).length}
                      {mean && mean.submittedStudentsCount > 0 ? ` · class mean ${mean.meanPct}%` : ""}
                    </p>
                  </div>
                  <span className="rounded-full bg-sky-tint px-2.5 py-0.5 text-[10px] font-bold uppercase text-slate">
                    {PHASE_LABEL[phase]}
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
                    onClick={() => startEvaluating(a)}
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
                  {a.state !== "results_published" && (
                    <button type="button" onClick={() => openEdit(a)} className="rounded-lg border border-mist bg-white px-3 py-1.5 text-xs font-bold dark:border-dark-bg dark:bg-dark-card">
                      Edit
                    </button>
                  )}
                  <button type="button" onClick={() => setToDelete(a)} className="rounded-lg border border-rose px-3 py-1.5 text-xs font-bold text-rose">
                    Delete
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
            {editing && (
              <p className="sm:col-span-2 text-xs font-bold text-slate dark:text-sky">
                Editing “{editing.title}”.
                {editLocked && " Students have already submitted answers, so the questions and who gets it can no longer change; the title, instructions, due date and attendance cut-off still can."}
              </p>
            )}
            <div className="sm:col-span-2 rounded-lg border border-mist p-3 dark:border-dark-bg space-y-2">
              <p className="text-xs font-bold">Who gets it</p>
              <fieldset disabled={editLocked} className="space-y-2 text-xs">
                <label className="flex items-center gap-2"><input type="radio" name="asg-delivery" checked={delivery === "all"} onChange={() => setDelivery("all")} /> Every enrolled student</label>
                <label className="flex items-center gap-2"><input type="radio" name="asg-delivery" checked={delivery === "selected"} onChange={() => setDelivery("selected")} /> Selected students only</label>
                {delivery === "selected" && (
                  <div className="max-h-40 overflow-y-auto rounded-lg border border-mist p-2 dark:border-dark-bg">
                    {courseStudents.map((st) => (
                      <label key={st.id} className="flex items-center gap-2 py-0.5">
                        <input type="checkbox" checked={selectedIds.includes(st.id)} onChange={(e) => setSelectedIds((p) => (e.target.checked ? [...p, st.id] : p.filter((x) => x !== st.id)))} />
                        {st.instituteRollNo} · {st.name}
                      </label>
                    ))}
                    {courseStudents.length === 0 && <span className="text-muted">No students in this course yet.</span>}
                  </div>
                )}
                <label className="flex flex-wrap items-center gap-2">
                  <input type="checkbox" checked={shuffleOn} onChange={(e) => setShuffleOn(e.target.checked)} />
                  Give each student only
                  <input type="number" min={1} aria-label="Questions per student" value={shuffleK} onChange={(e) => setShuffleK(e.target.value)} disabled={!shuffleOn} className="w-16 rounded-lg border border-mist px-2 py-1 dark:border-dark-bg dark:bg-dark-bg" />
                  of the {draftQs.length} questions, chosen at random
                </label>
                {shuffleOn && <p className="text-[10px] text-muted">Totals differ between students unless the questions carry equal marks. Each student&apos;s percentage uses their own questions.</p>}
              </fieldset>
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

          {draftQs.length > 0 && (
            <ol aria-label="Questions in this assignment" className="space-y-1.5 text-xs">
              {draftQs.map((q, i) => (
                <li key={q.id} className="flex items-start justify-between gap-3 rounded-lg border border-mist px-3 py-2 dark:border-dark-bg">
                  <span className="min-w-0">
                    <strong>Q{i + 1}.</strong> {q.prompt}
                    <span className="ml-2 text-muted">
                      {courseCos.find((c) => c.id === q.coId)?.code ?? "no CO"} · BL{q.bloomLevel} · {q.marks}m
                    </span>
                  </span>
                  {!editLocked && (
                    <button type="button" onClick={() => setDraftQs((p) => p.filter((x) => x.id !== q.id))} className="shrink-0 font-bold text-rose underline">
                      Remove
                    </button>
                  )}
                </li>
              ))}
            </ol>
          )}

          <div className={`rounded-xl bg-mist/50 p-4 dark:bg-dark-bg space-y-3 ${editLocked ? "hidden" : ""}`}>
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
              {editing ? (editing.state === "draft" ? "Release Assignment" : "Save changes") : "Release Assignment"}
            </button>
          </div>
        </form>
      )}

      {view === "evaluate" && activeAssignment && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold">Evaluation Grid — {activeAssignment.title}</h2>
              {(() => {
                const fin = state.assignmentSubmissions.filter((x) => x.assignmentId === activeAssignment.id && FINAL.includes(x.status));
                const done = fin.filter((x) => state.assignmentEvaluations.some((e) => e.submissionId === x.id && e.acceptedAt)).length;
                return <p className="text-[11px] text-muted">Marked {done} of {fin.length} submitted answers.</p>;
              })()}
            </div>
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
                {givenTo(activeAssignment).map((st) => (
                  <tr key={st.id}>
                    <td className="px-3 py-2.5 font-bold">{st.name}</td>
                    {activeAssignment.questions.map((q) => {
                      if (!questionsFor(activeAssignment.id, st.id, activeAssignment.questions, state.assignmentTargets).some((x) => x.id === q.id))
                        return <td key={q.id} className="px-3 py-2.5 text-muted" title="Not given to this student">—</td>;
                      const sub = state.assignmentSubmissions.find(
                        (s) => s.assignmentId === activeAssignment.id && s.questionId === q.id && s.studentId === st.id
                      );
                      const ev = sub ? state.assignmentEvaluations.find((e) => e.submissionId === sub.id) : undefined;
                      return (
                        <td key={q.id} className="px-3 py-2.5">
                          {sub && FINAL.includes(sub.status) ? (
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
                            <span className="text-muted">Not yet submitted</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {markLog.length > 0 && (
            <section aria-label="Marks changed after publishing" className="rounded-xl border border-mist p-4 text-xs dark:border-dark-bg">
              <h3 className="text-sm font-bold">Marks changed after publishing</h3>
              <ul className="mt-2 space-y-1">
                {markLog.map((l, i) => {
                  const sub = state.assignmentSubmissions.find((x) => x.id === l.submission_id);
                  const st = state.students.find((x) => x.id === sub?.studentId);
                  const qn = activeAssignment.questions.findIndex((q) => q.id === sub?.questionId) + 1;
                  return (
                    <li key={i}>
                      {new Date(l.at).toLocaleString()} · {st?.name ?? "Student"} Q{qn}: {l.old_marks} → {l.new_marks}. <span className="text-muted">{l.reason}</span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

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

                </div>
                <div className="rounded-lg bg-white p-3 dark:bg-dark-card">{sub.answerText ? <MathText text={sub.answerText} /> : "—"}</div>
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
                  {activeAssignment.state === "results_published" && (
                    <input
                      type="text"
                      placeholder="Why is this mark changed? (required)"
                      aria-label="Reason for changing the mark"
                      value={evalReason}
                      onChange={(e) => setEvalReason(e.target.value)}
                      className="sm:col-span-4 rounded-lg bg-white px-3 py-1.5 dark:bg-dark-card"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const published = activeAssignment.state === "results_published";
                      const before = state.assignmentEvaluations.find((e) => e.submissionId === sub.id);
                      if (published && before?.acceptedAt && before.marks !== evalMarks && !evalReason.trim()) {
                        setBanner({ type: "err", text: "Results are published: say why this mark is changed." });
                        return;
                      }
                      handleSaveEvaluation(sub.id, evalMarks, evalComment, "teacher", true, published ? evalReason : undefined);
                      if (published) setTimeout(() => setLogTick((n) => n + 1), 4000);
                      setEvalReason("");
                      setEvalCell(null);
                    }}
                    className="rounded-lg bg-sage px-3 py-1.5 font-bold text-white"
                  >
                    Accept Mark
                  </button>
                </div>
                <div className="flex flex-wrap gap-3 text-[11px] font-bold">
                  {(() => {
                    const qs = activeAssignment.questions;
                    const hasAnswer = (stId: string, qId: string) => state.assignmentSubmissions.some((x) => x.assignmentId === activeAssignment.id && x.studentId === stId && x.questionId === qId && FINAL.includes(x.status));
                    const go = (stId: string, qId: string) => {
                      const sb2 = state.assignmentSubmissions.find((x) => x.assignmentId === activeAssignment.id && x.studentId === stId && x.questionId === qId);
                      const ev2 = sb2 ? state.assignmentEvaluations.find((e) => e.submissionId === sb2.id) : undefined;
                      setEvalCell({ studentId: stId, questionId: qId });
                      setEvalMarks(ev2?.marks ?? 0);
                      setEvalComment(ev2?.comment ?? "");
                    };
                    const si = courseStudents.findIndex((x) => x.id === evalCell.studentId);
                    const qi = qs.findIndex((x) => x.id === evalCell.questionId);
                    const nextStudent = courseStudents.slice(si + 1).find((x) => hasAnswer(x.id, evalCell.questionId));
                    const nextQ = qs.slice(qi + 1).find((x) => hasAnswer(evalCell.studentId, x.id));
                    return (
                      <>
                        <button type="button" disabled={!nextStudent} onClick={() => nextStudent && go(nextStudent.id, evalCell.questionId)} className="underline disabled:opacity-40">Next student, same question</button>
                        <button type="button" disabled={!nextQ} onClick={() => nextQ && go(evalCell.studentId, nextQ.id)} className="underline disabled:opacity-40">Next question, same student</button>
                      </>
                    );
                  })()}
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {view === "results" && activeAssignment && (() => {
        const stats = computeAssignmentStats(
          activeAssignment,
          givenTo(activeAssignment),
          state.assignmentSubmissions,
          state.assignmentEvaluations,
          state.assignmentTargets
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

            <div className="grid gap-4 sm:grid-cols-4">
              <div className="rounded-xl bg-mist/50 p-3 text-xs dark:bg-dark-bg"><p className="font-bold text-muted">25th percentile</p><p className="text-lg font-black">{stats.p25}%</p></div>
              <div className="rounded-xl bg-mist/50 p-3 text-xs dark:bg-dark-bg"><p className="font-bold text-muted">75th percentile</p><p className="text-lg font-black">{stats.p75}%</p></div>
              <div className="rounded-xl bg-mist/50 p-3 text-xs dark:bg-dark-bg"><p className="font-bold text-muted">Below the mean</p><p className="text-lg font-black">{stats.belowMeanCount}</p></div>
              <div className="rounded-xl bg-mist/50 p-3 text-xs dark:bg-dark-bg"><p className="font-bold text-muted">At or above the mean</p><p className="text-lg font-black">{stats.atOrAboveMeanCount}</p></div>
            </div>

            <section aria-label="Distribution of scores" className="rounded-xl border border-mist p-4 dark:border-dark-bg">
              <h3 className="text-sm font-bold">Distribution of scores</h3>
              <div className="mt-3 flex h-28 items-end gap-1.5">
                {stats.histogram.map((n, i) => (
                  <div key={i} className="flex flex-1 flex-col items-center justify-end gap-1">
                    <span className="text-[10px] font-bold">{n || ""}</span>
                    <div className="w-full rounded-t bg-slate" style={{ height: `${Math.max(n ? 6 : 0, (n / Math.max(1, ...stats.histogram)) * 80)}px` }} />
                    <span className="text-[9px] text-muted">{i * 10}{i === 9 ? "+" : ""}</span>
                  </div>
                ))}
              </div>
              <p className="mt-1 text-[10px] text-muted">Students per 10-percent band. Only students who submitted are counted.</p>
            </section>

            <details className="rounded-xl border border-mist p-4 text-xs dark:border-dark-bg">
              <summary className="cursor-pointer text-sm font-bold">Details: who is below and who is at or above the mean</summary>
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                {([["Below the mean", stats.scores.filter((x) => x.pct < stats.meanPct)], ["At or above the mean", stats.scores.filter((x) => x.pct >= stats.meanPct)]] as const).map(([label, rows]) => (
                  <div key={label}>
                    <p className="font-bold">{label} ({rows.length})</p>
                    <ul className="mt-1 space-y-0.5">
                      {[...rows].sort((a, b) => a.pct - b.pct).map((r) => (
                        <li key={r.student.id} className="flex justify-between gap-2"><span>{r.student.name}</span><span className="font-bold tabular-nums">{r.pct}%</span></li>
                      ))}
                      {rows.length === 0 && <li className="text-muted">None</li>}
                    </ul>
                  </div>
                ))}
              </div>
            </details>

            <div className="grid gap-4 sm:grid-cols-2">
              <section aria-label="Achievement by outcome and level" className="rounded-xl border border-mist p-4 text-xs dark:border-dark-bg">
                <h3 className="text-sm font-bold">Achievement by CO and by Bloom&apos;s level</h3>
                <table className="mt-2 w-full text-left">
                  <tbody>
                    {Object.entries(stats.byCo).map(([coId, v]) => (
                      <tr key={coId}><td className="py-0.5">{state.courseOutcomes.find((c) => c.id === coId)?.code ?? "CO"}</td><td className="py-0.5 text-right font-bold tabular-nums">{v.pct}%</td></tr>
                    ))}
                    {Object.entries(stats.byBloom).sort(([a], [b]) => Number(a) - Number(b)).map(([bl, v]) => (
                      <tr key={bl}><td className="py-0.5">Bloom&apos;s level {bl}</td><td className="py-0.5 text-right font-bold tabular-nums">{v.pct}%</td></tr>
                    ))}
                  </tbody>
                </table>
              </section>
              <section aria-label="Facility of each question" className="rounded-xl border border-mist p-4 text-xs dark:border-dark-bg">
                <h3 className="text-sm font-bold">Facility of each question</h3>
                <p className="text-[10px] text-muted">Mean mark ÷ maximum mark. Low values mark the hard questions.</p>
                <table className="mt-2 w-full text-left">
                  <tbody>
                    {activeAssignment.questions.map((q, i) => (
                      <tr key={q.id}><td className="py-0.5">Q{i + 1} ({q.marks}m)</td><td className="py-0.5 text-right font-bold tabular-nums">{stats.facility[q.id] ?? 0}%</td></tr>
                    ))}
                  </tbody>
                </table>
              </section>
            </div>

            <section aria-label="Students who did not submit" className="rounded-xl border border-mist p-4 text-xs dark:border-dark-bg">
              <h3 className="text-sm font-bold">Did not submit ({stats.nonSubmitters.length})</h3>
              <p className="text-[10px] text-muted">Shown separately and left out of the statistics above.</p>
              <p className="mt-1">{stats.nonSubmitters.length ? stats.nonSubmitters.map((x) => x.name).join(", ") : "Everyone submitted."}</p>
            </section>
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
