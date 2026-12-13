"use client";

/**
 * Teacher registration, open to teachers anywhere (when the operator has switched it on):
 * details -> 6-digit code sent to the email -> password. The email is proven by the code, so nobody can register with
 * someone else's address.
 */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { PublicHeader } from "@/components/PublicHeader";
import { PublicFooter } from "@/components/PublicFooter";
import { Captcha } from "@/components/Captcha";
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabase";
import { captchaEnabled, captchaOption, isCaptchaError } from "@/lib/captcha";
import { changePassword } from "@/lib/account";
import { friendlyAuthError } from "@/lib/auth-errors";
import {
  checkNewPassword,
  checkRegistration,
  HAS_PASSWORD_KEY,
  OTP_RESEND_SECONDS,
  passwordStrength,
  REGISTER_REASON,
} from "@/lib/teacher-auth";

const field = "w-full rounded-xl border border-mist bg-mist/40 px-3 py-2 text-sm dark:border-dark-bg dark:bg-dark-bg";
const bar = ["bg-line", "bg-rose", "bg-butter", "bg-sage", "bg-deep-sage"];

type Step = "details" | "code" | "password";

export default function RegisterPage() {
  const router = useRouter();
  const [open, setOpen] = useState<boolean | null>(null);
  const [step, setStep] = useState<Step>("details");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [institution, setInstitution] = useState("");
  const [country, setCountry] = useState("");
  const [designation, setDesignation] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    const sb = getSupabaseClient();
    if (!sb) return setOpen(false);
    void sb.rpc("teacher_signup_open").then(({ data, error }) => setOpen(error ? false : data === true));
  }, []);
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const fail = (text: string) => setMessage({ ok: false, text });
  const needsCaptcha = captchaEnabled && !captcha;

  async function sendCode(e?: React.FormEvent) {
    e?.preventDefault();
    setMessage(null);
    const problem = checkRegistration({ name, email, institution, country, designation });
    if (problem) return fail(problem);
    if (!agreed) return fail("Please accept the Privacy Notice and Terms of Use first.");
    const sb = getSupabaseClient();
    if (!sb) return fail("Wingfold Edu is not connected to its database in this preview.");
    setBusy(true);
    const { error } = await sb.auth.signInWithOtp({
      email: email.trim().toLowerCase(),
      options: { shouldCreateUser: true, data: { full_name: name.trim() }, ...captchaOption(captcha) },
    });
    setCaptcha(null);
    setCaptchaReset((n) => n + 1);
    setBusy(false);
    if (error) {
      if (isCaptchaError(error)) return fail("The security check did not pass. Please try again.");
      if (error.status === 429) return fail("Too many codes were requested. Please wait a few minutes and try again.");
      return fail(friendlyAuthError(error.message || "signup"));
    }
    setStep("code");
    setCooldown(OTP_RESEND_SECONDS);
    setMessage({ ok: true, text: "We have sent a 6-digit code to your email. It is valid for 10 minutes." });
  }

  async function verifyCode(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    const sb = getSupabaseClient();
    if (!sb) return;
    setBusy(true);
    const addr = email.trim().toLowerCase();
    const token = code.trim();
    let r = await sb.auth.verifyOtp({ email: addr, token, type: "email" });
    if (r.error) r = await sb.auth.verifyOtp({ email: addr, token, type: "signup" });
    if (r.error) {
      setBusy(false);
      return fail("That code is not right or has expired. Check it, or ask for a new one.");
    }
    const reg = await sb.rpc("register_as_teacher", { p_name: name.trim(), p_institution: institution.trim(), p_country: country.trim(), p_designation: designation.trim() });
    setBusy(false);
    const out = reg.data as { ok?: boolean; reason?: string; already?: boolean } | null;
    if (reg.error || !out?.ok) {
      await sb.auth.signOut();
      return fail(REGISTER_REASON[out?.reason ?? ""] ?? "We could not finish your registration. Please try again.");
    }
    // A teacher who is already registered and has a password goes straight in.
    const { data: u } = await sb.auth.getUser();
    if (out.already && u.user?.user_metadata?.password_set === true) return router.push("/dashboard/");
    setStep("password");
    setMessage({ ok: true, text: "Your email is confirmed. Now choose a password for signing in next time." });
  }

  async function savePassword(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    const problem = checkNewPassword(password, confirm, email);
    if (problem) return fail(problem);
    setBusy(true);
    const r = await changePassword(password);
    setBusy(false);
    if (!r.ok) return fail(r.message ?? "The password could not be saved. Please try again.");
    try {
      localStorage.setItem(HAS_PASSWORD_KEY, "1");
    } catch {
      /* storage unavailable */
    }
    router.push("/dashboard/");
  }

  const strength = passwordStrength(password);

  return (
    <div className="flex min-h-screen flex-col bg-mist/40 text-ink dark:bg-dark-bg dark:text-dark-text">
      <PublicHeader />
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-12">
        <div className="rounded-2xl bg-white p-7 shadow-xs dark:bg-dark-card">
          <h1 className="text-2xl font-black">Register as a teacher</h1>
          <p className="mt-1 text-xs text-muted">
            {step === "details" && "For teachers at any school, college or university. We confirm your email with a 6-digit code, then you choose a password."}
            {step === "code" && `Enter the code sent to ${email.trim().toLowerCase()}.`}
            {step === "password" && "Last step. You will use this password with your email to sign in."}
          </p>

          {open === false && step === "details" && (
            <p role="status" className="mt-5 rounded-xl bg-butter-tint px-3.5 py-2.5 text-sm text-ink">
              {isSupabaseConfigured ? REGISTER_REASON.closed : "Registration needs the live site."}
            </p>
          )}

          {step === "details" && open !== false && (
            <form onSubmit={sendCode} className="mt-5 space-y-3">
              <label className="block text-xs font-bold">
                Full name
                <input required autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Dr. Jane Doe" className={`${field} mt-1 font-normal`} />
              </label>
              <label className="block text-xs font-bold">
                Email
                <input required type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className={`${field} mt-1 font-normal`} />
              </label>
              <label className="block text-xs font-bold">
                Institution
                <input required autoComplete="organization" value={institution} onChange={(e) => setInstitution(e.target.value)} placeholder="School, college or university" className={`${field} mt-1 font-normal`} />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-xs font-bold">
                  Country
                  <input required autoComplete="country-name" value={country} onChange={(e) => setCountry(e.target.value)} className={`${field} mt-1 font-normal`} />
                </label>
                <label className="block text-xs font-bold">
                  Designation <span className="font-normal text-muted">(optional)</span>
                  <input value={designation} onChange={(e) => setDesignation(e.target.value)} placeholder="Lecturer" className={`${field} mt-1 font-normal`} />
                </label>
              </div>
              <label className="flex items-start gap-2 text-xs text-muted">
                <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 h-4 w-4" />
                <span>
                  I agree to the{" "}
                  <Link href="/privacy/" className="underline text-slate dark:text-sky">Privacy Notice</Link> and{" "}
                  <Link href="/terms/" className="underline text-slate dark:text-sky">Terms of Use</Link>.
                </span>
              </label>
              <Captcha onToken={setCaptcha} resetKey={captchaReset} />
              <button type="submit" disabled={busy || needsCaptcha} className="w-full rounded-xl bg-sage px-4 py-2.5 text-sm font-bold text-ink transition hover:opacity-95 disabled:opacity-60">
                {busy ? "Sending…" : "Send me a code"}
              </button>
            </form>
          )}

          {step === "code" && (
            <form onSubmit={verifyCode} className="mt-5 space-y-3">
              <label className="block text-xs font-bold">
                6-digit code
                <input required autoFocus inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} className={`${field} mt-1 text-center text-lg font-normal tracking-[0.4em]`} />
              </label>
              <button type="submit" disabled={busy || code.length !== 6} className="w-full rounded-xl bg-sage px-4 py-2.5 text-sm font-bold text-ink transition hover:opacity-95 disabled:opacity-60">
                {busy ? "Checking…" : "Confirm my email"}
              </button>
              <div className="flex items-center justify-between text-xs">
                <button type="button" onClick={() => { setStep("details"); setCode(""); setMessage(null); }} className="font-bold text-muted underline">Change email</button>
                <button type="button" disabled={cooldown > 0 || busy || needsCaptcha} onClick={() => void sendCode()} className="font-bold text-slate underline disabled:text-muted disabled:no-underline dark:text-sky">
                  {cooldown > 0 ? `Send a new code in ${cooldown} s` : "Send a new code"}
                </button>
              </div>
              <Captcha onToken={setCaptcha} resetKey={captchaReset} />
            </form>
          )}

          {step === "password" && (
            <form onSubmit={savePassword} className="mt-5 space-y-3">
              <label className="block text-xs font-bold">
                Password
                <input required type="password" autoComplete="new-password" minLength={8} maxLength={72} value={password} onChange={(e) => setPassword(e.target.value)} className={`${field} mt-1 font-normal`} />
              </label>
              <div aria-live="polite" className="flex items-center gap-2 text-xs text-muted">
                <div className="flex flex-1 gap-1" aria-hidden>
                  {[1, 2, 3, 4].map((i) => (
                    <span key={i} className={`h-1.5 flex-1 rounded-full ${password && strength.score >= i ? bar[strength.score] : "bg-line"}`} />
                  ))}
                </div>
                <span className="w-16 text-right font-semibold">{password ? strength.label : ""}</span>
              </div>
              <label className="block text-xs font-bold">
                Type it again
                <input required type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={`${field} mt-1 font-normal`} />
              </label>
              <p className="text-xs text-muted">At least 8 characters with a letter and a number. A longer sentence-like password is safer than a short complicated one.</p>
              <button type="submit" disabled={busy} className="w-full rounded-xl bg-sage px-4 py-2.5 text-sm font-bold text-ink transition hover:opacity-95 disabled:opacity-60">
                {busy ? "Saving…" : "Save password and open Wingfold Edu"}
              </button>
              <button type="button" onClick={() => router.push("/dashboard/")} className="w-full text-xs font-bold text-muted underline">Skip for now (you can set it from the Password button)</button>
            </form>
          )}

          {message && (
            <p role={message.ok ? "status" : "alert"} className={`mt-4 rounded-xl px-3.5 py-2.5 text-sm font-medium ${message.ok ? "bg-sage-tint text-deep-sage" : "bg-peach-tint text-rose"}`}>
              {message.text}
            </p>
          )}

          <p className="mt-5 text-xs text-muted">
            Already registered?{" "}
            <Link href="/login/" className="font-bold text-slate underline dark:text-sky">Sign in</Link>
          </p>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
