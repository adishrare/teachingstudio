"use client";

/** Administrators of the department (DA-1, DA-2): who has access, appointing an authorised admin for a stated period, removing access. */
import { useCallback, useEffect, useState } from "react";
import { appointAdmin, adminList, revokeAdmin, ROLE_LABEL, type AdminEntry } from "@/lib/admin";
import { SelfRegisteredTeachers } from "./SelfRegisteredTeachers";
import { Empty, btn, card, fmtDate, input, quiet } from "./ui";

export function AdminsSection({ dept, institute }: { dept: string; institute: boolean }) {
  const [data, setData] = useState<{ canAppoint: boolean; list: AdminEntry[] } | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"authorised_admin" | "dept_admin">("authorised_admin");
  const [validTo, setValidTo] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  const load = useCallback(async () => {
    try {
      setData(await adminList(dept));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [dept]);
  useEffect(() => {
    void load();
  }, [load]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setDone("");
    setBusy(true);
    try {
      await appointAdmin(dept, email, role, validTo, note);
      setDone(`${email} now has access to ${dept}.`);
      setEmail(""); setValidTo(""); setNote("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  }

  return (
    <section className="space-y-5">
      <div><h2 className="text-xl font-bold">Administrators</h2><p className="mt-1 max-w-3xl text-sm text-muted">The head of the department and the people the head or the institute admin has authorised, for example the NBA coordinator or a class adviser. Each sees only the departments they are appointed to. Every change is recorded in the audit log.</p></div>
      {error && <p role="alert" className="rounded-lg bg-peach-tint p-3 text-sm text-rose">{error}</p>}
      {done && <p role="status" className="rounded-lg bg-sage-tint p-3 text-sm font-medium text-deep-sage">{done}</p>}
      {data?.canAppoint && (
        <form onSubmit={add} className={`${card} space-y-3`}>
          <h3 className="text-base font-bold">Appoint an administrator for {dept}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-bold">Faculty email<input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={`${input} mt-1 block w-full font-normal`} /></label>
            <label className="text-xs font-bold">Role
              <select value={role} onChange={(e) => setRole(e.target.value as typeof role)} className={`${input} mt-1 block w-full font-normal`}>
                <option value="authorised_admin">Authorised admin (for a stated period)</option>
                {institute && <option value="dept_admin">Head of department</option>}
              </select>
            </label>
            <label className="text-xs font-bold">Access ends on{role === "authorised_admin" ? "" : " (optional)"}<input type="date" required={role === "authorised_admin"} value={validTo} onChange={(e) => setValidTo(e.target.value)} className={`${input} mt-1 block w-full font-normal`} /></label>
            <label className="text-xs font-bold">Reason<input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="For example NBA coordinator" className={`${input} mt-1 block w-full font-normal`} /></label>
          </div>
          <p className="text-xs text-muted">The person must already have a faculty account. They will be asked for two-step verification when they open the console.</p>
          <div className="flex justify-end"><button type="submit" className={btn} disabled={busy}>{busy ? "Saving…" : "Appoint"}</button></div>
        </form>
      )}
      {data === null ? <p className="text-sm text-muted">Loading…</p> : data.list.length === 0 ? <Empty>No administrators are listed.</Empty> : (
        <div className={`${card} overflow-x-auto p-0`}>
          <table className="rt w-full text-sm">
            <thead><tr className="border-b border-line text-left text-xs text-muted"><th className="px-4 py-2">Person</th><th>Role</th><th>Department</th><th>From</th><th>Until</th><th>Status</th><th /></tr></thead>
            <tbody>
              {data.list.map((a) => (
                <tr key={a.id} className="border-b border-line last:border-0">
                  <td className="px-4 py-2"><strong>{a.name}</strong><span className="block text-xs text-muted">{a.email}{a.note ? ` · ${a.note}` : ""}</span></td>
                  <td>{ROLE_LABEL[a.role]}</td>
                  <td>{a.department ?? "All departments"}</td>
                  <td>{fmtDate(a.validFrom)}</td>
                  <td>{a.validTo ? fmtDate(a.validTo) : "No end date"}</td>
                  <td>{a.revokedAt ? <span className="text-muted">Removed</span> : a.active ? <span className="font-semibold text-deep-sage">Active</span> : <span className="text-clay">Ended</span>}</td>
                  <td className="pr-4 text-right">
                    {data.canAppoint && a.active && a.role !== "institute_admin" && (
                      <button type="button" className={quiet} onClick={async () => { if (!window.confirm(`Remove ${a.name}'s administrator access now?`)) return; try { await revokeAdmin(a.id); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } await load(); }}>Remove</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {institute && <div className="mt-8"><SelfRegisteredTeachers /></div>}
    </section>
  );
}
