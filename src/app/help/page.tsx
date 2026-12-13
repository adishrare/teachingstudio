"use client";

import { useState } from "react";
import { PublicHeader } from "@/components/PublicHeader";
import { PublicFooter } from "@/components/PublicFooter";
import { helpRequestSchema } from "@/lib/validation";
import { sanitizePlainText } from "@/lib/sanitize";
import { getSupabaseClient } from "@/lib/supabase";

export default function HelpPage() {
  const [name, setName] = useState("");
  const [department, setDepartment] = useState("");
  const [role, setRole] = useState<"Teacher" | "Student" | "HoD / Admin" | "Coordinator" | "Other">("Teacher");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setStatus(null);
    const parsed = helpRequestSchema.safeParse({ name, department, role, email, message });
    if (!parsed.success) {
      setStatus({ type: "err", text: parsed.error.issues[0]?.message ?? "Please check your inputs." });
      return;
    }

    setSubmitting(true);
    const payload = {
      name: sanitizePlainText(parsed.data.name),
      department: sanitizePlainText(parsed.data.department),
      role: parsed.data.role,
      email: sanitizePlainText(parsed.data.email),
      message: sanitizePlainText(parsed.data.message),
    };

    const supabase = getSupabaseClient();
    if (supabase) {
      const { error } = await supabase.from("help_requests").insert(payload);
      if (error) {
        setStatus({ type: "err", text: "Could not send right now. Please try again shortly." });
        setSubmitting(false);
        return;
      }
    }

    setStatus({
      type: "ok",
      text: "Your message has been recorded for the Wingfold Edu project team.",
    });
    setName("");
    setDepartment("");
    setEmail("");
    setMessage("");
    setSubmitting(false);
  }

  return (
    <div className="min-h-screen flex flex-col bg-white text-ink dark:bg-dark-bg dark:text-dark-text">
      <PublicHeader />

      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-12 sm:px-6">
        <h1 className="text-3xl font-black">User Guide &amp; Help</h1>
        <p className="mt-2 text-sm text-muted dark:text-dark-text/80">
          Quick-start instructions for faculty, students and coordinators.
        </p>

        <div className="mt-8 grid gap-5 sm:grid-cols-2">
          <div className="rounded-xl bg-sage-tint p-5 dark:bg-dark-card">
            <h2 className="font-bold">1. Signing in</h2>
            <p className="mt-2 text-sm text-muted dark:text-dark-text/80">
              Use your institute Google account or email OTP. Trusted devices stay signed in for 30 days to keep email volume low.
            </p>
          </div>
          <div className="rounded-xl bg-sky-tint p-5 dark:bg-dark-card">
            <h2 className="font-bold">2. Installing on Phone</h2>
            <p className="mt-2 text-sm text-muted dark:text-dark-text/80">
              On Android Chrome or iOS Safari, open the browser menu and tap <strong>Add to Home Screen</strong>.
            </p>
          </div>
          <div className="rounded-xl bg-lavender-tint p-5 dark:bg-dark-card">
            <h2 className="font-bold">3. Academic Setup</h2>
            <p className="mt-2 text-sm text-muted dark:text-dark-text/80">
              Add an Academic Year (e.g. 2026-2027), create an Odd or Even semester, add courses with weekly room schedules, and import students via CSV/JSON.
            </p>
          </div>
          <div className="rounded-xl bg-butter-tint p-5 dark:bg-dark-card">
            <h2 className="font-bold">4. Assessment Framework</h2>
            <p className="mt-2 text-sm text-muted dark:text-dark-text/80">
              Tag every CO and item with a Bloom’s level (BL1–BL6). The app derives LOCQ/IOCQ/HOCQ bands and enforces AICTE’s 40% LOCQ cap.
            </p>
          </div>
        </div>

        <section id="contact" className="mt-12 rounded-2xl border border-mist bg-mist/40 p-6 dark:border-dark-card dark:bg-dark-card">
          <h2 className="text-xl font-bold">Contact the Wingfold Edu Project Team</h2>
          <p className="mt-1 text-xs text-muted dark:text-dark-text/80">
            Need help with onboarding, department setup or reporting an issue? Send us a note.
          </p>

          <form onSubmit={handleSubmit} className="mt-5 grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-bold mb-1">Full name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-mist bg-white px-3 py-2 text-sm dark:border-dark-bg dark:bg-dark-bg"
              />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">Department</label>
              <input
                type="text"
                required
                placeholder="e.g. ECE, CSE, AEIE"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="w-full rounded-xl border border-mist bg-white px-3 py-2 text-sm dark:border-dark-bg dark:bg-dark-bg"
              />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">Role</label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as typeof role)}
                className="w-full rounded-xl border border-mist bg-white px-3 py-2 text-sm dark:border-dark-bg dark:bg-dark-bg"
              >
                <option value="Teacher">Teacher</option>
                <option value="Student">Student</option>
                <option value="HoD / Admin">HoD / Admin</option>
                <option value="Coordinator">Coordinator</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">Institute email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-xl border border-mist bg-white px-3 py-2 text-sm dark:border-dark-bg dark:bg-dark-bg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-bold mb-1">Message</label>
              <textarea
                rows={4}
                required
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                className="w-full rounded-xl border border-mist bg-white px-3 py-2 text-sm dark:border-dark-bg dark:bg-dark-bg"
              />
            </div>

            {status && (
              <div
                className={`sm:col-span-2 rounded-xl px-4 py-2.5 text-sm font-medium ${
                  status.type === "ok" ? "bg-sage-tint text-deep-sage" : "bg-peach-tint text-rose"
                }`}
              >
                {status.text}
              </div>
            )}

            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl bg-slate px-5 py-2.5 text-sm font-bold text-white disabled:opacity-60"
              >
                {submitting ? "Sending..." : "Send message"}
              </button>
            </div>
          </form>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
