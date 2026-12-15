"use client";

/**
 * The class's average marks (CA, tests and assignments together) as a shaded curve, the course's zone
 * cuts, and the button that releases support notes to students below the low cut.
 */
import { useMemo, useState } from "react";
import { ClassAverageChart } from "@/components/charts";
import { classAverages, cutsFor, DEFAULT_CUTS, studentSummaries, zoneOf } from "@/lib/performance";
import { getSettings } from "@/lib/rubrics";
import type { Course, WorkspaceState } from "@/lib/store";
import { sendSupportNotes, supportCandidates, supportHeadline, SUPPORT_REPEAT_DAYS } from "@/lib/support";
import { inputCls, primaryBtn, secondaryBtn, sectionTitle } from "./ui";

export function ClassAveragePanel({ course, state, onUpdateState }: { course: Course; state: WorkspaceState; onUpdateState?: (next: WorkspaceState) => void }) {
  const cuts = cutsFor(course);
  const rows = useMemo(() => studentSummaries(state, course), [state, course]);
  const data = useMemo(() => classAverages(rows, cuts), [rows, cuts.veryLow, cuts.low, cuts.high]); // eslint-disable-line react-hooks/exhaustive-deps
  const weighted = useMemo(() => classAverages(rows, cuts, "weighted"), [rows, cuts.veryLow, cuts.low, cuts.high]); // eslint-disable-line react-hooks/exhaustive-deps
  const w = getSettings(state, course).weights;
  const hasLab = course.courseType !== "theory";
  const moved = rows.filter((s) => s.average !== null && s.weighted !== null && zoneOf(s.average, cuts) !== zoneOf(s.weighted, cuts)).length;
  const candidates = useMemo(() => supportCandidates(state, course), [state, course]);
  const [draft, setDraft] = useState({ veryLow: String(cuts.veryLow), low: String(cuts.low), high: String(cuts.high) });
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  function saveCuts(next: { veryLow: number; low: number; high: number }) {
    const ok = [next.veryLow, next.low, next.high].every((n) => Number.isFinite(n)) && next.veryLow >= 0 && next.veryLow <= next.low && next.low < next.high && next.high <= 100;
    if (!ok) {
      setMsg({ type: "err", text: "Use numbers from 0 to 100 so that the first is at most the second, and the second is below the third." });
      return;
    }
    onUpdateState?.({ ...state, courses: state.courses.map((c) => (c.id === course.id ? { ...c, learnerCuts: next } : c)) });
    setDraft({ veryLow: String(next.veryLow), low: String(next.low), high: String(next.high) });
    setMsg({ type: "ok", text: "Zones saved. Slow and fast learners now follow them too." });
  }

  async function send() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await sendSupportNotes(course.id, cuts, candidates);
      setMsg({
        type: "ok",
        text: `${r.sent} support note${r.sent === 1 ? "" : "s"} sent.${r.skipped ? ` ${r.skipped} skipped: already sent in the last ${SUPPORT_REPEAT_DAYS} days.` : ""}`,
      });
    } catch (e) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "Could not send." });
    } finally {
      setBusy(false);
    }
  }

  const num = (v: string) => (v.trim() === "" ? NaN : Number(v));
  return (
    <section aria-labelledby="pt-avg" className="space-y-3" data-testid="class-average">
      <h2 id="pt-avg" className={sectionTitle}>
        Class average marks
      </h2>
      <p className="text-xs text-muted">
        Each student&apos;s average over all their CA, test and assignment scores so far (the three are weighted equally). {data.without > 0 ? `${data.without} student${data.without === 1 ? " has" : "s have"} no score yet and ${data.without === 1 ? "is" : "are"} left out. ` : ""}
        {data.mean !== null && `Class mean ${data.mean}%, SD ${data.sd}.`}
      </p>
      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <p className="text-sm font-semibold">Equal weights</p>
          <p className="mb-1 text-xs text-muted">CA, tests and assignments count the same.</p>
          <ClassAverageChart data={data} />
        </div>
        <div>
          <p className="text-sm font-semibold">With your weights</p>
          <p className="mb-1 text-xs text-muted">
            CA {w.ca}%, tests {w.tests}%, assignments {w.assignments}%{hasLab ? `, laboratory rubrics ${w.rubrics}%` : ""}. Set under Attainment; this curve follows any change. Theory rubrics are left out
            {hasLab ? "" : " (this course has no laboratory)"}.
            {weighted.mean !== null && ` Mean ${weighted.mean}%, SD ${weighted.sd}.`}
          </p>
          <ClassAverageChart data={weighted} name="Weighted average marks" testId="class-average-chart-weighted" />
          <p className="mt-1 text-xs text-muted">{moved === 0 ? "No student changes zone between the two." : `${moved} student${moved === 1 ? " is" : "s are"} in a different zone from the equal-weight curve.`}</p>
        </div>
      </div>

      <fieldset className="grid max-w-xl gap-2 rounded-xl border border-line p-3 sm:grid-cols-4">
        <legend className="px-1 text-sm font-semibold">Zones for this course</legend>
        {(
          [
            ["veryLow", "Well below under"],
            ["low", "Below under"],
            ["high", "Above from"],
          ] as const
        ).map(([k, label]) => (
          <label key={k} className="text-xs text-muted">
            {label} (%)
            <input className={`${inputCls} mt-1 w-full`} inputMode="decimal" value={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} />
          </label>
        ))}
        <div className="flex items-end gap-2">
          <button type="button" className={primaryBtn} onClick={() => saveCuts({ veryLow: num(draft.veryLow), low: num(draft.low), high: num(draft.high) })}>
            Save zones
          </button>
          <button type="button" className={secondaryBtn} onClick={() => saveCuts(DEFAULT_CUTS)}>
            Reset
          </button>
        </div>
      </fieldset>

      <div className="max-w-xl rounded-xl border border-line p-3 text-sm space-y-2">
        <p className="font-semibold">Support notes</p>
        <p className="text-xs text-muted">
          {candidates.length === 0
            ? `Nobody is below ${cuts.low}% right now.`
            : `${candidates.length} student${candidates.length === 1 ? " is" : "s are"} below ${cuts.low}%. They see: “${supportHeadline(cuts.low)}”, a few tips from their own marks, and buttons to ask for a remedy or talk to you. Nothing is sent until you press the button; nobody gets a second note within ${SUPPORT_REPEAT_DAYS} days.`}
        </p>
        {candidates.length > 0 && (
          <>
            <ul className="text-xs columns-2 gap-4">
              {candidates.map((c) => (
                <li key={c.student.id}>
                  {c.student.name} <span className="text-muted tabular-nums">{c.average}%</span>
                </li>
              ))}
            </ul>
            <button type="button" className={primaryBtn} disabled={busy} onClick={() => void send()}>
              {busy ? "Sending…" : `Send support notes to ${candidates.length}`}
            </button>
          </>
        )}
      </div>
      {msg && (
        <p role="status" className={`text-sm ${msg.type === "err" ? "text-red-700" : "text-emerald-700"}`}>
          {msg.text}
        </p>
      )}
    </section>
  );
}
