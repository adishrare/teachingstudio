"use client";

/** The course exit survey: the student rates how well they achieved each course outcome, 1 to 3. */
import { useEffect, useState } from "react";
import { EmptyNote, PanelHeader } from "@/components/student/PanelHeader";
import { myExitSurvey, submitExitSurvey, type ExitSurvey } from "@/lib/student-data";

const CHOICES = [
  { v: 1, label: "Slightly", hint: "I can recall it but not use it yet." },
  { v: 2, label: "Moderately", hint: "I can use it with some help." },
  { v: 3, label: "Fully", hint: "I can use it on my own." },
];

export function SurveyPanel({ courseId }: { courseId: string }) {
  const [survey, setSurvey] = useState<ExitSurvey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    void myExitSurvey(courseId)
      .then((s) => {
        setSurvey(s);
        setAnswers(s.mine ?? {});
        setSaved(Boolean(s.mine));
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load the survey."));
  }, [courseId]);

  if (error) return <EmptyNote>{error}</EmptyNote>;
  if (!survey) return <p className="text-sm text-muted">Loading…</p>;

  const complete = survey.cos.length > 0 && survey.cos.every((c) => answers[c.id]);

  async function send() {
    setBusy(true);
    setError(null);
    try {
      await submitExitSurvey(courseId, answers);
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send. Please try again.");
    }
    setBusy(false);
  }

  return (
    <div className="space-y-5">
      <PanelHeader title="Course exit survey" note="How well did you achieve each outcome of this course? Your answers go to your teacher only as a class average, never with your name." />
      {!survey.isOpen && !survey.mine && <EmptyNote>The survey is not open yet. Your teacher will open it near the end of the course.</EmptyNote>}
      {!survey.isOpen && survey.mine && <p className="rounded-xl bg-sage-tint px-4 py-3 text-sm text-deep-sage">The survey is closed. Thank you, your answers were counted.</p>}
      {(survey.isOpen || survey.mine) && survey.cos.length > 0 && (
        <ol className="space-y-4">
          {survey.cos.map((c) => (
            <li key={c.id} className="rounded-2xl border border-line p-4">
              <fieldset disabled={!survey.isOpen}>
                <legend className="text-sm">
                  <span className="font-black">{c.code}</span> {c.statement}
                </legend>
                <div className="mt-3 grid gap-2 sm:grid-cols-3">
                  {CHOICES.map((o) => (
                    <label
                      key={o.v}
                      className={`cursor-pointer rounded-xl border px-3 py-2 text-sm ${answers[c.id] === o.v ? "border-clay bg-peach-tint font-bold" : "border-line"} ${survey.isOpen ? "" : "opacity-70"}`}
                    >
                      <input type="radio" name={c.id} className="sr-only" checked={answers[c.id] === o.v} onChange={() => { setSaved(false); setAnswers({ ...answers, [c.id]: o.v }); }} />
                      <span className="block">{o.v} · {o.label}</span>
                      <span className="block text-xs font-normal text-muted">{o.hint}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </li>
          ))}
        </ol>
      )}
      {survey.isOpen && survey.cos.length > 0 && (
        <div className="flex items-center gap-3">
          <button type="button" onClick={() => void send()} disabled={!complete || busy} className="rounded-lg bg-ink px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
            {busy ? "Sending…" : survey.mine ? "Update my answers" : "Send my answers"}
          </button>
          {saved && <span role="status" className="text-sm text-deep-sage">Saved. You can change your answers until the survey closes.</span>}
          {!complete && <span className="text-xs text-muted">Answer every outcome to send.</span>}
        </div>
      )}
    </div>
  );
}
