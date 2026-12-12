"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { PublicHeader } from "@/components/PublicHeader";
import { PublicFooter } from "@/components/PublicFooter";
import { getSupabaseClient, GOOGLE_SIGNIN_SCOPES, isSupabaseConfigured } from "@/lib/supabase";
import { rememberNextFromUrl, takeNextPath } from "@/lib/workspace";
import { otpEmailSchema } from "@/lib/validation";
import { setDemoSession } from "@/lib/store";
import { authErrorFromUrl, friendlyAuthError } from "@/lib/auth-errors";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"otp" | "password">("otp");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otpToken, setOtpToken] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [consentChecked, setConsentChecked] = useState(true);
  const [message, setMessage] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [loading, setLoading] = useState(false);

  // A failed Google sign-in or email link comes back with its reason in the address: show it.
  useEffect(() => {
    const raw = authErrorFromUrl(window.location.href);
    if (!raw) return;
    setMessage({ type: "err", text: friendlyAuthError(raw) });
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  async function handleGoogleLogin() {
    if (!consentChecked) {
      setMessage({ type: "err", text: "Please accept the Privacy Notice before signing in." });
      return;
    }
    const supabase = getSupabaseClient();
    if (!supabase) {
      setMessage({ type: "err", text: "Supabase is not configured yet. Use Local Pilot Preview below." });
      return;
    }
    setLoading(true);
    rememberNextFromUrl();
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        scopes: GOOGLE_SIGNIN_SCOPES,
        redirectTo: `${window.location.origin}/dashboard/`,
      },
    });
    if (error) {
      setMessage({ type: "err", text: "Could not start Google sign-in. Please try again." });
      setLoading(false);
    }
  }

  async function handleOtpSubmit(e: React.FormEvent) {
    e.preventDefault();
    rememberNextFromUrl();
    setMessage(null);
    if (!consentChecked) {
      setMessage({ type: "err", text: "Please accept the Privacy Notice before signing in." });
      return;
    }
    const parsed = otpEmailSchema.safeParse({ email });
    if (!parsed.success) {
      setMessage({ type: "err", text: parsed.error.issues[0]?.message ?? "Invalid email." });
      return;
    }
    const supabase = getSupabaseClient();
    if (!supabase) {
      setMessage({ type: "err", text: "Supabase is not configured yet. Use Local Pilot Preview below." });
      return;
    }

    setLoading(true);
    if (!otpSent) {
      const { error } = await supabase.auth.signInWithOtp({
        email: parsed.data.email,
        options: {
          shouldCreateUser: false,
          emailRedirectTo: `${window.location.origin}/dashboard/`,
        },
      });
      // SEC-12: Always show the same generic message so unregistered vs registered emails cannot be discovered.
      // With shouldCreateUser: false, Supabase does not create accounts or send OTPs to unregistered emails.
      if (error && error.status === 429) {
        setMessage({ type: "err", text: "Too many OTP requests. Please wait a few minutes and try again." });
      } else {
        setOtpSent(true);
        setMessage({
          type: "ok",
          text: "If this email is registered, a 6-digit OTP has been sent (valid for 10 minutes).",
        });
      }
    } else {
      const token = otpToken.trim();
      let { error } = await supabase.auth.verifyOtp({
        email: parsed.data.email,
        token,
        type: "email",
      });
      if (error) {
        const retry = await supabase.auth.verifyOtp({
          email: parsed.data.email,
          token,
          type: "signup",
        });
        error = retry.error;
      }
      if (error) {
        setMessage({ type: "err", text: "Invalid or expired OTP. Please try again." });
      } else {
        router.push(takeNextPath() ?? "/dashboard/");
      }
    }
    setLoading(false);
  }

  async function handlePasswordSubmit(e: React.FormEvent) {
    e.preventDefault();
    rememberNextFromUrl();
    setMessage(null);
    if (!consentChecked) {
      setMessage({ type: "err", text: "Please accept the Privacy Notice before signing in." });
      return;
    }
    const supabase = getSupabaseClient();
    if (!supabase) {
      setMessage({ type: "err", text: "Supabase is not configured yet. Use Local Pilot Preview below." });
      return;
    }
    setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) {
      // SEC-12: Same generic message for wrong email or wrong password
      setMessage({ type: "err", text: "Invalid email or password." });
      setLoading(false);
      return;
    }
    router.push(takeNextPath() ?? "/dashboard/");
  }

  function handleLocalPreviewLogin() {
    if (!consentChecked) {
      setMessage({ type: "err", text: "Please accept the Privacy Notice before continuing." });
      return;
    }
    setDemoSession({
      email: email.trim() || "faculty.demo@institute.edu.in",
      fullName: "Dr. Pilot Faculty",
      role: "teacher",
    });
    router.push(takeNextPath() ?? "/dashboard/");
  }

  return (
    <div className="min-h-screen flex flex-col bg-mist/40 text-ink dark:bg-dark-bg dark:text-dark-text">
      <PublicHeader />

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-12">
        <div className="rounded-2xl bg-white p-7 shadow-xs dark:bg-dark-card">
          <h1 className="text-2xl font-black">Sign in to EduLoom</h1>
          <p className="mt-1 text-xs text-muted dark:text-dark-text/80">
            Sign in with the email address your institute gave you
          </p>

          <button
            type="button"
            disabled={loading}
            onClick={handleGoogleLogin}
            className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-slate px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-95 disabled:opacity-60"
          >
            Continue with your institute Google account
          </button>

          <div className="my-5 flex items-center gap-3 text-xs text-muted">
            <div className="h-px flex-1 bg-mist dark:bg-dark-bg" />
            <span>or use email</span>
            <div className="h-px flex-1 bg-mist dark:bg-dark-bg" />
          </div>

          <div className="mb-4 flex rounded-xl bg-mist p-1 text-xs font-bold dark:bg-dark-bg">
            <button
              type="button"
              onClick={() => { setMode("otp"); setMessage(null); }}
              className={`flex-1 rounded-lg py-1.5 ${mode === "otp" ? "bg-white text-ink dark:bg-dark-card dark:text-dark-text" : "text-muted"}`}
            >
              Email OTP
            </button>
            <button
              type="button"
              onClick={() => { setMode("password"); setMessage(null); }}
              className={`flex-1 rounded-lg py-1.5 ${mode === "password" ? "bg-white text-ink dark:bg-dark-card dark:text-dark-text" : "text-muted"}`}
            >
              Email &amp; Password
            </button>
          </div>

          {mode === "otp" ? (
            <form onSubmit={handleOtpSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-bold mb-1">Institute email</label>
                <input
                  type="email"
                  required
                  placeholder="name@institute.edu.in"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-mist bg-mist/40 px-3 py-2 text-sm dark:border-dark-bg dark:bg-dark-bg"
                />
              </div>
              {otpSent && (
                <div>
                  <label className="block text-xs font-bold mb-1">6-digit OTP</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    required
                    maxLength={6}
                    placeholder="Enter 6-digit OTP"
                    value={otpToken}
                    onChange={(e) => setOtpToken(e.target.value)}
                    className="w-full rounded-xl border border-mist bg-mist/40 px-3 py-2 text-sm tracking-widest dark:border-dark-bg dark:bg-dark-bg"
                  />
                </div>
              )}
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-sage px-4 py-2.5 text-sm font-bold text-ink transition hover:opacity-95 disabled:opacity-60"
              >
                {otpSent ? "Verify 6-digit OTP" : "Send 6-digit OTP"}
              </button>
            </form>
          ) : (
            <form onSubmit={handlePasswordSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-bold mb-1">Institute email</label>
                <input
                  type="email"
                  required
                  placeholder="name@institute.edu.in"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-mist bg-mist/40 px-3 py-2 text-sm dark:border-dark-bg dark:bg-dark-bg"
                />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Password (min 8 chars)</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-xl border border-mist bg-mist/40 px-3 py-2 text-sm dark:border-dark-bg dark:bg-dark-bg"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-sage px-4 py-2.5 text-sm font-bold text-ink transition hover:opacity-95 disabled:opacity-60"
              >
                Sign in
              </button>
            </form>
          )}
          {mode === "password" && (
            <p className="mt-3 text-xs text-muted">
              Forgot your password, or never set one? Sign in with a one-time code instead. To change a password you set earlier, you need to know the current one.
            </p>
          )}

          <p className="mt-4 text-xs text-muted">
            New student?{" "}
            <Link href="/student-signup/" className="font-bold text-slate underline dark:text-sky">
              Register with your roll numbers
            </Link>
          </p>

          <p className="mt-2 text-xs text-muted">
            Invited as a guest collaborator by a teacher?{" "}
            <Link href="/collaborator-signin/" className="font-bold text-slate underline dark:text-sky">
              Sign in with your email
            </Link>
          </p>

          {/* DPDP Consent Notice (Section 5.7) */}
          <label className="mt-4 flex items-start gap-2 text-xs text-muted dark:text-dark-text/80">
            <input
              type="checkbox"
              checked={consentChecked}
              onChange={(e) => setConsentChecked(e.target.checked)}
              className="mt-0.5 rounded"
            />
            <span>
              I agree to the{" "}
              <Link href="/privacy/" className="underline text-slate dark:text-sky">
                DPDP Privacy Notice
              </Link>{" "}
              and{" "}
              <Link href="/terms/" className="underline text-slate dark:text-sky">
                Terms of Use
              </Link>
              .
            </span>
          </label>

          {message && (
            <div
              className={`mt-4 rounded-xl px-3.5 py-2.5 text-xs font-medium ${
                message.type === "ok" ? "bg-sage-tint text-deep-sage" : "bg-peach-tint text-rose"
              }`}
            >
              {message.text}
            </div>
          )}

          {!isSupabaseConfigured && (
            <div className="mt-5 rounded-xl border border-butter bg-butter-tint p-3.5 text-xs text-ink">
              <p className="font-bold">Local Pilot Preview Mode</p>
              <p className="mt-1 text-muted">
                Supabase environment variables are not set yet. You can preview the full Phase 1 teacher workspace locally.
              </p>
              <button
                type="button"
                onClick={handleLocalPreviewLogin}
                className="mt-2.5 w-full rounded-lg bg-slate px-3 py-2 text-xs font-bold text-white"
              >
                Enter Local Pilot Preview
              </button>
            </div>
          )}
        </div>
      </main>

      <PublicFooter />
    </div>
  );
}
