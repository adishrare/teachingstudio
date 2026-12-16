"use client";

/** Share a course with the programme (GA-9, GA-15): publish its PO and PSO attainment, and propose a gap to the department's register. */
import { useEffect, useState } from "react";
import { courseGapView, gapId, publishAttainment, proposeGap, type CourseGapView } from "@/lib/gaps";
import type { AttainmentReport } from "@/lib/attainment";
import type { Course } from "@/lib/store";
import { btnLike } from "./programme-share-style";

export function ProgrammeSharePanel({ course, report }: { course: Course; report: AttainmentReport }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [statement, setStatement] = useState("");
  const [codes, setCodes] = useState("");
  const [view, setView] = useState<CourseGapView | null>(null);
  useEffect(() => { if (course.offeringId) courseGapView(course.id).then(setView).catch(() => setView(null)); }, [course.id, course.offeringId]);
  const rows = report.pos.filter((p) => p.value !== null).map((p) => ({ code: p.po.code, level: Math.max(0, Math.min(3, p.value as number)), mapped: p.mappedCos }));
  const say = (ok: boolean, text: string) => setMsg({ ok, text });
  const fail = (e: unknown) => say(false, e instanceof Error ? e.message : String(e));
  if (!course.offeringId) return null;
  return (
    <section className="space-y-3 rounded-xl border border-line bg-white p-4 dark:bg-dark-card" aria-label="Share with the programme" data-testid="programme-share">
      <h2 className="text-lg font-bold">Share with the programme</h2>
      <p className="text-sm text-muted">The department&apos;s gap analysis uses the PO and PSO attainment of every course. Publish yours when it is final; publish again after new marks. Only the PO and PSO levels are shared, no student marks.</p>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={btnLike} disabled={rows.length === 0} onClick={async () => { try { say(true, `Published ${await publishAttainment(course.id, rows)} outcome levels to the programme.`); } catch (e) { fail(e); } }}>Publish PO and PSO levels</button>
        {rows.length === 0 && <span className="text-sm text-muted">Nothing to publish until marks give a PO or PSO level.</span>}
      </div>
      <form className="space-y-2 border-t border-line pt-3" onSubmit={async (e) => { e.preventDefault(); try { await proposeGap(course.id, statement, codes.split(/[ ,]+/).map((x) => x.trim().toUpperCase()).filter(Boolean)); setStatement(""); setCodes(""); say(true, "Sent to the department's gap register for review."); } catch (x) { fail(x); } }}>
        <label className="block text-sm font-semibold">Propose a gap you see in this course
          <textarea value={statement} onChange={(e) => setStatement(e.target.value)} maxLength={2000} rows={2} className="mt-1 block w-full rounded-xl border border-line bg-white p-2 font-normal dark:bg-dark-bg" placeholder="For example: students cannot apply op-amp design to real filters because the syllabus has no lab on it." required />
        </label>
        <label className="block text-sm font-semibold">POs or PSOs concerned (optional)<input value={codes} onChange={(e) => setCodes(e.target.value)} className="mt-1 block w-60 rounded-xl border border-line bg-white px-3 py-2 text-sm font-normal dark:bg-dark-bg" placeholder="PO2, PSO1" /></label>
        <button className={btnLike}>Send to the register</button>
      </form>
      {view?.linked && view.gaps && (
        <div className="border-t border-line pt-3" data-testid="course-gaps">
          <h3 className="text-sm font-bold">Gaps of the programme that concern this course</h3>
          {view.gaps.length === 0 ? <p className="text-sm text-muted">None of the department&apos;s confirmed gaps touches an outcome this course maps.</p> : (
            <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">{view.gaps.map((g) => <li key={g.seq}><b>{gapId(g)}</b> ({g.poCodes.join(", ")}, {g.type ?? "not classed"}, {g.status.replace("_", " ")}): {g.statement}</li>)}</ul>
          )}
          {view.coverage && view.coverage.some((c) => c.weak) && <p className="mt-1 text-xs text-muted">Weakly covered across the programme: {view.coverage.filter((c) => c.weak).map((c) => c.code).join(", ")}.</p>}
        </div>
      )}
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm font-medium ${msg.ok ? "text-deep-sage" : "text-rose"}`}>{msg.text}</p>}
    </section>
  );
}
