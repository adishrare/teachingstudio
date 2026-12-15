"use client";

/**
 * Student answers an assignment (3.16). The assignment comes from my_assignment()
 * without model answers; submissions are the student's own rows, and the database
 * enforces the release time, the deadline and the lock after submission.
 */
import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, ArrowLeft, CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { cleanText } from "@/lib/store";
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabase";
import { getCurrentUser } from "@/lib/workspace";
import { LoadErrorScreen, LoadingScreen } from "@/components/LoadStatus";
import { MathText } from "@/components/MathText";
import { assignmentPhase, timeLeftLabel } from "@/lib/assignment-state";

const MATH_SYMBOLS = ["α", "β", "θ", "λ", "π", "∫", "∂", "∇", "∑", "√", "≤", "≥", "→", "≠"];

interface StudentQuestion {
  id: string;
  prompt: string;
  marks: number;
}
interface StudentAssignment {
  id: string;
  title: string;
  instructions: string;
  dueAt: string | null;
  releaseAt?: string | null;
  allowLate?: boolean;
  lateUntil?: string | null;
  state: string;
  questions: StudentQuestion[];
}
interface Submission {
  id: string;
  question_id: string;
  answer_text: string;
  status: "draft" | "submitted" | "late" | "not_submitted";
  paste_attempts: number;
  submitted_at?: string | null;
}

const isFinal = (s?: Submission) => s?.status === "submitted" || s?.status === "late";

