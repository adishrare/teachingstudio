"use client";

/** The mailed link: confirms the email, then the student signs in with the 6-digit code. */
import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { PublicHeader } from "@/components/PublicHeader";
import { PublicFooter } from "@/components/PublicFooter";
import { getSupabaseClient } from "@/lib/supabase";
import { sendStudentCode, verifyStudentLink } from "@/lib/student-access";

const field = "w-full rounded-xl border border-mist bg-mist/40 px-3 py-2 text-sm tracking-widest dark:border-dark-bg dark:bg-dark-bg";

function Inner() {
  const router = useRouter();
  const token = useSearchParams().get("token") ?? "";
  const [state, setState] = useState<"checking" | "code" | "failed">("checking");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    void (async () => {
      const r = await verifyStudentLink(token);
      if (!r.ok || !r.email) {
        setMessage(r.message ?? "This link is not valid any more.");
        return setState("failed");
      }
      setEmail(r.email);
      const err = await sendStudentCode(r.email);
      if (err) setMessage(err);
      setState("code");
    })();
  }, [token]);

  async function signIn(e: React.FormEvent) {
    e.preventDefault();
    const sb = getSupabaseClient();
    if (!sb) return;
    setBusy(true);
    setMessage("");
    const { error } = await sb.auth.verifyOtp({ email, token: code.trim(), type: "email" });
    setBusy(false);
    if (error) return setMessage("That code is not right or has expired. Please try again, or ask for a new one.");
    router.push("/student/");
  }

  async function again() {
    setMessage((await sendStudentCode(email)) ?? "A new code has been sent.");
  }

  return (
    <div className="flex min-h-screen flex-col bg-mist/40 text-ink dark:bg-dark-bg dark:text-dark-text">
      <PublicHeader />
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-12">
        <div className="rounded-2xl bg-white p-7 shadow-xs dark:bg-dark-card">
          <h1 className="text-2xl font-black">Confirm your email</h1>
          {state === "checking" && <p role="status" className="mt-4 text-sm text-muted">Checking your link…</p>}
          {state === "failed" && (
            <div className="mt-4 space-y-3 text-sm">
              <p role="alert" className="rounded-xl bg-peach-tint px-3.5 py-2.5 font-medium text-rose">{message}</p>
              <Link href="/student-signup/" className="font-bold text-slate underline dark:text-sky">
                Register again
              </Link>
            </div>
          )}
          {state === "code" && (
            <form onSubmit={signIn} className="mt-4 space-y-3">
              <p className="rounded-xl bg-sage-tint px-3.5 py-2.5 text-sm font-medium text-deep-sage">Your email is confirmed. We have emailed a 6-digit code to {email}.</p>
              <label className="block text-xs font-bold">
                6-digit code
                <input required inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} className={`${field} mt-1`} />
              </label>
              <button type="submit" disabled={busy} className="w-full rounded-xl bg-sage px-4 py-2.5 text-sm font-bold text-ink disabled:opacity-60">
                Sign in
              </button>
              <button type="button" onClick={() => void again()} className="text-xs font-bold text-slate underline dark:text-sky">
                Send the code again
              </button>
              {message && <p role="status" className="text-xs text-muted">{message}</p>}
              <p className="text-xs text-muted">After you sign in, Wingfold Edu asks you to choose a password.</p>
            </form>
          )}
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}

export default function StudentVerifyPage() {
  return (
    <Suspense fallback={null}>
      <Inner />
    </Suspense>
  );
}
