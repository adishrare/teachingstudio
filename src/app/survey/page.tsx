"use client";

/** The single-use survey link for alumni and employers (GA-6): no account needed. */
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PublicHeader } from "@/components/PublicHeader";
import { PublicFooter } from "@/components/PublicFooter";
import { SurveyAnswerForm } from "@/components/SurveyAnswerForm";
import { publicSurvey, submitPublic, type SurveyForm } from "@/lib/surveys";

function Inner() {
  const token = useSearchParams().get("t") ?? "";
  const [form, setForm] = useState<SurveyForm | null>(null);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  useEffect(() => { publicSurvey(token).then(setForm).catch((e) => setError(e instanceof Error ? e.message : String(e))); }, [token]);
  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      {error && <p role="alert" className="rounded-xl bg-peach-tint p-4 text-sm text-rose">{error}</p>}
      {!form && !error && <p className="text-sm text-muted">Opening the survey…</p>}
      {form && !sent && (
        <>
          <h1 className="mb-1 text-2xl font-extrabold">{form.title}</h1>
          <SurveyAnswerForm form={form} onSubmit={async (r, c) => { await submitPublic(token, r, c); setSent(true); }} />
        </>
      )}
      {sent && <p role="status" className="rounded-xl bg-sage-tint p-4 text-sm font-semibold text-deep-sage">Thank you. Your answers were saved, and this link cannot be used again.</p>}
    </main>
  );
}

export default function SurveyPage() {
  return (
    <>
      <PublicHeader />
      <Suspense fallback={<p className="p-8 text-sm">Loading…</p>}><Inner /></Suspense>
      <PublicFooter />
    </>
  );
}
