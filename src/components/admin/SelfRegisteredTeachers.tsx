"use client";

/** Teachers who registered themselves (not invited, not on an institute address): the institute admin can verify them. */
import { useCallback, useEffect, useState } from "react";
import { selfRegisteredTeachers, verifyTeacher, type SelfRegistered } from "@/lib/admin";
import { Empty, card, fmtDate, quiet } from "./ui";

export function SelfRegisteredTeachers() {
  const [rows, setRows] = useState<SelfRegistered[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      setRows(await selfRegisteredTeachers());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  return (
    <section className="space-y-3" data-testid="self-registered">
      <div>
        <h2 className="text-xl font-bold">Teachers who registered themselves</h2>
        <p className="mt-1 max-w-3xl text-sm text-muted">A teacher is verified automatically when they use an institute email address or were invited. Anyone else shows as not verified until you confirm them.</p>
      </div>
      {error && <p role="alert" className="text-sm font-medium text-rose">{error}</p>}
      {rows && rows.length === 0 && <Empty>No teachers have registered themselves.</Empty>}
      {rows && rows.length > 0 && (
        <div className={`${card} overflow-x-auto p-0`}>
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted"><th className="p-3">Teacher</th><th>Institution</th><th>Registered</th><th>Status</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-line">
                  <td className="p-3"><b>{r.name}</b><div className="text-xs text-muted">{r.email}</div></td>
                  <td>{r.institution}, {r.country}{r.designation ? <div className="text-xs text-muted">{r.designation}</div> : null}</td>
                  <td>{fmtDate(r.registeredAt)}</td>
                  <td>{r.verifiedAt ? <span className="font-semibold text-deep-sage">Verified</span> : <span className="text-clay">Not verified</span>}</td>
                  <td className="pr-3 text-right"><button type="button" className={quiet} onClick={async () => { try { await verifyTeacher(r.id, !r.verifiedAt); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } await load(); }}>{r.verifiedAt ? "Remove verification" : "Verify"}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
