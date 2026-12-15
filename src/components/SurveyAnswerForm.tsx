"use client";

/** The rating form of a programme survey (GA-6): every PO and PSO rated 1 to 3, with the department's own questions. Answers are anonymous. */
import { useState } from "react";
import type { SurveyForm } from "@/lib/surveys";

const LEVELS = [{ v: 1, label: "Slightly" }, { v: 2, label: "Moderately" }, { v: 3, label: "Highly" }];

export function SurveyAnswerForm({ form, onSubmit }: { form: SurveyForm; onSubmit: (ratings: Record<string, number>, comments: Record<string, string>) => Promise<void> }) {
  const [ratings, setRatings] = useState<Record<string, number>>({});
  const [comments, setComments] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const done = Object.keys(ratings).length;
  return (
    <form data-testid="survey-form" className="space-y-5" onSubmit={async (e) => {
      e.preventDefault();
      if (done === 0) return setError("Please rate at least one outcome.");
      setBusy(true); setError("");
      try { await onSubmit(ratings, comments); } catch (err) { setError(err instanceof Error ? err.message : String(err)); setBusy(false); }
    }}>
      <p className="text-sm text-muted">{form.programme}. Your answers are anonymous. For each outcome, say how well the programme developed it in you (or in the graduates you know). You may skip an outcome you cannot judge.</p>
      {form.intro && <p className="whitespace-pre-line text-sm">{form.intro}</p>}
      <ul className="space-y-3">
        {form.outcomes.map((o) => (
          <li key={o.code} className="rounded-xl border border-line p-3">
            <p className="text-sm"><b>{o.code}</b> {o.statement}</p>
            <fieldset className="mt-2 flex flex-wrap gap-2">
              <legend className="sr-only">Rating for {o.code}</legend>
              {LEVELS.map((l) => (
                <label key={l.v} className={`cursor-pointer rounded-full border px-3 py-1.5 text-sm font-semibold ${ratings[o.code] === l.v ? "border-slate bg-slate text-white" : "border-line"}`}>
                  <input type="radio" name={o.code} className="sr-only" checked={ratings[o.code] === l.v} onChange={() => setRatings({ ...ratings, [o.code]: l.v })} />{l.v} {l.label}
                </label>
              ))}
            </fieldset>
          </li>
        ))}
      </ul>
      {form.questions.map((q) => (
        <label key={q.id} className="block text-sm font-semibold">{q.text}
          <textarea value={comments[q.id] ?? ""} maxLength={1500} onChange={(e) => setComments({ ...comments, [q.id]: e.target.value })} className="mt-1 block w-full rounded-xl border border-line bg-white p-2 font-normal dark:bg-dark-bg" rows={3} />
        </label>
      ))}
      <label className="block text-sm font-semibold">Anything else you would like to say (optional)
        <textarea value={comments.general ?? ""} maxLength={1500} onChange={(e) => setComments({ ...comments, general: e.target.value })} className="mt-1 block w-full rounded-xl border border-line bg-white p-2 font-normal dark:bg-dark-bg" rows={3} />
      </label>
      {error && <p role="alert" className="text-sm font-medium text-rose">{error}</p>}
      <button type="submit" disabled={busy} className="rounded-lg bg-slate px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Sending…" : `Send my answers (${done} of ${form.outcomes.length} rated)`}</button>
    </form>
  );
}
