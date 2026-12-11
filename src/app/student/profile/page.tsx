"use client";

/** A student's profile: who they are (read-only, set by the institute) and the contact details they may change. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { LoadingScreen } from "@/components/LoadStatus";
import { StudentShell } from "@/components/student/StudentShell";
import { loadStudentProfile, saveStudentProfile, validEmailOrEmpty, validPhone, type StudentProfile } from "@/lib/student-data";
import { canTeach, getCurrentUser, type CurrentUser } from "@/lib/workspace";

const field = "w-full rounded-lg border border-line bg-white px-3 py-2 text-sm focus:border-clay focus:outline-none dark:bg-dark-bg";

export default function StudentProfilePage() {
  const router = useRouter();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [phone, setPhone] = useState("");
  const [parent, setParent] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      const u = await getCurrentUser();
      if (!u) return router.push("/login/");
      if (canTeach(u)) return router.push("/profile/");
      setUser(u);
      try {
        const p = await loadStudentProfile(u.id, u.email, u.fullName);
        setProfile(p);
        setPhone(p.phone);
        setParent(p.parentEmail);
      } catch {
        setProfile({ name: u.fullName, email: u.email, rolls: [], phone: "", parentEmail: "" });
      }
    })();
  }, [router]);

  if (!user || !profile) return <LoadingScreen />;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!validPhone(phone)) return setMsg({ ok: false, text: "Enter a phone number with digits only, for example +91 98765 43210." });
    if (!validEmailOrEmpty(parent)) return setMsg({ ok: false, text: "Enter a valid parent email address, or leave it empty." });
    setBusy(true);
    try {
      await saveStudentProfile(user!.id, phone, parent);
      setMsg({ ok: true, text: "Saved." });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : "Could not save. Please try again." });
    }
    setBusy(false);
  }

  const row = (label: string, value: string) => (
    <div className="flex flex-wrap justify-between gap-2 border-b border-line py-2.5 text-sm last:border-0">
      <dt className="text-muted">{label}</dt>
      <dd className="font-bold">{value || "–"}</dd>
    </div>
  );

  return (
    <StudentShell title="Profile" userName={user.fullName || user.email}>
      <div className="mx-auto max-w-2xl space-y-6">
        <Link href="/student/" className="inline-flex items-center gap-1.5 text-xs font-bold text-slate hover:underline dark:text-sky">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Home
        </Link>
        <section className="rounded-2xl border border-line bg-white p-6 dark:bg-dark-card" aria-label="Your details">
          <h1 className="text-xl font-black">{profile.name}</h1>
          <p className="text-sm text-muted">These come from your institute. To correct one, ask your teacher.</p>
          <dl className="mt-3">
            {row("Email", profile.email)}
            {profile.rolls.length === 0 && row("Roll numbers", "")}
            {profile.rolls.map((r, i) => (
              <div key={i}>
                {row("Institute roll number", r.instituteRollNo)}
                {row("University roll number", r.universityRollNo)}
              </div>
            ))}
          </dl>
        </section>
        <form onSubmit={save} className="space-y-4 rounded-2xl border border-line bg-white p-6 dark:bg-dark-card">
          <h2 className="text-base font-black">Contact details</h2>
          <label className="block space-y-1 text-sm font-medium">
            <span>Phone number</span>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" className={field} />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Parent or guardian email</span>
            <input value={parent} onChange={(e) => setParent(e.target.value)} type="email" className={field} />
          </label>
          {msg && (
            <p role={msg.ok ? "status" : "alert"} className={`rounded-lg px-3 py-2 text-sm ${msg.ok ? "bg-sage-tint text-deep-sage" : "bg-peach-tint text-rose"}`}>
              {msg.text}
            </p>
          )}
          <button type="submit" disabled={busy} className="rounded-lg bg-ink px-4 py-2 text-sm font-bold text-white disabled:opacity-60">
            {busy ? "Saving…" : "Save"}
          </button>
        </form>
      </div>
    </StudentShell>
  );
}
