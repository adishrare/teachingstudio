"use client";

/**
 * Mastery check (teacher): the 20 objective questions Wingfold Edu writes for each published class note,
 * who has started, passed or ended each one, and a switch to turn a check off.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, RefreshCw } from "lucide-react";
import { MathText } from "@/components/MathText";
import type { Course, WorkspaceState } from "@/lib/store";
import { getSupabaseClient } from "@/lib/supabase";
import { listNotes, type ClassNote } from "@/lib/class-notes";
import { bankItems, generateMastery, listMasteryQuestions, listMasterySets, setMasteryStatus, type MasteryQuestionRow, type MasterySet } from "@/lib/mastery";

interface Props {
  course: Course;
  state: WorkspaceState;
  onApply: (fn: (prev: WorkspaceState) => WorkspaceState) => void;
}

const STATUS: Record<MasterySet["status"], string> = {
  generating: "Writing questions…",
  draft: "Questions written. Check them, then release to students",
  ready: "Released to students",
  failed: "Could not be written",
  off: "Switched off",
};

export function MasteryPanel({ course, state, onApply }: Props) {
  const online = Boolean(getSupabaseClient());
  const [sets, setSets] = useState<MasterySet[] | null>(null);
  const [notes, setNotes] = useState<ClassNote[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ id: string; rows: MasteryQuestionRow[] } | null>(null);
  const mirrored = useRef(new Set<string>());

  const refresh = useCallback(async () => {
    try {
      const [s, n] = await Promise.all([listMasterySets(course.id), listNotes(course.id)]);
      setSets(s);
      setNotes(n);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSets((x) => x ?? []);
    }
  }, [course.id]);

  useEffect(() => {
    if (online) void refresh();
    else setSets([]);
  }, [online, refresh]);

  // Each live check's questions also go to the question bank, once (source "mastery:<set>:<slot>.<version>").
  useEffect(() => {
    if (!sets) return;
    const topicCos = new Map(state.topics.filter((t) => t.courseId === course.id).map((t) => [t.id, t.coIds[0]] as const));
    const firstCo = state.courseOutcomes.find((c) => c.courseId === course.id)?.id;
    for (const s of sets) {
      if ((s.status !== "ready" && s.status !== "draft") || mirrored.current.has(s.id)) continue;
      mirrored.current.add(s.id);
      void listMasteryQuestions(s.id)
        .then((rows) => {
          const items = bankItems(rows.filter((r) => r.variant === 0), s, course.id, topicCos.get(s.topicIds[0] ?? "") ?? firstCo, state.questions, () => crypto.randomUUID());
          if (items.length) onApply((prev) => ({ ...prev, questions: [...prev.questions, ...items.filter((i) => !prev.questions.some((q) => q.sourceRef === i.sourceRef))] }));
        })
        .catch(() => mirrored.current.delete(s.id));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sets]);

  async function make(note: ClassNote, force: boolean) {
    setBusy(note.id);
    setError(null);
    try {
      await generateMastery(course.id, note.id, force);
      if (force) mirrored.current.clear();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(null);
    await refresh();
  }

  async function toggle(s: MasterySet) {
    setBusy(s.id);
    try {
      await setMasteryStatus(s.id, s.status === "ready" ? "off" : "ready");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(null);
    await refresh();
  }

  async function view(s: MasterySet) {
    if (open?.id === s.id) return setOpen(null);
    try {
      setOpen({ id: s.id, rows: await listMasteryQuestions(s.id) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const approved = notes.filter((n) => n.status === "approved");
  const fromGuests = (sets ?? []).filter((s) => s.classNoteId === null && s.addedBy);
  const setOf = (n: ClassNote) => sets?.find((s) => s.classNoteId === n.id);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold">Mastery check</h2>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          For a class note you choose, Wingfold Edu writes 20 objective questions in one AI request (the note&apos;s own practice questions become the first ones) and saves them in your question bank. You check them and release the check; students then see a notice on their dashboard and answer in their own random order. With {sets?.[0]?.passPercent ?? 80}% right they pass; with
          less, only the wrong ones come back as new questions. A student can also end the check early, and what is right so far counts. The next topic&apos;s materials open once the check is done <em>and</em> that topic&apos;s class has been
          taken. No marks are given; students are ranked.
        </p>
      </div>
      {!online && <p className="rounded-lg bg-mist p-3 text-sm text-muted">The Mastery check works when Wingfold Edu is connected to its database. In this offline preview there is nothing to show.</p>}
      {error && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
          {error}
        </p>
      )}
      {online && sets === null && <p className="text-sm text-muted">Loading…</p>}
      {online && sets && approved.length === 0 && <p className="rounded-lg border border-line p-4 text-sm text-muted">Publish a class note (Lectures and class notes) and its Mastery check appears here.</p>}
      <ul className="space-y-3">
        {approved.map((n) => {
          const s = setOf(n);
          const title = s?.title || n.topicIds.map((id) => state.topics.find((t) => t.id === id)?.title).filter(Boolean).join(", ") || "Class note";
          return (
            <li key={n.id} className="rounded-xl border border-line bg-white p-4 dark:bg-dark-card">
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{title}</p>
                  <p className="text-xs text-muted">
                    {s ? (
                      <>
                        {STATUS[s.status]}
                        {(s.status === "ready" || s.status === "draft" || s.status === "off") && ` · ${s.questions} questions · ${s.started} started · ${s.passed} passed · ${s.forced} ended early`}
                        {s.status === "failed" && s.error ? ` · ${s.error}` : ""}
                      </>
                    ) : (
                      "No check yet"
                    )}
                  </p>
                </div>
                {busy === n.id || busy === s?.id ? (
                  <Loader2 className="h-4 w-4 animate-spin text-muted" aria-label="Working" />
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {s && s.status !== "failed" && s.status !== "generating" && (
                      <button type="button" onClick={() => void view(s)} className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold hover:bg-mist">
                        {open?.id === s.id ? "Hide questions" : "Questions"}
                      </button>
                    )}
                    {s && s.status === "draft" && (
                      <button type="button" onClick={() => void toggle(s)} className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90">
                        Release to students
                      </button>
                    )}
                    {s && (s.status === "ready" || s.status === "off") && (
                      <button type="button" onClick={() => void toggle(s)} className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold hover:bg-mist">
                        {s.status === "ready" ? "Switch off" : "Switch on"}
                      </button>
                    )}
                    {(!s || s.status === "failed" || (s.started === 0 && s.status !== "generating")) && (
                      <button type="button" onClick={() => void make(n, Boolean(s))} className="inline-flex items-center gap-1 rounded-lg bg-slate px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90">
                        <RefreshCw className="h-3 w-3" /> {s ? (s.status === "failed" ? "Try again" : "Write new questions") : "Create questions"}
                      </button>
                    )}
                  </div>
                )}
              </div>
              {open?.id === s?.id && open && (
                <ol className="mt-4 space-y-3 border-t border-line pt-3 text-sm">
                  {open.rows
                    .filter((r) => r.variant === 0)
                    .map((r) => (
                      <li key={r.id}>
                        <p className="font-medium">
                          {r.slot}. {r.text}
                        </p>
                        <ul className="mt-1 space-y-0.5 pl-4">
                          {r.options.map((o, i) => (
                            <li key={i} className={i === r.correctIndex ? "font-semibold text-emerald-700" : "text-muted"}>
                              {String.fromCharCode(65 + i)}. {o} {i === r.correctIndex && <CheckCircle2 className="inline h-3.5 w-3.5" aria-label="Correct" />}
                            </li>
                          ))}
                        </ul>
                        <p className="mt-1 text-xs text-muted">{open.rows.filter((x) => x.slot === r.slot).length - 1} spare version for retries.</p>
                      </li>
                    ))}
                </ol>
              )}
            </li>
          );
        })}
      </ul>
      {fromGuests.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-base font-bold">Added by collaborators</h3>
          <p className="text-sm text-muted">Questions a guest collaborator wrote or uploaded. Read them, then release the check to students. They do not lock any topic.</p>
          <ul className="space-y-3">
            {fromGuests.map((s) => (
              <li key={s.id} className="rounded-xl border border-line bg-white p-4 dark:bg-dark-card">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{s.title}</p>
                    <p className="text-xs text-muted">
                      By {s.addedBy} · {STATUS[s.status]} · {s.questions} questions · {s.started} started · {s.passed} passed
                    </p>
                  </div>
                  {busy === s.id ? (
                    <Loader2 className="h-4 w-4 animate-spin text-muted" aria-label="Working" />
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => void view(s)} className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold hover:bg-mist">
                        {open?.id === s.id ? "Hide questions" : "Questions"}
                      </button>
                      {s.status === "draft" && (
                        <button type="button" onClick={() => void toggle(s)} className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90">
                          Release to students
                        </button>
                      )}
                      {(s.status === "ready" || s.status === "off") && (
                        <button type="button" onClick={() => void toggle(s)} className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold hover:bg-mist">
                          {s.status === "ready" ? "Switch off" : "Switch on"}
                        </button>
                      )}
                    </div>
                  )}
                </div>
                {open?.id === s.id && (
                  <ol className="mt-4 space-y-3 border-t border-line pt-3 text-sm">
                    {open.rows.filter((r) => r.variant === 0).map((r) => (
                      <li key={r.id}>
                        <p className="font-medium">{r.slot}. <MathText text={r.text} /></p>
                        <ul className="mt-1 space-y-0.5 pl-4">
                          {r.options.map((o, i) => (
                            <li key={i} className={i === r.correctIndex ? "font-semibold text-emerald-700" : "text-muted"}>
                              {String.fromCharCode(65 + i)}. <MathText text={o} /> {i === r.correctIndex && <CheckCircle2 className="inline h-3.5 w-3.5" aria-label="Correct" />}
                            </li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ol>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
