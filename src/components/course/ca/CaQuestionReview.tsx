"use client";

import { useId, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, MonitorPlay, Pencil, Plus, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import { BLOOM_LEVELS, DEFAULT_VERB_BANK, deriveBand, validateAssessableItem, type BloomLevel } from "@/lib/assessment-framework";
import {
  MESSAGES,
  bloomMix,
  coCoverage,
  existingStems,
  generateSet,
  sourceLabeller,
  toDraftQuestions,
  topicChoices,
} from "@/lib/ai-questions";
import { afterQuestionEdit, caEditLevel, removeCaQuestion } from "@/lib/continuous-assessment";
import { cleanText, createId, type CASession, type Course, type CourseOutcome, type QuestionItem, type WorkspaceState } from "@/lib/store";
import { isSupabaseConfigured } from "@/lib/supabase";
import { dangerQuietBtn, inputCls, primaryBtn, quietBtn, secondaryBtn, smallInputCls } from "../ui";
import { usageLine } from "./CaSetupForm";

type Draft = Omit<QuestionItem, "id" | "courseId" | "status" | "createdBy" | "marks">;

const emptyDraft = (coId: string, timeSec: number): Draft => ({
  coId,
  text: "",
  options: ["", "", "", ""],
  correctIndex: 0,
  explanation: "",
  bloomLevel: 3,
  verb: "calculate",
  timeSec,
});

/** Checks a question against the framework (AF-1 to AF-3, CA rules). Returns an error message or "". */
function problem(d: Draft, cos: CourseOutcome[]): string {
  const co = cos.find((c) => c.id === d.coId);
  if (!co) return "Choose a CO.";
  if (cleanText(d.text).length < 5) return "Write the question.";
  const opts = d.options.map((o) => cleanText(o));
  if (opts.some((o) => !o)) return "Fill in all four options.";
  if (new Set(opts.map((o) => o.toLowerCase())).size < 4) return "Two options are the same.";
  if (d.timeSec < 15 || d.timeSec > 120) return "Time must be 15 to 120 seconds.";
  const blocking = validateAssessableItem({
    coId: co.id,
    coMaxBloomLevel: co.bloomLevel,
    bloomLevel: d.bloomLevel,
    verb: d.verb,
    marks: 1,
    component: "continuous_assessment",
    questionType: "mcq",
  }).find((i) => i.severity === "error");
  return blocking ? `${blocking.ruleId}: ${blocking.message}` : "";
}

function QuestionEditor({
  initial,
  cos,
  submitLabel,
  onSave,
  onCancel,
}: {
  initial: Draft;
  cos: CourseOutcome[];
  submitLabel: string;
  onSave: (d: Draft) => void;
  onCancel?: () => void;
}) {
  const [d, setD] = useState<Draft>(initial);
  const [err, setErr] = useState("");
  const group = useId();
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  return (
    <form
      noValidate
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        const p = problem(d, cos);
        if (p) return setErr(p);
        setErr("");
        onSave({
          ...d,
          text: cleanText(d.text),
          options: d.options.map((o) => cleanText(o)) as Draft["options"],
          explanation: cleanText(d.explanation),
          verb: cleanText(d.verb),
        });
      }}
    >
      <textarea rows={2} className={`${inputCls} w-full`} placeholder="Question" aria-label="Question" value={d.text} onChange={(e) => set({ text: e.target.value })} />
      <div className="grid gap-2 sm:grid-cols-2">
        {d.options.map((o, i) => (
          <label key={i} className="flex items-center gap-2 text-xs">
            <input
              type="radio"
              name={`correct-${group}`}
              checked={d.correctIndex === i}
              onChange={() => set({ correctIndex: i })}
              aria-label={`Option ${String.fromCharCode(65 + i)} is correct`}
            />
            <span className="w-4 font-bold">{String.fromCharCode(65 + i)}</span>
            <input
              className={`${smallInputCls} min-w-0 flex-1`}
              value={o}
              aria-label={`Option ${String.fromCharCode(65 + i)}`}
              onChange={(e) => set({ options: d.options.map((x, j) => (j === i ? e.target.value : x)) as Draft["options"] })}
            />
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <select className={smallInputCls} value={d.coId} onChange={(e) => set({ coId: e.target.value })} aria-label="CO">
          {cos.map((c) => (
            <option key={c.id} value={c.id}>
              {c.code} (up to BL{c.bloomLevel})
            </option>
          ))}
        </select>
        <select
          className={smallInputCls}
          value={d.bloomLevel}
          aria-label="Bloom's level"
          onChange={(e) => {
            const bl = Number(e.target.value) as BloomLevel;
            set({ bloomLevel: bl, verb: DEFAULT_VERB_BANK[bl].includes(d.verb) ? d.verb : (DEFAULT_VERB_BANK[bl][0] ?? "") });
          }}
        >
          {([1, 2, 3, 4] as BloomLevel[]).map((l) => (
            <option key={l} value={l}>
              BL{l} {BLOOM_LEVELS[l].name} ({deriveBand(l)})
            </option>
          ))}
        </select>
        <input className={`${smallInputCls} w-28`} value={d.verb} onChange={(e) => set({ verb: e.target.value })} aria-label="Action verb" placeholder="verb" />
        <label className="inline-flex items-center gap-1">
          <input type="number" min={15} max={120} className={`${smallInputCls} w-16`} value={d.timeSec} onChange={(e) => set({ timeSec: Number(e.target.value) })} aria-label="Seconds" />s
        </label>
      </div>
      <input className={`${inputCls} w-full`} placeholder="One-line explanation shown after the assessment" aria-label="Explanation" value={d.explanation} onChange={(e) => set({ explanation: e.target.value })} />
      {err && (
        <p role="alert" className="text-xs text-rose">
          {err}
        </p>
      )}
      <div className="flex justify-end gap-2">
        {onCancel && (
          <button type="button" className={secondaryBtn} onClick={onCancel}>
            Cancel
          </button>
        )}
        <button type="submit" className={primaryBtn}>
          {submitLabel}
        </button>
      </div>
    </form>
  );
}

export function CaQuestionReview({
  course,
  state,
  session,
  onUpdateState,
  onApply,
  onApprove,
  onLaunch,
  onBanner,
}: {
  course: Course;
  state: WorkspaceState;
  session: CASession;
  onUpdateState: (next: WorkspaceState) => void;
  onApply?: (fn: (prev: WorkspaceState) => WorkspaceState) => void;
  onApprove: () => void;
  onLaunch: () => void;
  onBanner: (b: { type: "ok" | "err"; text: string }) => void;
}) {
  const cos = state.courseOutcomes.filter((c) => c.courseId === course.id);
  const questions = session.questionIds.map((id) => state.questions.find((q) => q.id === id)).filter((q): q is QuestionItem => Boolean(q));
  const editable = caEditLevel(session) === "full";
  const mix = bloomMix(questions);
  const coverage = coCoverage(questions, cos);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [moreCount, setMoreCount] = useState(5);
  const online = isSupabaseConfigured;
  const usableTopics = topicChoices(state, course.id).filter((t) => t.usable && session.topicIds.includes(t.id));

  const update = (fn: (prev: WorkspaceState) => WorkspaceState) => (onApply ? onApply(fn) : onUpdateState(fn(state)));

  function saveEdit(q: QuestionItem, d: Draft) {
    update((prev) => ({
      ...prev,
      questions: prev.questions.map((x) => (x.id === q.id ? { ...x, ...d, status: "draft" } : x)),
      caSessions: prev.caSessions.map((s) => (s.id === session.id ? afterQuestionEdit(s) : s)),
    }));
    setEditingId(null);
    onBanner({ type: "ok", text: session.state === "approved" ? "Question saved. The set is back in Draft: approve it again before starting." : "Question saved." });
  }

  function addByHand(d: Draft) {
    const q: QuestionItem = { ...d, id: createId(), courseId: course.id, topicId: session.topicIds.find((t) => state.topics.some((x) => x.id === t)), marks: 1, status: "draft", createdBy: "teacher" };
    update((prev) => ({
      ...prev,
      questions: [...prev.questions, q],
      caSessions: prev.caSessions.map((s) => (s.id === session.id ? afterQuestionEdit({ ...s, questionIds: [...s.questionIds, q.id] }) : s)),
    }));
    onBanner({ type: "ok", text: "Question added." });
  }

  function remove(q: QuestionItem, idx: number) {
    if (!window.confirm(`Delete question ${idx + 1}? “${q.text.slice(0, 80)}”`)) return;
    update((prev) => removeCaQuestion(prev, session.id, q.id));
    onBanner({ type: "ok", text: `Question ${idx + 1} deleted.` });
  }

  /** AI: replace one question (same CO and level) or add more, from the same topics' notes. */
  async function ai(kind: "replace" | "more", q?: QuestionItem) {
    if (!online) return onBanner({ type: "err", text: MESSAGES.offline });
    if (!usableTopics.length) return onBanner({ type: "err", text: "This assessment has no topic with material. Edit it and choose topics from Study Materials." });
    setBusyId(kind === "replace" && q ? q.id : "more");
    const titles = new Map(usableTopics.map((t) => [t.id, t.title]));
    const co = q ? cos.find((c) => c.id === q.coId) : undefined;
    try {
      const r = await generateSet(
        {
          courseId: course.id,
          topicIds: usableTopics.map((t) => t.id),
          count: kind === "replace" ? 1 : moreCount,
          maxLowPct: 40,
          coCodes: co ? [co.code] : [],
          avoid: [...new Set([...existingStems(state, course.id, session.topicIds), ...questions.map((x) => x.text)])],
          fresh: true,
          target: q ? { co: co?.code, bl: q.bloomLevel } : undefined,
        },
        titles,
        () => undefined
      );
      const made = toDraftQuestions(r.items, {
        courseId: course.id,
        cos,
        topicIds: session.topicIds,
        syllabusTopicIds: new Set(state.topics.map((t) => t.id)),
        newId: createId,
        sourceLabel: sourceLabeller(state, course.id),
      });
      if (!made.length) throw new Error("The AI did not return a usable question. Try again, or write it by hand.");
      update((prev) => {
        const notes = prev.topicNotes.filter((n) => !r.notes.some((m) => m.courseId === n.courseId && m.topicId === n.topicId));
        let next: WorkspaceState = { ...prev, questions: [...prev.questions, ...made], topicNotes: [...notes, ...r.notes] };
        next = {
          ...next,
          caSessions: next.caSessions.map((s) => {
            if (s.id !== session.id) return s;
            const ids = kind === "replace" && q ? s.questionIds.flatMap((id) => (id === q.id ? [made[0]!.id] : [id])) : [...s.questionIds, ...made.map((m) => m.id)];
            return afterQuestionEdit({ ...s, questionIds: ids });
          }),
        };
        if (kind === "replace" && q && !next.caSessions.some((s) => s.questionIds.includes(q.id))) {
          next = { ...next, questions: next.questions.filter((x) => x.id !== q.id) };
        }
        return next;
      });
      onBanner({
        type: "ok",
        text: `${kind === "replace" ? "Question regenerated." : `${made.length} more question${made.length === 1 ? "" : "s"} added.`} ${usageLine(r.usage, r.cached)}`,
      });
    } catch (e) {
      onBanner({ type: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusyId(null);
    }
  }

  const lowTooHigh = questions.length > 0 && mix.lowPct > 40;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-line p-4">
        <div className="min-w-0">
          <h2 className="text-base font-bold">{session.title}</h2>
          <p className="text-xs text-muted">
            {session.date} · {questions.length} question{questions.length === 1 ? "" : "s"} · {session.state === "draft" ? "Draft: not visible to students" : session.state === "approved" ? "Approved: hidden until you start it" : session.state.replace(/_/g, " ")}
          </p>
          {questions.length > 0 && (
            <div className="mt-2 space-y-1 text-xs" aria-label="Set summary">
              <p>
                Bloom’s mix: {([1, 2, 3, 4] as const).map((l) => `BL${l} ${mix.per[l]}`).join(", ")} ·{" "}
                <span className={lowTooHigh ? "font-semibold text-rose" : ""}>
                  BL1–2 {mix.lowPct}% {lowTooHigh ? "(above the 40% default, CA-7)" : "(within 40%)"}
                </span>
              </p>
              <p>CO coverage: {coverage.map((c) => `${c.code} ${c.count}`).join(", ")}</p>
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {editable && (
            <button type="button" className={primaryBtn} onClick={onApprove} disabled={questions.length === 0}>
              <CheckCircle2 className="h-4 w-4" /> {session.state === "approved" ? "Approved" : "Approve"}
            </button>
          )}
          {session.state === "approved" && (
            <button type="button" className={secondaryBtn} onClick={onLaunch}>
              <MonitorPlay className="h-4 w-4" /> Start / Projector
            </button>
          )}
        </div>
      </div>

      {editable && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={secondaryBtn} onClick={() => setAdding((v) => !v)}>
            <Plus className="h-4 w-4" /> Write a question
          </button>
          <span className="inline-flex items-center gap-1.5">
            <button type="button" className={secondaryBtn} onClick={() => ai("more")} disabled={busyId !== null}>
              {busyId === "more" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Generate more with AI
            </button>
            <input type="number" min={1} max={20} className={`${smallInputCls} w-14`} value={moreCount} onChange={(e) => setMoreCount(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} aria-label="How many more" />
          </span>
        </div>
      )}

      {adding && editable && (
        <div className="rounded-xl border border-line p-4">
          <p className="mb-2 text-sm font-semibold">New question (BL1–BL4, one CO)</p>
          <QuestionEditor initial={emptyDraft(cos[0]?.id ?? "", session.defaultTimeSec)} cos={cos} submitLabel="Add question" onSave={addByHand} onCancel={() => setAdding(false)} />
        </div>
      )}

      {questions.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line p-8 text-center text-sm text-muted">
          No questions yet. Write them yourself, or generate them with AI from the topics’ material.
        </p>
      ) : (
        <ol className="space-y-2" aria-label="Questions">
          {questions.map((q, idx) => {
            const co = cos.find((c) => c.id === q.coId);
            const verbWarn = !DEFAULT_VERB_BANK[q.bloomLevel]?.includes(q.verb.toLowerCase());
            const busy = busyId === q.id;
            return (
              <li key={q.id} className="rounded-xl border border-line p-4 text-sm" aria-label={`Question ${idx + 1}`}>
                {editingId === q.id ? (
                  <QuestionEditor initial={q} cos={cos} submitLabel="Save question" onSave={(d) => saveEdit(q, d)} onCancel={() => setEditingId(null)} />
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate dark:text-sky">
                        Q{idx + 1} · {co?.code ?? "CO?"} · BL{q.bloomLevel} ({deriveBand(q.bloomLevel)}) · {q.verb} · {q.timeSec}s
                        {q.createdBy === "ai" && <span className="ml-2 rounded bg-mist px-1.5 py-0.5 text-[10px] font-semibold text-muted">AI</span>}
                      </span>
                      {editable && (
                        <span className="flex items-center gap-0.5">
                          <button type="button" className={quietBtn} onClick={() => setEditingId(q.id)} aria-label={`Edit question ${idx + 1}`} disabled={busyId !== null}>
                            <Pencil className="h-3.5 w-3.5" /> Edit
                          </button>
                          <button type="button" className={quietBtn} onClick={() => ai("replace", q)} aria-label={`Regenerate question ${idx + 1}`} disabled={busyId !== null}>
                            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Regenerate
                          </button>
                          <button type="button" className={dangerQuietBtn} onClick={() => remove(q, idx)} aria-label={`Delete question ${idx + 1}`} disabled={busyId !== null}>
                            <Trash2 className="h-3.5 w-3.5" /> Delete
                          </button>
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 font-medium">{q.text}</p>
                    <ol className="mt-2 grid gap-1 sm:grid-cols-2">
                      {q.options.map((o, oi) => (
                        <li
                          key={oi}
                          className={`rounded-lg px-2.5 py-1 text-xs ${oi === q.correctIndex ? "bg-sage-tint font-semibold text-deep-sage" : "bg-mist/50 dark:bg-dark-bg"}`}
                        >
                          {String.fromCharCode(65 + oi)}. {o}
                          {oi === q.correctIndex && <span className="sr-only"> (correct)</span>}
                        </li>
                      ))}
                    </ol>
                    {(q.explanation || q.sourceRef) && (
                      <p className="mt-2 text-xs text-muted">
                        {q.explanation}
                        {q.sourceRef && <span className="ml-1">Source: {q.sourceRef}.</span>}
                      </p>
                    )}
                    {verbWarn && (
                      <p className="mt-1 flex items-center gap-1 text-xs text-muted">
                        <AlertTriangle className="h-3.5 w-3.5" /> “{q.verb}” is not in the BL{q.bloomLevel} verb list (AF-2). Check the level.
                      </p>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
