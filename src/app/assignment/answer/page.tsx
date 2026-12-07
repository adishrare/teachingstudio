"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { cleanText, createId, loadWorkspaceState, saveWorkspaceState, type WorkspaceState } from "@/lib/store";

const MATH_SYMBOLS = ["α", "β", "θ", "λ", "π", "∫", "∂", "∇", "∑", "√", "≤", "≥", "→", "≠"];

function StudentAssignmentAnswerInner() {
  const params = useSearchParams();
  const assignmentId = params.get("id") ?? "";

  const [state, setState] = useState<WorkspaceState | null>(null);
  const [studentId, setStudentId] = useState("");
  const [activeQId, setActiveQId] = useState("");
  const [answerText, setAnswerText] = useState("");
  const [pasteWarning, setPasteWarning] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);

  useEffect(() => {
    const loaded = loadWorkspaceState();
    setState(loaded);
    const asg = loaded.assignments.find((a) => a.id === assignmentId) ?? loaded.assignments[0];
    if (asg?.questions[0]) setActiveQId(asg.questions[0].id);
    if (loaded.students[0]) setStudentId(loaded.students[0].id);
  }, [assignmentId]);

  if (!state) return null;

  const assignment = state.assignments.find((a) => a.id === assignmentId) ?? state.assignments[0];
  if (!assignment) return <div className="p-8 text-sm">Assignment not found.</div>;

  const courseStudents = state.students.filter((s) => s.courseId === assignment.courseId);
  const activeQ = assignment.questions.find((q) => q.id === activeQId) ?? assignment.questions[0];
  const existingSub = activeQ
    ? state.assignmentSubmissions.find(
        (s) => s.assignmentId === assignment.id && s.questionId === activeQ.id && s.studentId === studentId
      )
    : undefined;

  function saveSubmission(submitFinal: boolean, extraPasteAttempt = false) {
    if (!activeQ || !studentId) return;
    const now = new Date().toISOString();
    const cleaned = cleanText(answerText);
    const prevAttempts = existingSub?.pasteAttempts ?? 0;

    const nextSub = {
      id: existingSub?.id ?? createId(),
      assignmentId: assignment!.id,
      questionId: activeQ.id,
      studentId,
      answerText: cleaned,
      status: submitFinal ? ("submitted" as const) : ("draft" as const),
      pasteAttempts: prevAttempts + (extraPasteAttempt ? 1 : 0),
      savedAt: now,
      submittedAt: submitFinal ? now : existingSub?.submittedAt,
    };

    const nextSubs = existingSub
      ? state!.assignmentSubmissions.map((s) => (s.id === existingSub.id ? nextSub : s))
      : [...state!.assignmentSubmissions, nextSub];

    const nextState = { ...state!, assignmentSubmissions: nextSubs };
    saveWorkspaceState(nextState);
    setState(nextState);
    if (submitFinal) setBanner("Answer submitted (AS-20).");
  }

  return (
    <div className="min-h-screen bg-mist p-4 text-ink flex justify-center">
      <div className="w-full max-w-3xl rounded-2xl bg-white p-6 shadow-sm space-y-5 self-start">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="rounded-full bg-sky-tint px-2.5 py-0.5 text-[10px] font-bold uppercase text-slate">
              Student Assignment
            </span>
            <h1 className="mt-1 text-xl font-black">{assignment.title}</h1>
            <p className="text-xs text-muted">Due: {assignment.dueAt.replace("T", " ")}</p>
          </div>
          <select
            value={studentId}
            onChange={(e) => setStudentId(e.target.value)}
            className="rounded-xl border border-mist bg-mist/40 px-3 py-1.5 text-xs font-bold"
          >
            {courseStudents.map((st) => (
              <option key={st.id} value={st.id}>
                {st.instituteRollNo} — {st.name}
              </option>
            ))}
          </select>
        </div>

        {/* Question tabs */}
        <div className="flex flex-wrap gap-2">
          {assignment.questions.map((q, idx) => {
            const sub = state.assignmentSubmissions.find(
              (s) => s.assignmentId === assignment.id && s.questionId === q.id && s.studentId === studentId
            );
            return (
              <button
                key={q.id}
                type="button"
                onClick={() => {
                  setActiveQId(q.id);
                  setAnswerText(sub?.answerText ?? "");
                  setBanner(null);
                }}
                className={`rounded-xl px-3 py-1.5 text-xs font-bold ${
                  q.id === activeQ?.id ? "bg-slate text-white" : "bg-mist text-ink"
                }`}
              >
                Q{idx + 1} ({sub?.status ?? "not started"})
              </button>
            );
          })}
        </div>

        {activeQ && (
          <div className="space-y-3">
            <div className="rounded-xl bg-mist/50 p-4 text-sm font-semibold">
              {activeQ.prompt}
              <span className="ml-2 text-xs text-muted">({activeQ.marks} marks)</span>
            </div>

            {/* AS-18: Symbol toolbar */}
            <div className="flex flex-wrap gap-1.5">
              {MATH_SYMBOLS.map((sym) => (
                <button
                  key={sym}
                  type="button"
                  disabled={existingSub?.status === "submitted"}
                  onClick={() => setAnswerText((prev) => `${prev}${sym}`)}
                  className="rounded-lg border border-mist bg-mist/40 px-2.5 py-1 text-xs font-bold hover:bg-sky-tint"
                >
                  {sym}
                </button>
              ))}
            </div>

            {pasteWarning && (
              <div className="flex items-center gap-2 rounded-xl bg-peach-tint px-3 py-2 text-xs font-bold text-rose">
                <AlertTriangle className="h-4 w-4" />
                Paste &amp; drag-and-drop are disabled (AS-17). Attempt logged for teacher review.
              </div>
            )}

            {/* AS-17: Typing required — block paste and drop */}
            <textarea
              rows={6}
              disabled={existingSub?.status === "submitted"}
              value={existingSub?.status === "submitted" ? existingSub.answerText : answerText}
              onChange={(e) => setAnswerText(e.target.value)}
              onPaste={(e) => {
                e.preventDefault();
                setPasteWarning(true);
                saveSubmission(false, true);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setPasteWarning(true);
                saveSubmission(false, true);
              }}
              placeholder="Type your answer here (LaTeX supported; paste is disabled)..."
              className="w-full rounded-xl border border-mist bg-mist/20 p-3 text-sm"
            />

            {banner && (
              <div className="flex items-center gap-2 rounded-xl bg-sage-tint px-3 py-2 text-xs font-bold text-deep-sage">
                <CheckCircle2 className="h-4 w-4" /> {banner}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={existingSub?.status === "submitted"}
                onClick={() => saveSubmission(false)}
                className="rounded-xl border border-mist px-4 py-2 text-xs font-bold text-muted disabled:opacity-40"
              >
                Save Draft
              </button>
              <button
                type="button"
                disabled={existingSub?.status === "submitted" || !answerText.trim()}
                onClick={() => saveSubmission(true)}
                className="rounded-xl bg-sage px-4 py-2 text-xs font-bold text-white disabled:opacity-40"
              >
                {existingSub?.status === "submitted" ? "Submitted" : "Submit Answer"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function StudentAssignmentAnswerPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-muted">Loading assignment...</div>}>
      <StudentAssignmentAnswerInner />
    </Suspense>
  );
}
