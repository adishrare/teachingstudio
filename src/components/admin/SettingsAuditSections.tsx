"use client";

/** Department settings (DA-14) and the audit log (DA-5, IA-12). */
import { useEffect, useState } from "react";
import { AUDIT_LABEL, adminAudit, saveAdminSettings, type AuditEntry, type Overview } from "@/lib/admin";
import { Empty, btn, card, fmtTime, input } from "./ui";

export function SettingsSection({ dept, settings, onSaved }: { dept: string; settings: Overview["settings"]; onSaved: () => void }) {
  const [slow, setSlow] = useState(settings.slow_percentile);
  const [fast, setFast] = useState(settings.fast_percentile);
  const [min, setMin] = useState(settings.min_subjects);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { setSlow(settings.slow_percentile); setFast(settings.fast_percentile); setMin(settings.min_subjects); }, [settings]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      await saveAdminSettings(dept, slow, fast, min);
      setMsg({ ok: true, text: "Saved. The lists have been recalculated." });
      onSaved();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
  }
  return (
    <section className="space-y-4">
      <div><h2 className="text-xl font-bold">Department settings</h2><p className="mt-1 max-w-3xl text-sm text-muted">How slow and fast learners are decided for {dept}. They apply to every course of the department.</p></div>
      <form onSubmit={save} className={`${card} max-w-xl space-y-4`}>
        <label className="block text-sm font-semibold">Slow learner: combined percentile below
          <input type="number" min={1} max={50} value={slow} onChange={(e) => setSlow(Number(e.target.value))} className={`${input} ml-3 w-24`} />
          <span className="mt-1 block text-xs font-normal text-muted">A student who is also below this percentile in two or more subjects is a slow learner.</span>
        </label>
        <label className="block text-sm font-semibold">Fast learner: combined percentile at or above
          <input type="number" min={50} max={99} value={fast} onChange={(e) => setFast(Number(e.target.value))} className={`${input} ml-3 w-24`} />
          <span className="mt-1 block text-xs font-normal text-muted">And no subject below the class median.</span>
        </label>
        <label className="block text-sm font-semibold">Fewest subjects needed to classify a student
          <input type="number" min={1} max={10} value={min} onChange={(e) => setMin(Number(e.target.value))} className={`${input} ml-3 w-24`} />
        </label>
        {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm font-medium ${msg.ok ? "text-deep-sage" : "text-rose"}`}>{msg.text}</p>}
        <button type="submit" className={btn}>Save</button>
      </form>
      <p className="text-xs text-muted">Sessions end after 30 minutes without activity. Two-step verification is required at every sign-in.</p>
    </section>
  );
}

const describe = (e: AuditEntry) => {
  const d = e.detail as { name?: string; email?: string; role?: string; reason?: string };
  if (e.action === "view_student" || e.action === "view_teacher") return d.name ?? e.subject;
  if (e.action === "appoint" || e.action === "provision") return `${d.email ?? ""} as ${d.role ?? ""}`;
  if (e.action === "refused") return `${e.subject}: ${d.reason ?? ""}`;
  return e.subject;
};

export function AuditSection({ dept }: { dept: string }) {
  const [rows, setRows] = useState<AuditEntry[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    adminAudit(dept).then(setRows).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [dept]);
  return (
    <section className="space-y-4">
      <div><h2 className="text-xl font-bold">Audit log</h2><p className="mt-1 max-w-3xl text-sm text-muted">Who opened which student or teacher, who was appointed or removed, setting changes and refused attempts. Kept for at least one year.</p></div>
      {error && <p role="alert" className="rounded-lg bg-peach-tint p-3 text-sm text-rose">{error}</p>}
      {rows === null ? <p className="text-sm text-muted">Loading…</p> : rows.length === 0 ? <Empty>Nothing recorded yet.</Empty> : (
        <div className={`${card} overflow-x-auto p-0`}>
          <table className="rt w-full text-sm">
            <thead><tr className="border-b border-line text-left text-xs text-muted"><th className="px-4 py-2">When</th><th>Who</th><th>What</th><th>Detail</th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-b border-line last:border-0"><td className="whitespace-nowrap px-4 py-2 text-muted">{fmtTime(r.at)}</td><td>{r.actor}</td><td className={r.action === "refused" ? "font-semibold text-rose" : ""}>{AUDIT_LABEL[r.action] ?? r.action}</td><td className="text-muted">{describe(r)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
