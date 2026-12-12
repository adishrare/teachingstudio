"use client";

/**
 * Student: take a Mastery check. One question at a time, the answer and why straight after it.
 * 80% passes; below that only the wrong ones come back as new questions; "End now" keeps what is right.
 */
import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, CheckCircle2, XCircle } from "lucide-react";
import { MathText } from "@/components/MathText";
import { StudentShell } from "@/components/student/StudentShell";
import { LoadErrorScreen, LoadingScreen } from "@/components/LoadStatus";
import { answerMastery, forceEndMastery, openMastery, percent, type MasteryAnswerResult, type MasteryView } from "@/lib/mastery";
import { canTeach, getCurrentUser, type CurrentUser } from "@/lib/workspace";

function Inner() {
  const router = useRouter();
  const params = useSearchParams();
  const courseId = params.get("course") ?? "";
  const setId = params.get("set") ?? "";
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [view, setView] = useState<MasteryView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState<number | null>(null);
  const [last, setLast] = useState<MasteryAnswerResult | null>(null);
  /** The question just answered, kept on screen with its explanation. */
  const [lastQ, setLastQ] = useState<MasteryView["questions"][number] | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  /** The round just finished, shown before the next round begins. */
  const [roundEnd, setRoundEnd] = useState<MasteryAnswerResult | null>(null);

  useEffect(() => {
    void (async () => {
      const u = await getCurrentUser();
      if (!u) return router.push("/login/");
      if (canTeach(u)) return router.push("/dashboard/");
      setUser(u);
      try {
        setView(await openMastery(setId));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [router, setId]);

  const index = useMemo(() => (view ? view.questions.findIndex((q) => !q.answered) : -1), [view]);
  const back = `/student/course/?id=${courseId}&section=mastery`;

  if (error) return <LoadErrorScreen message={error} />;
  if (!view || !user) return <LoadingScreen />;

  const pct = percent(view.correctCount, view.total);
  const done = view.status !== "in_progress";
  const q = index >= 0 ? view.questions[index] : null;

  async function check() {
    if (!view || !q || pick === null || busy) return;
    setBusy(true);
    try {
      const r = await answerMastery(view.attemptId, q.qid, pick);
      setLast(r);
      setLastQ({ ...q, answered: { chosen: pick, correct: r.correct, correctIndex: r.correctIndex, explanation: r.explanation } });
      // Show this question as answered; the next round's view arrives with "Continue".
      setView({
        ...view,
        correctCount: r.view.correctCount,
        questions: view.questions.map((x) => (x.qid === q.qid ? { ...x, answered: { chosen: pick, correct: r.correct, correctIndex: r.correctIndex, explanation: r.explanation } } : x)),
      });
      if (r.roundDone) setRoundEnd(r);
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  }

  function next() {
    setPick(null);
    setLast(null);
    setLastQ(null);
    // A passed round goes straight to the result; a short one shows its summary first (see "Continue").
    if (roundEnd && roundEnd.status !== "in_progress") {
      setView(roundEnd.view);
      setRoundEnd(null);
    }
  }

  function nextRound() {
    if (!roundEnd) return;
    setView(roundEnd.view);
    setRoundEnd(null);
  }

  async function endNow() {
    if (!view) return;
    setBusy(true);
    try {
      setView(await forceEndMastery(view.attemptId));
      setConfirmEnd(false);
      setLast(null);
      setRoundEnd(null);
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  }

  const finished = !last && !roundEnd && done;
  const current = last ? lastQ : q;

  return (
    <StudentShell title={view.title || "Mastery check"} userName={user.fullName || user.email}>
      <div className="mx-auto max-w-2xl space-y-6">
        <Link href={back} className="inline-flex items-center gap-1.5 text-xs font-bold text-slate hover:underline dark:text-sky">
          <ArrowLeft className="h-3.5 w-3.5" /> Study materials
        </Link>
        <header>
          <h1 className="text-2xl font-extrabold">Mastery check</h1>
          <p className="mt-1 text-sm text-muted">{view.title}. Answer from what you read in the class note. {view.passPercent}% opens the next topic once its class has been taken.</p>
        </header>

        <div>
          <div className="flex justify-between text-xs font-semibold text-muted">
            <span>
              {view.correctCount} of {view.total} right
            </span>
            <span>{pct}%</span>
          </div>
          <div className="relative mt-1 h-2.5 overflow-hidden rounded-full bg-mist" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Right answers so far">
            <div className="h-full rounded-full bg-slate transition-all" style={{ width: `${pct}%` }} />
            <div className="absolute inset-y-0 w-0.5 bg-ink/60" style={{ left: `${view.passPercent}%` }} title={`${view.passPercent}% to pass`} />
          </div>
        </div>

        {finished ? (
          <section className="rounded-xl border border-line bg-white p-6 text-center dark:bg-dark-card" aria-live="polite">
            <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
            <h2 className="mt-3 text-xl font-bold">{view.status === "passed" ? "You passed the Mastery check" : "Check ended"}</h2>
            <p className="mt-1 text-sm text-muted">
              {view.correctCount} of {view.total} right ({pct}%). {view.status === "passed" ? "" : "What you got right counts."} The next topic&apos;s materials open as soon as its class has been taken.
            </p>
            <Link href={back} className="mt-5 inline-block rounded-lg bg-slate px-4 py-2 text-sm font-semibold text-white hover:opacity-90">
              Go to study materials
            </Link>
          </section>
        ) : roundEnd && !last ? (
          <section className="rounded-xl border border-line bg-white p-6 dark:bg-dark-card" aria-live="polite">
            <h2 className="text-lg font-bold">
              Round {view.round} done: {percent(roundEnd.view.correctCount, view.total)}%
            </h2>
            <p className="mt-1 text-sm text-muted">
              You need {view.passPercent}%. {roundEnd.view.questions.length} {roundEnd.view.questions.length === 1 ? "question comes" : "questions come"} back as new questions on the same ideas. What you have got right stays counted.
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              <button type="button" onClick={nextRound} className="rounded-lg bg-slate px-4 py-2 text-sm font-semibold text-white hover:opacity-90">
                Continue
              </button>
              <button type="button" onClick={() => setConfirmEnd(true)} className="rounded-lg border border-line px-4 py-2 text-sm font-semibold hover:bg-mist">
                End now
              </button>
            </div>
          </section>
        ) : (
          current && (
            <section className="rounded-xl border border-line bg-white p-6 dark:bg-dark-card">
              <p className="text-xs font-semibold text-muted">
                {view.round > 1 ? `Round ${view.round} · ` : ""}Question {view.questions.findIndex((x) => x.qid === current.qid) + 1} of {view.questions.length}
              </p>
              <h2 className="mt-2 text-base font-semibold leading-7"><MathText text={current.text} /></h2>
              <ul className="mt-4 space-y-2" role="radiogroup" aria-label="Options">
                {current.options.map((o, i) => {
                  const a = last ? current.answered : null;
                  const state = a ? (i === a.correctIndex ? "right" : i === a.chosen ? "wrong" : "idle") : pick === i ? "picked" : "idle";
                  return (
                    <li key={i}>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={pick === i}
                        disabled={Boolean(last) || busy}
                        onClick={() => setPick(i)}
                        className={`flex w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left text-sm ${
                          state === "right" ? "border-emerald-600 bg-emerald-50 dark:bg-emerald-950/30" : state === "wrong" ? "border-red-500 bg-red-50 dark:bg-red-950/30" : state === "picked" ? "border-slate bg-mist" : "border-line hover:bg-mist"
                        }`}
                      >
                        <span className="font-bold">{String.fromCharCode(65 + i)}</span>
                        <span className="flex-1"><MathText text={o} /></span>
                        {state === "right" && <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-label="Correct" />}
                        {state === "wrong" && <XCircle className="h-4 w-4 text-red-600" aria-label="Wrong" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {last && (
                <p className="mt-4 rounded-lg bg-mist p-3 text-sm" aria-live="polite">
                  <strong>{last.correct ? "Right." : "Not quite."}</strong> <MathText text={last.explanation} />
                </p>
              )}
              <div className="mt-5 flex flex-wrap items-center gap-3">
                {!last ? (
                  <button type="button" onClick={() => void check()} disabled={pick === null || busy} className="rounded-lg bg-slate px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                    Check answer
                  </button>
                ) : (
                  <button type="button" onClick={next} className="rounded-lg bg-slate px-4 py-2 text-sm font-semibold text-white">
                    {last.roundDone ? "See result" : "Next question"}
                  </button>
                )}
                <button type="button" onClick={() => setConfirmEnd(true)} className="ml-auto text-sm font-semibold text-muted hover:underline">
                  End now
                </button>
              </div>
            </section>
          )
        )}
        {confirmEnd && (
          <div role="dialog" aria-modal="true" aria-label="End the check" className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 p-4">
            <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl dark:bg-dark-card">
              <h2 className="text-lg font-bold">End the check now?</h2>
              <p className="mt-2 text-sm text-muted">Only the {view.correctCount} you have got right count, and you go on to the next topic once its class has been taken. You cannot come back to this check.</p>
              <div className="mt-5 flex justify-end gap-3">
                <button type="button" onClick={() => setConfirmEnd(false)} className="rounded-lg px-3 py-2 text-sm font-semibold text-muted hover:bg-mist">
                  Keep going
                </button>
                <button type="button" disabled={busy} onClick={() => void endNow()} className="rounded-lg bg-slate px-4 py-2 text-sm font-semibold text-white">
                  End now
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </StudentShell>
  );
}

export default function MasteryPage() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <Inner />
    </Suspense>
  );
}
