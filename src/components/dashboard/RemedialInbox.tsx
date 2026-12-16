"use client";

/** Requests from the department to help a student in one of the teacher's own courses (DA-26). Hidden when there is nothing to answer.
 *  The student is not told, and the department's label for the case is not shown (DA-28). */
import { useCallback, useEffect, useState } from "react";
import { myRemedialRequests, respondRemedial, type InboxItem } from "@/lib/attention";

export function RemedialInbox() {
  const [items, setItems] = useState<InboxItem[]>([]);
  const [reply, setReply] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const load = useCallback(() => { void myRemedialRequests().then(setItems); }, []);
  useEffect(() => { load(); }, [load]);
  const open = items.filter((i) => i.status === "sent");
  if (open.length === 0) return null;
  const answer = async (id: string, accept: boolean) => {
    setError("");
    try { await respondRemedial(id, accept, reply[id] ?? ""); load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  return (
    <section aria-label="Requests from the department" data-testid="remedial-inbox" className="mb-6 rounded-2xl border border-line bg-white p-5 dark:bg-dark-card">
      <h2 className="font-bold">Requests from the department ({open.length})</h2>
      <p className="mt-1 text-xs text-muted">Please keep these private. Accept to give the student extra help, or say why you cannot. After accepting, you can prepare a remedial set in the course&apos;s Continuous assessment tab.</p>
      {error && <p role="alert" className="mt-2 text-sm text-rose">{error}</p>}
      <ul className="mt-3 space-y-3">
        {open.map((i) => (
          <li key={i.id} className="rounded-lg bg-mist p-3 text-sm">
            <p className="font-semibold">{i.student} ({i.roll}) · {i.code} {i.course}</p>
            {i.evidence && <p className="text-xs text-muted">Class percentile {i.evidence.percentile ?? "–"} · attendance {i.evidence.attendance ?? "–"}% · tests {i.evidence.tests ?? "–"}% · assignments {i.evidence.assignments ?? "–"}%</p>}
            <p className="mt-1">{i.note}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input value={reply[i.id] ?? ""} onChange={(e) => setReply({ ...reply, [i.id]: e.target.value })} maxLength={600} placeholder="Reply (needed if you decline)" aria-label="Reply" className="min-w-[14rem] flex-1 rounded-xl border border-line bg-white px-3 py-1.5 text-sm dark:bg-dark-bg" />
              <button type="button" className="rounded-lg bg-slate px-3 py-1.5 text-sm font-semibold text-white" onClick={() => answer(i.id, true)}>Accept</button>
              <button type="button" className="rounded-lg border border-line px-3 py-1.5 text-sm font-semibold hover:bg-white" onClick={() => answer(i.id, false)}>Decline</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
