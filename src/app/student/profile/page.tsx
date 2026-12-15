"use client";

/** A student's profile: who they are (read-only, set by the institute) and the contact details they may change. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { LoadingScreen } from "@/components/LoadStatus";
import { StudentShell } from "@/components/student/StudentShell";
import { buildMyDataZip } from "@/lib/student-export";
import { KIND_LABEL, myRequests, sendRequest, type MyRequest, type RequestKind } from "@/lib/student-requests";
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
  const [requests, setRequests] = useState<MyRequest[]>([]);
  const [asking, setAsking] = useState<RequestKind | null>(null);
  const [note, setNote] = useState("");
  const [dataMsg, setDataMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [dataBusy, setDataBusy] = useState(false);
  const loadRequests = () => void myRequests().then(setRequests).catch(() => undefined);

  useEffect(() => {
    void (async () => {
      const u = await getCurrentUser();
      if (!u) return router.push("/login/");
      if (canTeach(u)) return router.push("/profile/");
      setUser(u);
      loadRequests();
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

  async function download() {
    setDataBusy(true);
    setDataMsg(null);
    try {
      const blob = await buildMyDataZip(profile!);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "my-data.zip";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      setDataMsg({ ok: true, text: "Your file is ready." });
    } catch (err) {
      setDataMsg({ ok: false, text: err instanceof Error ? err.message : "Could not prepare the file." });
    }
    setDataBusy(false);
  }
  async function ask(e: React.FormEvent) {
    e.preventDefault();
    if (!asking) return;
    try {
      await sendRequest(asking, note);
      setDataMsg({ ok: true, text: "Sent. You will see the answer here." });
      setAsking(null);
      setNote("");
      loadRequests();
    } catch (err) {
      setDataMsg({ ok: false, text: err instanceof Error ? err.message : "Could not send." });
    }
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
        <section className="space-y-4 rounded-2xl border border-line bg-white p-6 dark:bg-dark-card" aria-label="Your data and requests" data-testid="data-rights">
          <h2 className="text-base font-black">Your data and requests</h2>
          <div>
            <button type="button" disabled={dataBusy} onClick={() => void download()} className="rounded-lg border border-line px-4 py-2 text-sm font-bold disabled:opacity-60">
              {dataBusy ? "Preparing…" : "Download my data (ZIP)"}
            </button>
            <p className="mt-1 text-xs text-muted">Your profile, marks, answers and attendance. Nothing about other students.</p>
            {dataMsg && <p role={dataMsg.ok ? "status" : "alert"} className={`mt-2 text-sm ${dataMsg.ok ? "text-deep-sage" : "text-rose"}`}>{dataMsg.text}</p>}
          </div>
          <div className="space-y-2">
            <div className="flex flex-wrap gap-2">
              {(Object.keys(KIND_LABEL) as RequestKind[]).map((k) => (
                <button key={k} type="button" onClick={() => { setAsking(asking === k ? null : k); setNote(""); }} className="rounded-lg border border-line px-3 py-1.5 text-sm font-bold">{KIND_LABEL[k]}</button>
              ))}
            </div>
            {asking && (
              <form onSubmit={(e) => void ask(e)} className="space-y-2">
                <p className="text-xs text-muted">
                  {asking === "phone_change" ? "Your teacher approves the change. Your next selfie check-in then registers your new phone." : asking === "correction" ? "Say what is wrong and what it should be. Your teacher or the institute checks and updates it." : "Deletion follows your institute's record-retention policy. Your teacher or the institute will reply to say what can be deleted and when."}
                </p>
                <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={600} className={field} placeholder={asking === "phone_change" ? "Why are you changing phones? (optional)" : "Tell us what you need"} aria-label="Your message" />
                <button type="submit" className="rounded-lg bg-ink px-4 py-2 text-sm font-bold text-white">Send request</button>
              </form>
            )}
            {requests.length > 0 && (
              <ul className="space-y-1 text-sm">
                {requests.slice(0, 8).map((r) => (
                  <li key={r.id} className="rounded-lg bg-mist px-3 py-2 dark:bg-dark-bg">
                    <b>{KIND_LABEL[r.kind]}</b>: {r.status === "open" ? "waiting for an answer" : r.status === "approved" ? "approved" : "not approved"}
                    {r.response && <span className="block text-xs text-muted">{r.response}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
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
