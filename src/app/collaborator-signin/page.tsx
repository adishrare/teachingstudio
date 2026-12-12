"use client";

/** A guest collaborator's sign-in: the email the teacher invited, then a 6-digit code. The same page makes the account on first use. */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { PublicHeader } from "@/components/PublicHeader";
import { PublicFooter } from "@/components/PublicFooter";
import { sendCollaboratorCode } from "@/lib/collab";
import { getSupabaseClient } from "@/lib/supabase";

const field = "w-full rounded-xl border border-mist bg-mist/40 px-3 py-2 text-sm dark:border-dark-bg dark:bg-dark-bg";

export default function CollaboratorSigninPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    if (!agreed) return setMessage({ ok: false, text: "Please accept the Privacy Notice first." });
    setBusy(true);
    if (!sent) {
      const err = await sendCollaboratorCode(email);
      if (err) setMessage({ ok: false, text: err });
      else {
        setSent(true);
        setMessage({ ok: true, text: "We have sent a 6-digit code to your email. It is valid for 10 minutes." });
      }
    } else {
      const sb = getSupabaseClient();
      const token = code.trim();
      const addr = email.trim().toLowerCase();
      let r = await sb!.auth.verifyOtp({ email: addr, token, type: "email" });
      if (r.error) r = await sb!.auth.verifyOtp({ email: addr, token, type: "signup" });
      if (r.error) setMessage({ ok: false, text: "That code is not right or has expired. Please try again, or ask for a new one." });
      else router.push("/collaborator/");
    }
    setBusy(false);
  }

  return (
    <div className="flex min-h-screen flex-col bg-mist/40 text-ink dark:bg-dark-bg dark:text-dark-text">
      <PublicHeader />
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-12">
        <div className="rounded-2xl bg-white p-7 shadow-xs dark:bg-dark-card">
          <h1 className="text-2xl font-black">Guest collaborator sign-in</h1>
          <p className="mt-1 text-xs text-muted">
            A teacher has invited you to a course. Use the same email address the teacher entered for you. We email a code; no password is needed.
          </p>
          <form onSubmit={submit} className="mt-5 space-y-3">
            <label className="block text-xs font-bold">
              Email
              <input required type="email" value={email} disabled={sent} onChange={(e) => setEmail(e.target.value)} autoComplete="email" className={`${field} mt-1 font-normal`} />
            </label>
            {sent && (
              <label className="block text-xs font-bold">
                6-digit code
                <input required inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} className={`${field} mt-1 font-normal`} />
              </label>
            )}
            <label className="flex items-start gap-2 text-xs text-muted">
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 h-4 w-4" />
              <span>I have read the Privacy Notice and agree that my details are used only for this collaboration.</span>
            </label>
            {message && (
              <p role={message.ok ? "status" : "alert"} className={`rounded-xl px-3.5 py-2.5 text-sm font-medium ${message.ok ? "bg-sage-tint text-deep-sage" : "bg-peach-tint text-rose"}`}>
                {message.text}
              </p>
            )}
            <button type="submit" disabled={busy} className="w-full rounded-xl bg-sage px-4 py-2.5 text-sm font-bold text-ink transition hover:opacity-95 disabled:opacity-60">
              {busy ? "Please wait…" : sent ? "Sign in" : "Send me a code"}
            </button>
          </form>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
