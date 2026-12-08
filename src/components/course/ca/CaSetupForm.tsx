"use client";

import { useMemo, useState } from "react";
import { Loader2, PenLine, Sparkles } from "lucide-react";
import {
  MESSAGES,
  defaultCoIds,
  existingStems,
  generateSet,
  sourceLabeller,
  toDraftQuestions,
  topicChoices,
  type Stage,
  type Usage,
} from "@/lib/ai-questions";
import { caEditLevel } from "@/lib/continuous-assessment";
import { cleanText, createId, type CASession, type Course, type WorkspaceState } from "@/lib/store";
import { isSupabaseConfigured } from "@/lib/supabase";
import { inputCls, primaryBtn, secondaryBtn } from "../ui";

const fmt = (n: number) => n.toLocaleString("en-IN");

/** One line on what the AI used, so the teacher can see the saving (3.15.5). */
export function usageLine(u: Usage, cached: boolean): string {
  if (u.calls === 0) return cached ? "Reused an identical earlier set: no AI call was needed." : "No AI call was needed.";
  const reused = u.cached > 0 ? ` (${fmt(u.cached)} of them reused from the AI service's cache)` : "";
  return `AI: ${u.calls} call${u.calls === 1 ? "" : "s"}, ${fmt(u.input)} tokens read${reused}, ${fmt(u.output)} written.`;
}

