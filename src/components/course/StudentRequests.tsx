"use client";

/** Phone-change, correction and deletion requests from students of this course (ST-3, ST-8). */
import { useCallback, useEffect, useState } from "react";
import { decideRequest, KIND_LABEL, teacherRequests, type TeacherRequest } from "@/lib/student-requests";
import type { Course } from "@/lib/store";
import { inputCls, primaryBtn, secondaryBtn, sectionTitle } from "./ui";

export function StudentRequests({ course }: { course: Course }) {
  const [rows, setRows] = useState<TeacherRequest[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRows((await teacherRequests()).filter((r) => r.courses.includes(course.code)));
      setErr(null);
    } catch {
      setRows([]);
    }
  }, [course.code]);
  useEffect(() => { void load(); }, [load]);

  async function decide(r: TeacherRequest, approve: boolean) {
    setBusy(r.id);
    try {
      await decideRequest(r.id, approve, replies[r.id] ?? "");
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setBusy(null);
    }
  }
  if (!rows || rows.length === 0) return null;
  return (
    <section aria-labelledby="sr-h" className="mb-8 space-y-3" data-testid="student-requests">
      <h2 id="sr-h" className={sectionTitle}>Student requests</h2>
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.id} className="space-y-2 rounded-xl border border-line p-3 text-sm">
            <p><b>{r.student ?? "A student"}</b> {r.roll && <span className="text-muted">({r.roll})</span>}: {KIND_LABEL[r.kind]}</p>
            {r.message && <p className="text-muted">&ldquo;{r.message}&rdquo;</p>}
            {r.kind === "phone_change" && r.status === "open" && <p className="text-xs text-muted">Approving lets the student register a new phone at their next selfie check-in.</p>}
            {r.kind === "deletion" && r.status === "open" && <p className="text-xs text-muted">Approving only records your answer. Delete or keep the records as your institute&apos;s retention policy says.</p>}
            {r.status === "open" ? (
              <>
                <input className={`${inputCls} w-full`} placeholder="A short reply (optional)" maxLength={600} value={replies[r.id] ?? ""} onChange={(e) => setReplies({ ...replies, [r.id]: e.target.value })} aria-label="Reply" />
                <div className="flex gap-2">
                  <button type="button" className={primaryBtn} disabled={busy === r.id} onClick={() => void decide(r, true)}>Approve</button>
                  <button type="button" className={secondaryBtn} disabled={busy === r.id} onClick={() => void decide(r, false)}>Decline</button>
                </div>
              </>
            ) : (
              <p className="text-xs text-muted">{r.status === "approved" ? "Approved" : "Declined"}{r.response ? `: ${r.response}` : ""}</p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
