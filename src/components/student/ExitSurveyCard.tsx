"use client";

/** The programme exit survey shown to final-year students on their home page (GA-6). Answers are anonymous. */
import { useEffect, useState } from "react";
import { SurveyAnswerForm } from "@/components/SurveyAnswerForm";
import { myOpenSurveys, submitExit, type SurveyForm } from "@/lib/surveys";

export function ExitSurveyCard() {
  const [list, setList] = useState<SurveyForm[]>([]);
  const [openId, setOpenId] = useState("");
  const [thanks, setThanks] = useState(false);
  useEffect(() => { void myOpenSurveys().then(setList); }, []);
  if (thanks) return <p role="status" className="mb-4 rounded-xl bg-sage-tint p-4 text-sm font-semibold text-deep-sage">Thank you for your exit survey. It was saved without your name.</p>;
  const s = list[0];
  if (!s) return null;
  return (
    <section aria-label="Programme exit survey" className="mb-6 rounded-xl border border-line bg-white p-4 dark:bg-dark-card" data-testid="exit-survey">
      <h2 className="text-base font-bold">{s.title}</h2>
      {openId !== s.id ? (
        <>
          <p className="mt-1 text-sm text-muted">Your department asks final-year students how well the programme developed each outcome. It takes a few minutes and is anonymous.</p>
          <button type="button" onClick={() => setOpenId(s.id!)} className="mt-3 rounded-lg bg-slate px-4 py-2 text-sm font-semibold text-white">Answer the survey</button>
        </>
      ) : (
        <div className="mt-3"><SurveyAnswerForm form={s} onSubmit={async (r, c) => { await submitExit(s.id!, r, c); setThanks(true); }} /></div>
      )}
    </section>
  );
}
