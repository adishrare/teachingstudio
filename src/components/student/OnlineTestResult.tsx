"use client";

/** A student's released result: marks, their own answers, the correct answers and the teacher's comments. Shown only after the teacher releases it. */
import { useEffect, useState } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import { MathText } from "@/components/MathText";
import { myResult, type MyResult } from "@/lib/online-test-exam";

export function OnlineTestResult({ testId }: { testId: string }) {
  const [r, setR] = useState<MyResult | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { void myResult(testId).then((x) => (x.ok ? setR(x.result) : setErr(x.error))); }, [testId]);
  if (err) return <p role="alert" className="text-sm font-semibold text-red-800">{err}</p>;
  if (!r) return <p className="text-sm text-muted">Loading…</p>;
  if (!r.released) return <p data-testid="ot-result-pending" className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">Your teacher is still checking this test. Your marks and the correct answers will appear here once they are released.</p>;
  return (
    <div className="mx-auto max-w-3xl space-y-4" data-testid="ot-my-result">
      <header className="border-b border-line pb-3">
        <h1 className="text-xl font-black">{r.title}</h1>
        <p className="text-sm" data-testid="ot-my-total">You scored <b>{r.total}</b> out of {r.totalMarks} (objective {r.objective}, written {r.descriptive}).</p>
        {r.state === "blocked" && <p className="mt-1 text-xs font-semibold text-amber-900">This test was blocked during the exam, so the marks are for the answers given before that.</p>}
      </header>
      <ol className="space-y-3">{(r.answers ?? []).map((a) => (
        <li key={a.position} className="rounded-2xl border border-line p-4 text-sm" data-testid="ot-my-answer">
          <p className="flex items-start justify-between gap-3 font-semibold"><span><MathText text={a.text} /></span><span className="shrink-0 text-xs">{a.awarded} / {a.marks}</span></p>
          {a.kind === "objective" ? (
            <ul className="mt-2 space-y-1">{(a.options ?? []).map((o, i) => (
              <li key={i} className={`flex items-center gap-2 rounded-lg px-2 py-1 ${i === a.correct ? "bg-deep-sage/15 font-bold" : i === a.answerIndex ? "bg-red-50" : ""}`}>
                {i === a.correct ? <CheckCircle2 className="h-4 w-4 text-deep-sage" aria-label="correct answer" /> : i === a.answerIndex ? <XCircle className="h-4 w-4 text-red-700" aria-label="your answer" /> : <span className="w-4" />}
                <span>{"ABCD"[i]}.</span><MathText text={o} />{i === a.answerIndex && <span className="text-xs text-muted">(your answer)</span>}</li>))}
              {a.answerIndex === null && <li className="text-xs text-muted">You did not answer this question.</li>}</ul>
          ) : (<>
            <p className="mt-2 text-xs font-bold text-muted">Your answer</p>
            <p className="whitespace-pre-wrap rounded-lg bg-sand/30 p-2">{a.answerText || "Not answered."}</p>
            <p className="mt-2 text-xs font-bold text-muted">Correct answer</p>
            <p className="rounded-lg bg-deep-sage/10 p-2"><MathText text={a.modelAnswer} /></p>
            {a.feedback && <p className="mt-2 text-xs"><b>Teacher&apos;s comment:</b> {a.feedback}</p>}
          </>)}
        </li>))}</ol>
    </div>
  );
}