export function CaSetupForm({
  course,
  state,
  mode,
  groupId,
  editing,
  onCancel,
  onDone,
  onUpdateState,
  onApply,
}: {
  course: Course;
  state: WorkspaceState;
  mode: "theory" | "lab";
  groupId?: string;
  /** Edit this assessment instead of creating one. */
  editing?: CASession;
  onCancel: () => void;
  /** After create or save: open this assessment, with a message for the banner. */
  onDone: (sessionId: string, message: string, openReview: boolean) => void;
  onUpdateState: (next: WorkspaceState) => void;
  onApply?: (fn: (prev: WorkspaceState) => WorkspaceState) => void;
}) {
  const level = editing ? caEditLevel(editing) : "full";
  const choices = useMemo(() => topicChoices(state, course.id), [state, course.id]);
  const cos = state.courseOutcomes.filter((c) => c.courseId === course.id);

  const [title, setTitle] = useState(editing?.title ?? (mode === "lab" ? "Lab check" : "Lecture quick check"));
  const [date, setDate] = useState(editing?.date ?? new Date().toISOString().slice(0, 10));
  const [topicIds, setTopicIds] = useState<string[]>(editing?.topicIds ?? []);
  const [timeSec, setTimeSec] = useState(editing?.defaultTimeSec ?? 30);
  const [qrSec, setQrSec] = useState(editing?.qrRotationSec ?? 10);
  const [labStage, setLabStage] = useState<"pre" | "post">(editing?.labStage ?? "pre");
  const [autoAttendance, setAutoAttendance] = useState(editing?.autoAttendance ?? true);
  const [negative, setNegative] = useState(editing?.negativeMarking ?? false);
  // CA-3, CA-4, CA-7: number of questions, CO filter and Bloom's mix
  const [count, setCount] = useState(mode === "lab" ? 10 : 20);
  const [maxLowPct, setMaxLowPct] = useState(40);
  const [coIds, setCoIds] = useState<string[] | null>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [error, setError] = useState("");

  const chosenCoIds = coIds ?? defaultCoIds(state, course.id, topicIds);
  const busy = stage !== null;
  const online = isSupabaseConfigured;

  function toggleTopic(id: string) {
    setTopicIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    setCoIds(null); // CO default follows the topics until the teacher changes it
  }

  function check(forAi: boolean): string {
    if (!cleanText(title)) return "Give the assessment a title.";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "Enter the date.";
    if (level === "title") return "";
    if (timeSec < 15 || timeSec > 120) return "Time per question must be 15 to 120 seconds.";
    if (qrSec < 5 || qrSec > 15) return "QR rotation must be 5 to 15 seconds.";
    if (mode === "lab" && !groupId && !editing) return "Choose a laboratory group first.";
    if (forAi) {
      if (!topicIds.length) return "Choose at least one topic that has material.";
      if (!Number.isInteger(count) || count < 5 || count > 50) return "Number of questions must be 5 to 50.";
      if (maxLowPct < 0 || maxLowPct > 100) return "The BL1–2 share must be 0 to 100%.";
      if (!chosenCoIds.length) return "Choose at least one CO.";
    }
    return "";
  }

  function sessionFields(): Partial<CASession> {
    if (level === "title") return { title: cleanText(title), date };
    return {
      title: cleanText(title),
      date,
      topicIds,
      defaultTimeSec: timeSec,
      qrRotationSec: qrSec,
      negativeMarking: negative,
      autoAttendance,
      labStage: mode === "lab" ? labStage : undefined,
    };
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    const msg = check(false);
    if (msg) return setError(msg);
    if (editing) {
      onUpdateState({ ...state, caSessions: state.caSessions.map((s) => (s.id === editing.id ? { ...s, ...sessionFields() } : s)) });
      onDone(editing.id, `Saved "${cleanText(title)}".`, false);
      return;
    }
    const s = newSession([]);
    onUpdateState({ ...state, caSessions: [...state.caSessions, s] });
    onDone(s.id, "Assessment created. Add questions by hand below, or generate them with AI.", true);
  }

  function newSession(questionIds: string[]): CASession {
    return {
      id: createId(),
      courseId: course.id,
      mode,
      groupId: mode === "lab" ? groupId : undefined,
      questionIds,
      state: "draft",
      currentQuestionIndex: 0,
      title: cleanText(title),
      date,
      topicIds,
      defaultTimeSec: timeSec,
      qrRotationSec: qrSec,
      negativeMarking: negative,
      autoAttendance,
      labStage: mode === "lab" ? labStage : undefined,
    };
  }

  async function generate() {
    const msg = check(true);
    if (msg) return setError(msg);
    if (!online) return setError(MESSAGES.offline);
    setError("");
    const titles = new Map(choices.map((c) => [c.id, c.title]));
    const coCodes = cos.filter((c) => chosenCoIds.includes(c.id)).map((c) => c.code);
    try {
      const r = await generateSet(
        { courseId: course.id, topicIds, count, maxLowPct, coCodes, avoid: existingStems(state, course.id, topicIds) },
        titles,
        setStage
      );
      const syllabusTopicIds = new Set(choices.filter((c) => c.syllabus).map((c) => c.id));
      const qs = toDraftQuestions(r.items, {
        courseId: course.id,
        cos,
        topicIds,
        syllabusTopicIds,
        newId: createId,
        sourceLabel: sourceLabeller(state, course.id),
      });
      if (!qs.length) throw new Error("The AI did not return usable questions. Try again, or add questions by hand.");
      const target = editing ?? newSession([]);
      const sessionId = target.id;
      const apply = (prev: WorkspaceState): WorkspaceState => {
        const notes = prev.topicNotes.filter((n) => !r.notes.some((m) => m.courseId === n.courseId && m.topicId === n.topicId));
        const exists = prev.caSessions.some((s) => s.id === sessionId);
        const caSessions = exists
          ? prev.caSessions.map((s) =>
              s.id === sessionId ? { ...s, ...sessionFields(), state: "draft" as const, questionIds: [...s.questionIds, ...qs.map((q) => q.id)] } : s
            )
          : [...prev.caSessions, { ...target, questionIds: qs.map((q) => q.id) }];
        return { ...prev, questions: [...prev.questions, ...qs], caSessions, topicNotes: [...notes, ...r.notes] };
      };
      if (onApply) onApply(apply);
      else onUpdateState(apply(state));
      const parts = [`${qs.length} question${qs.length === 1 ? "" : "s"} drafted. Review them, then Approve. Students cannot see them until the assessment starts.`];
      if (r.shortBy > 0) parts.push(`${r.shortBy} could not be produced${r.failed[0] ? ` (${r.failed[0]})` : ""}; add them by hand or regenerate.`);
      if (r.skipped.length) parts.push(`Not read: ${r.skipped.slice(0, 3).join(", ")}.`);
      parts.push(usageLine(r.usage, r.cached));
      onDone(sessionId, parts.join(" "), true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setStage(null);
    }
  }

  const fieldsLocked = level !== "full" || busy;
  const grouped = useMemo(() => {
    const m = new Map<string, typeof choices>();
    for (const c of choices) m.set(c.module, [...(m.get(c.module) ?? []), c]);
    return [...m];
  }, [choices]);

  return (
    <form onSubmit={save} noValidate className="space-y-5 rounded-xl border border-line p-5" aria-label={editing ? "Edit assessment" : "New assessment"}>
      <div>
        <h2 className="text-base font-bold">{editing ? `Edit “${editing.title}”` : "New continuous assessment"}</h2>
        {level === "title" && (
          <p className="mt-1 text-xs text-muted">This assessment has been held, so only its title and date can change. Its questions and results stay as they were.</p>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-[1fr_10rem_10rem]">
        <label className="text-xs font-semibold">
          Title
          <input className={`${inputCls} mt-1 w-full`} value={title} onChange={(e) => setTitle(e.target.value)} disabled={busy} />
        </label>
        <label className="text-xs font-semibold">
          Date
          <input type="date" className={`${inputCls} mt-1 w-full`} value={date} onChange={(e) => setDate(e.target.value)} disabled={busy} />
        </label>
        <label className="text-xs font-semibold">
          Seconds per question
          <input type="number" min={15} max={120} className={`${inputCls} mt-1 w-full`} value={timeSec} onChange={(e) => setTimeSec(Number(e.target.value))} disabled={fieldsLocked} />
        </label>
      </div>

      {level === "full" && (
        <fieldset className="space-y-2" disabled={busy}>
          <legend className="text-xs font-semibold">Topics (from Study Materials)</legend>
          {choices.length === 0 ? (
            <p className="text-xs text-muted">No topics yet. Add the syllabus, then put files, notes or links under its topics in Study Materials.</p>
          ) : (
            <div className="space-y-3">
              {grouped.map(([module, list]) => (
                <div key={module}>
                  <p className="mb-1 text-[11px] font-semibold text-muted">{module}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {list.map((c) => {
                      const on = topicIds.includes(c.id);
                      return (
                        <label
                          key={c.id}
                          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs ${
                            on ? "border-slate bg-slate text-white" : "border-line"
                          } ${c.usable ? "" : "cursor-not-allowed opacity-50"}`}
                          title={c.usable ? `${c.items} item${c.items === 1 ? "" : "s"}` : c.note}
                        >
                          <input type="checkbox" className="sr-only" checked={on} disabled={!c.usable} onChange={() => toggleTopic(c.id)} aria-label={c.title} />
                          {c.title}
                          <span className={on ? "text-white/80" : "text-muted"}>{c.usable ? `· ${c.items}` : `· ${c.note}`}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </fieldset>
      )}

      {level === "full" && !editing && (
        <fieldset className="space-y-3 rounded-lg bg-mist/40 p-4 dark:bg-dark-bg" disabled={busy}>
          <legend className="sr-only">AI questions</legend>
          <div className="flex flex-wrap gap-4">
            <label className="text-xs font-semibold">
              Number of questions (5–50)
              <input type="number" min={5} max={50} className={`${inputCls} mt-1 block w-28`} value={count} onChange={(e) => setCount(Number(e.target.value))} />
            </label>
            <label className="text-xs font-semibold">
              BL1–2 (recall, understand) at most
              <span className="mt-1 flex items-center gap-1">
                <input type="number" min={0} max={100} step={5} className={`${inputCls} w-24`} value={maxLowPct} onChange={(e) => setMaxLowPct(Number(e.target.value))} aria-label="BL1–2 at most, percent" />
                <span className="text-muted">%; the rest BL3–4</span>
              </span>
            </label>
          </div>
          {cos.length > 0 && (
            <div>
              <p className="text-xs font-semibold">COs to test</p>
              <div className="mt-1 flex flex-wrap gap-3">
                {cos.map((c) => (
                  <label key={c.id} className="inline-flex items-center gap-1.5 text-xs" title={c.statement}>
                    <input
                      type="checkbox"
                      checked={chosenCoIds.includes(c.id)}
                      onChange={() =>
                        setCoIds((chosenCoIds.includes(c.id) ? chosenCoIds.filter((x) => x !== c.id) : [...chosenCoIds, c.id]))
                      }
                    />
                    {c.code} <span className="text-muted">(up to BL{Math.min(c.bloomLevel, 4)})</span>
                  </label>
                ))}
              </div>
            </div>
          )}
          <p className="text-xs text-muted">
            Questions come only from the chosen topics’ material. The AI first writes short notes for each topic, once, and reuses them
            for later sets until the material changes. You review every question before it is used.
          </p>
        </fieldset>
      )}

      {level === "full" && (
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="inline-flex items-center gap-2">
            <input type="checkbox" checked={autoAttendance} onChange={(e) => setAutoAttendance(e.target.checked)} disabled={busy} />
            Mark attendance from answers (CA-51)
          </label>
          <label className="inline-flex items-center gap-2">
            <input type="checkbox" checked={negative} onChange={(e) => setNegative(e.target.checked)} disabled={busy} />
            Negative marking (−0.25)
          </label>
          {mode === "lab" && (
            <select className={inputCls} value={labStage} onChange={(e) => setLabStage(e.target.value as "pre" | "post")} aria-label="Lab stage" disabled={busy}>
              <option value="pre">Pre-lab</option>
              <option value="post">Post-lab</option>
            </select>
          )}
          <label className="inline-flex items-center gap-2">
            QR changes every
            <input type="number" min={5} max={15} className={`${inputCls} w-16`} value={qrSec} onChange={(e) => setQrSec(Number(e.target.value))} disabled={busy} aria-label="QR rotation seconds" />
            s
          </label>
        </div>
      )}

      {stage && (
        <p role="status" className="flex items-center gap-2 text-sm text-ink">
          <Loader2 className="h-4 w-4 animate-spin" />
          {stage.step === "notes"
            ? stage.parts
              ? `Reading the material of “${stage.topic}”: part ${stage.part} of ${stage.parts} (lecture videos are read about 15 minutes at a time). Finished parts are kept.`
              : `Preparing notes for “${stage.topic}” (topic ${stage.index} of ${stage.of}). Notes already made are reused.`
            : stage.step === "wait"
              ? `The free AI allows only a few requests a minute. Continuing in ${stage.seconds} s…`
              : `Writing ${count} questions…`}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-rose">
          {error}
        </p>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={secondaryBtn} onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        {editing ? (
          <button type="submit" className={primaryBtn} disabled={busy}>
            Save changes
          </button>
        ) : (
          <>
            <button type="submit" className={secondaryBtn} disabled={busy}>
              <PenLine className="h-4 w-4" /> Create and write questions myself
            </button>
            <button type="button" className={primaryBtn} onClick={generate} disabled={busy} title={online ? undefined : MESSAGES.offline}>
              <Sparkles className="h-4 w-4" /> Generate questions with AI
            </button>
          </>
        )}
      </div>
    </form>
  );
}
