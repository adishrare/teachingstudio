"use client";

/** A student's first visit: both roll numbers and the email the institute has for them. */
import { useState } from "react";
import Link from "next/link";
import { PublicHeader } from "@/components/PublicHeader";
import { PublicFooter } from "@/components/PublicFooter";
import { startStudentAccess } from "@/lib/student-access";

const field = "w-full rounded-xl border border-mist bg-mist/40 px-3 py-2 text-sm dark:border-dark-bg dark:bg-dark-bg";

export default function StudentSignupPage() {
  const [inst, setInst] = useState("");
  const [uni, setUni] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ text: string; hint?: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    const r = await startStudentAccess({ instituteRollNo: inst, universityRollNo: uni, email });
    setBusy(false);
    if (r.ok) setSentTo(r.sentTo ?? email);
    else setProblem({ text: r.message ?? "Something went wrong. Please try again.", hint: r.hint });
  }

  return (
    <div className="flex min-h-screen flex-col bg-mist/40 text-ink dark:bg-dark-bg dark:text-dark-text">
      <PublicHeader />
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-12">
        <div className="rounded-2xl bg-white p-7 shadow-xs dark:bg-dark-card">
          <h1 className="text-2xl font-black">Student registration</h1>
          {sentTo ? (
            <div role="status" className="mt-4 space-y-3 text-sm">
              <p className="rounded-xl bg-sage-tint px-3.5 py-3 font-medium text-deep-sage">We have sent a link to {sentTo}. Open it within 30 minutes to confirm your email.</p>
              <p className="text-muted">After you confirm, we email you a 6-digit code to sign in, and you then choose a password. If nothing arrives, look in your spam folder.</p>
            </div>
          ) : (
            <>
              <p className="mt-1 text-xs text-muted">First time here? Enter both roll numbers and the email your teacher or institute has for you. We email a link to that address.</p>
              <form onSubmit={submit} className="mt-5 space-y-3">
                <label className="block text-xs font-bold">
                  College (institute) roll number
                  <input required value={inst} onChange={(e) => setInst(e.target.value)} autoComplete="off" className={`${field} mt-1 font-normal`} />
                </label>
                <label className="block text-xs font-bold">
                  University roll number
                  <input required value={uni} onChange={(e) => setUni(e.target.value)} autoComplete="off" className={`${field} mt-1 font-normal`} />
                </label>
                <label className="block text-xs font-bold">
                  Email
                  <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@institute.edu.in" className={`${field} mt-1 font-normal`} />
                </label>
                <button type="submit" disabled={busy} className="w-full rounded-xl bg-sage px-4 py-2.5 text-sm font-bold text-ink transition hover:opacity-95 disabled:opacity-60">
                  {busy ? "Checking…" : "Send me the link"}
                </button>
              </form>
              {problem && (
                <div role="alert" className="mt-4 rounded-xl bg-peach-tint px-3.5 py-2.5 text-xs font-medium text-rose">
                  {problem.text}
                  {problem.hint && <span className="mt-1 block">The email on record looks like {problem.hint}.</span>}
                </div>
              )}
            </>
          )}
          <p className="mt-5 text-xs text-muted">
            Already registered?{" "}
            <Link href="/login/" className="font-bold text-slate underline dark:text-sky">
              Sign in
            </Link>
          </p>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