function StudentAssignmentAnswerInner() {
  const params = useSearchParams();
  const router = useRouter();
  const assignmentId = params.get("id") ?? "";

  const [assignment, setAssignment] = useState<StudentAssignment | null>(null);
  const [studentId, setStudentId] = useState("");
  const [subs, setSubs] = useState<Submission[]>([]);
  const [activeQId, setActiveQId] = useState("");
  const [answerText, setAnswerText] = useState("");
  const [pasteWarning, setPasteWarning] = useState(false);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [autoSaved, setAutoSaved] = useState(false);

  const loadSubs = useCallback(async (sid: string) => {
    const { data, error } = await getSupabaseClient()!
      .from("assignment_submissions")
      .select("id, question_id, answer_text, status, paste_attempts, submitted_at")
      .eq("assignment_id", assignmentId)
      .eq("student_id", sid);
    if (!error) setSubs((data ?? []) as Submission[]);
    return (data ?? []) as Submission[];
  }, [assignmentId]);

  useEffect(() => {
    async function init() {
      if (!isSupabaseConfigured) {
        setLoadError("Assignments need the online system (Supabase is not configured).");
        return;
      }
      const user = await getCurrentUser();
      if (!user) {
        router.replace(`/login/?next=${encodeURIComponent(`/assignment/answer/?id=${assignmentId}`)}`);
        return;
      }
      // Past the deadline: drafts are submitted as they stand and untouched questions are recorded (AS-21).
      await getSupabaseClient()!.rpc("finalize_assignment", { p_assignment: assignmentId });
      const { data, error } = await getSupabaseClient()!.rpc("my_assignment", { p_assignment: assignmentId });
      const r = (data ?? {}) as { ok?: boolean; error?: string; eligible?: boolean; minAttendancePct?: number; attendancePct?: number | null; studentId?: string; assignment?: StudentAssignment };
      if (error || !r.ok || !r.assignment || !r.studentId) {
        setLoadError(
          r.error === "not_enrolled"
            ? "You are not enrolled in this course."
            : r.error === "not_targeted"
              ? "This assignment was not given to you."
              : "This assignment was not found or is not released yet."
        );
        return;
      }
      if (r.eligible === false) {
        setLoadError(`This assignment is open only to students with at least ${r.minAttendancePct}% attendance. Your attendance is ${r.attendancePct ?? 0}%. Please speak to your teacher.`);
        return;
      }
      setAssignment(r.assignment);
      setStudentId(r.studentId);
      const loaded = await loadSubs(r.studentId);
      const first = r.assignment.questions[0];
      if (first) {
        setActiveQId(first.id);
        setAnswerText(loaded.find((s) => s.question_id === first.id)?.answer_text ?? "");
      }
    }
    void init();
  }, [assignmentId, router, loadSubs]);

  // The clock ticks each 30 s so "time left" stays true; when the deadline passes the page closes the assignment.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  const phase = assignment
    ? assignmentPhase({ state: assignment.state as never, releaseAt: assignment.releaseAt ?? "", dueAt: assignment.dueAt ?? "", allowLate: !!assignment.allowLate, lateUntil: assignment.lateUntil ?? undefined }, now)
    : "open";
  const wasOpen = phase === "open";
  useEffect(() => {
    if (!assignment || wasOpen || !studentId) return;
    void getSupabaseClient()?.rpc("finalize_assignment", { p_assignment: assignment.id }).then(() => loadSubs(studentId));
  }, [assignment, wasOpen, studentId, loadSubs]);

  const activeQ = assignment?.questions.find((q) => q.id === activeQId) ?? assignment?.questions[0];
  const existing = activeQ ? subs.find((s) => s.question_id === activeQ.id) : undefined;
  const locked = isFinal(existing) || phase !== "open";

  // AS-19: the draft is saved every few seconds while the student types.
  useEffect(() => {
    if (!assignment || !activeQ || locked || busy || !studentId) return;
    const typed = cleanText(answerText);
    if (!typed || typed === (existing?.answer_text ?? "")) return;
    const t = setTimeout(() => void save(false, false, true), 5000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answerText, activeQ?.id, locked, busy, existing?.answer_text]);

  if (loadError) return <LoadErrorScreen message={loadError} />;
  if (!assignment || !activeQ) return <LoadingScreen label="Loading assignment…" />;

  async function save(submitFinal: boolean, pasteAttempt = false, quiet = false) {
    if (!activeQ || !studentId || busy) return;
    setBusy(true);
    if (!quiet) setBanner(null);
    setAutoSaved(false);
    const row = {
      assignment_id: assignment!.id,
      question_id: activeQ.id,
      student_id: studentId,
      answer_text: cleanText(answerText),
      status: submitFinal ? "submitted" : "draft",
      paste_attempts: (existing?.paste_attempts ?? 0) + (pasteAttempt ? 1 : 0),
    };
    const supabase = getSupabaseClient()!;
    const { error } = existing
      ? await supabase.from("assignment_submissions").update(row).eq("id", existing.id)
      : await supabase.from("assignment_submissions").insert(row);
    if (error) {
      setBanner({ type: "err", text: error.message || "Your answer was not saved." });
    } else {
      const fresh = await loadSubs(studentId);
      if (quiet) setAutoSaved(true);
      else setBanner({ type: "ok", text: submitFinal ? "Answer submitted." : "Draft saved." });
      if (submitFinal) {
        // AS-20: after submitting, the next question that is not yet submitted opens.
        const next = assignment!.questions.find((q) => q.id !== activeQ.id && !isFinal(fresh.find((x) => x.question_id === q.id)));
        if (next) {
          setActiveQId(next.id);
          setAnswerText(fresh.find((x) => x.question_id === next.id)?.answer_text ?? "");
        }
      }
    }
    setBusy(false);
  }

  return (
    <div className="flex min-h-screen justify-center bg-mist p-4 text-ink">
      <div className="w-full max-w-3xl space-y-5 self-start rounded-2xl bg-white p-6 shadow-sm">
        <Link href="/student/" className="inline-flex items-center gap-1 text-xs font-bold text-slate">
          <ArrowLeft className="h-3.5 w-3.5" /> My courses
        </Link>
        <div>
          <span className="rounded-full bg-sky-tint px-2.5 py-0.5 text-[10px] font-bold uppercase text-slate">
            Assignment
          </span>
          <h1 className="mt-1 text-xl font-black">{assignment.title}</h1>
          {assignment.dueAt && (
            <p className="text-xs text-muted">
              Due: {new Date(assignment.dueAt).toLocaleString()}
              {timeLeftLabel(assignment.dueAt, now) && <strong className={phase === "open" ? "ml-2 text-clay" : "ml-2"}>{timeLeftLabel(assignment.dueAt, now)}</strong>}
            </p>
          )}
          {assignment.instructions && <p className="mt-2 text-sm text-muted">{assignment.instructions}</p>}
          {phase !== "open" && (
            <p className="mt-2 text-xs font-bold text-rose">
              {phase === "scheduled" ? "This assignment has not been released yet." : "This assignment is closed: it no longer takes answers."}
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {assignment.questions.map((q, idx) => {
            const sub = subs.find((s) => s.question_id === q.id);
            return (
              <button
                key={q.id}
                type="button"
                onClick={() => {
                  setActiveQId(q.id);
                  setAnswerText(sub?.answer_text ?? "");
                  setBanner(null);
                  setPasteWarning(false);
                }}
                className={`rounded-xl px-3 py-1.5 text-xs font-bold ${
                  q.id === activeQ?.id ? "bg-slate text-white" : "bg-mist text-ink"
                }`}
              >
                Q{idx + 1} ({sub?.status === "draft" ? "draft saved" : sub?.status === "not_submitted" ? "not submitted" : sub?.status ?? "not started"})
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

            <div className="flex flex-wrap gap-1.5">
              {MATH_SYMBOLS.map((sym) => (
                <button
                  key={sym}
                  type="button"
                  disabled={locked}
                  onClick={() => setAnswerText((prev) => `${prev}${sym}`)}
                  className="rounded-lg border border-mist bg-mist/40 px-2.5 py-1 text-xs font-bold hover:bg-sky-tint disabled:opacity-40"
                >
                  {sym}
                </button>
              ))}
            </div>

            {pasteWarning && (
              <div className="flex items-center gap-2 rounded-xl bg-peach-tint px-3 py-2 text-xs font-bold text-rose">
                <AlertTriangle className="h-4 w-4" />
                Paste and drag-and-drop are disabled (AS-17). The attempt is recorded for your teacher.
              </div>
            )}

            <textarea
              rows={6}
              disabled={locked}
              value={isFinal(existing) ? existing!.answer_text : answerText}
              onChange={(e) => setAnswerText(e.target.value)}
              onPaste={(e) => {
                e.preventDefault();
                setPasteWarning(true);
                void save(false, true);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setPasteWarning(true);
                void save(false, true);
              }}
              placeholder="Type your answer here (paste is disabled)…"
              className="w-full rounded-xl border border-mist bg-mist/20 p-3 text-sm"
            />

            {/* AS-18: what the typed mathematics looks like, as the teacher will see it */}
            {/[$\\]/.test(isFinal(existing) ? existing!.answer_text : answerText) && (
              <div aria-label="Preview of your answer" className="rounded-xl border border-dashed border-line bg-white p-3 text-sm">
                <p className="mb-1 text-[10px] font-bold uppercase text-muted">Preview</p>
                <MathText text={isFinal(existing) ? existing!.answer_text : answerText} />
              </div>
            )}
            <p className="text-[11px] text-muted">
              Write mathematics between $ signs, for example {"$\\int_0^1 x\\,dx$"}.
              {existing?.submitted_at && <> Submitted {new Date(existing.submitted_at).toLocaleString()}.</>}
              {autoSaved && !existing?.submitted_at && <> Draft saved automatically.</>}
            </p>

            {banner && (
              <div
                role="status"
                className={`flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold ${
                  banner.type === "ok" ? "bg-sage-tint text-deep-sage" : "bg-peach-tint text-rose"
                }`}
              >
                {banner.type === "ok" ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
                {banner.text}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={locked || busy}
                onClick={() => void save(false)}
                className="rounded-xl border border-mist px-4 py-2 text-xs font-bold text-muted disabled:opacity-40"
              >
                Save draft
              </button>
              <button
                type="button"
                disabled={locked || busy || !answerText.trim()}
                onClick={() => void save(true)}
                className="rounded-xl bg-sage px-4 py-2 text-xs font-bold text-white disabled:opacity-40"
              >
                {isFinal(existing) ? "Submitted" : "Submit answer"}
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
    <Suspense fallback={<LoadingScreen label="Loading assignment…" />}>
      <StudentAssignmentAnswerInner />
    </Suspense>
  );
}
