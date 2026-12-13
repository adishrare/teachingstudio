"use client";

/**
 * Where course outcomes lag and who to help first (teacher only). Everything is computed from the marks
 * in src/lib/co-diagnosis.ts; the page shows the figures and the remedies those rules produce.
 */
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { COMPONENT_LABEL } from "@/lib/attainment";
import { BANDS, BAND_LABEL, CLOSE_MARGIN, type Band, type CoDiagnosis, type Diagnosis, type StudentPicture } from "@/lib/co-diagnosis";
import { sectionTitle } from "./ui";

export const BAND_BAR: Record<Band, string> = {
  weak: "bg-red-800",
  average: "bg-red-300",
  strong: "bg-lime-500",
  stronger: "bg-green-600",
  strongest: "bg-green-800",
};

const BLOOM = ["", "Remember", "Understand", "Apply", "Analyse", "Evaluate", "Create"];

function BandBar({ bands, total, label }: { bands: Record<Band, number>; total: number; label: string }) {
  if (total === 0) return null;
  return (
    <div>
      <div className="flex h-3 overflow-hidden rounded-full bg-mist" role="img" aria-label={`${label}: ${BANDS.map((b) => `${bands[b]} ${BAND_LABEL[b].toLowerCase()}`).join(", ")}`}>
        {BANDS.map((b) => (bands[b] > 0 ? <span key={b} className={BAND_BAR[b]} style={{ width: `${(bands[b] / total) * 100}%` }} title={`${BAND_LABEL[b]}: ${bands[b]}`} /> : null))}
      </div>
      <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {BANDS.map((b) => (
          <li key={b} className="flex items-center gap-1.5">
            <span className={`h-2.5 w-2.5 rounded-full ${BAND_BAR[b]}`} aria-hidden />
            {BAND_LABEL[b]} <span className="font-bold tabular-nums">{bands[b]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Names({ people }: { people: StudentPicture[] }) {
  return (
    <ul className="mt-1 flex flex-wrap gap-1.5 text-xs">
      {people.map((p) => (
        <li key={p.studentId} className="rounded-full bg-sand/50 px-2 py-0.5">
          {p.name} <span className="tabular-nums text-muted">{Math.round(p.pct)}%</span>
        </li>
      ))}
    </ul>
  );
}

function CoCard({ d, threshold }: { d: CoDiagnosis; threshold: number }) {
  const byId = new Map(d.pictures.map((p) => [p.studentId, p]));
  return (
    <article className="rounded-xl border border-l-4 border-line border-l-red-700 p-4" aria-label={`${d.code} is lagging`}>
      <h3 className="text-base font-black">
        {d.code}
        <span className="ml-2 text-sm font-medium text-rose">
          level {d.level?.toFixed(2)} of the {d.required} it is mapped at
        </span>
      </h3>
      <p className="mt-1 text-sm text-muted">
        {d.attained} of {d.students} students reached {threshold}% ({d.sharePct}%); level {d.required} needs {d.neededSharePct}%
        {d.studentsNeeded > 0 ? `, which is ${d.studentsNeeded} more ${d.studentsNeeded === 1 ? "student" : "students"}.` : "."}
      </p>
      <div className="mt-3">
        <BandBar bands={d.bands} total={d.students} label={`${d.code} students`} />
      </div>

      <h4 className="mt-4 text-sm font-black">What to do</h4>
      <ul className="mt-2 space-y-3">
        {d.remedies.map((r) => (
          <li key={r.id} className="text-sm">
            <p className="font-bold">{r.title}</p>
            {r.detail && <p className="text-muted">{r.detail}</p>}
            {r.studentIds && (
              <details className="mt-1">
                <summary className="cursor-pointer text-xs font-bold text-slate dark:text-sky">Show the students</summary>
                <Names people={r.studentIds.map((id) => byId.get(id)).filter((x): x is StudentPicture => Boolean(x))} />
              </details>
            )}
          </li>
        ))}
      </ul>

      <details className="mt-4">
        <summary className="cursor-pointer text-sm font-bold text-slate dark:text-sky">The figures behind this</summary>
        <div className="mt-3 grid gap-4 text-sm md:grid-cols-2">
          <div>
            <p className="font-bold">By kind of assessment</p>
            <ul className="mt-1 space-y-0.5">
              {d.components.map((c) => (
                <li key={c.component} className="flex justify-between">
                  <span>{COMPONENT_LABEL[c.component]}</span>
                  <span className="tabular-nums">{c.sharePct}% reached {threshold}%</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="font-bold">By thinking level</p>
            <ul className="mt-1 space-y-0.5">
              {d.bloom.map((b) => (
                <li key={b.level} className="flex justify-between">
                  <span>{BLOOM[b.level]}</span>
                  <span className="tabular-nums">{b.pct}%</span>
                </li>
              ))}
              {d.bloom.length === 0 && <li className="text-muted">No tagged questions.</li>}
            </ul>
          </div>
          <div className="md:col-span-2">
            <p className="font-bold">Hardest questions</p>
            <div className="overflow-x-auto"><table className="mt-1 w-full text-xs">
              <thead>
                <tr className="text-left text-muted">
                  <th className="py-1 pr-2 font-medium">Question</th>
                  <th className="px-2 font-medium">Answered right</th>
                  <th className="px-2 font-medium">Separates strong from weak</th>
                  <th className="pl-2 font-medium">Reading</th>
                </tr>
              </thead>
              <tbody>
                {d.items.slice(0, 5).map((i) => (
                  <tr key={i.itemId} className="border-t border-line">
                    <td className="py-1 pr-2">{i.label}</td>
                    <td className="px-2 tabular-nums">{Math.round(i.difficulty * 100)}%</td>
                    <td className="px-2 tabular-nums">{i.discrimination === null ? "needs 10 students" : i.discrimination.toFixed(2)}</td>
                    <td className="pl-2">{i.verdict === "concept" ? "Concept gap" : i.verdict === "question" ? "Check the question" : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          </div>
          <div className="md:col-span-2 text-muted">
            {d.trend.direction
              ? `Class mean over ${d.trend.points.length} assessments: ${d.trend.points.map((p) => `${Math.round(p.pct)}%`).join(" → ")} (${d.trend.direction}).`
              : "Fewer than 3 dated assessments, so no trend yet."}{" "}
            {d.attendance.r === null ? "" : `Attendance and score: link ${d.attendance.r}.`}
          </div>
        </div>
      </details>
    </article>
  );
}

export function CoDiagnosisPanel({ diagnosis }: { diagnosis: Diagnosis }) {
  const T = diagnosis.report.settings.thresholdPct;
  const lagging = diagnosis.cos.filter((c) => c.lagging);
  const fine = diagnosis.cos.filter((c) => c.level !== null && !c.lagging);
  const po = diagnosis.pos.filter((p) => p.lagging);
  const total = diagnosis.overall.pictures.length;
  if (total === 0 && lagging.length === 0) return null;
  return (
    <section aria-labelledby="at-lag" className="space-y-4">
      <div>
        <h2 id="at-lag" className={sectionTitle}>
          Lagging outcomes and what to do
        </h2>
        <p className="mt-0.5 text-sm text-muted">
          An outcome is red when its level is below the strength it is mapped at in the articulation matrix. Students are placed by their score on the marks the app
          already holds: weak below {T - 20}%, average {T - 20}–{T - 1}%, strong {T}–{T + 14}%, stronger {T + 15}–{T + 29}%, strongest {T + 30}% and above. Only you see
          names.
        </p>
      </div>

      {total > 0 && (
        <div className="rounded-xl border border-line p-4">
          <p className="mb-2 text-sm font-black">Whole class, over all assessed outcomes</p>
          <BandBar bands={diagnosis.overall.bands} total={total} label="Whole class" />
        </div>
      )}

      {lagging.length === 0 && fine.length > 0 && (
        <p className="flex items-center gap-2 rounded-lg bg-sage-tint px-4 py-3 text-sm text-deep-sage">
          <CheckCircle2 className="h-4 w-4" aria-hidden /> Every assessed outcome reaches the level it is mapped at.
        </p>
      )}
      {lagging.map((d) => (
        <CoCard key={d.coId} d={d} threshold={T} />
      ))}
      {lagging.length > 0 && fine.length > 0 && <p className="text-sm text-muted">On track: {fine.map((c) => c.code).join(", ")}.</p>}

      {po.length > 0 && (
        <div className="space-y-3 rounded-xl border border-line p-4">
          <p className="flex items-center gap-2 text-sm font-black">
            <AlertTriangle className="h-4 w-4 text-rose" aria-hidden /> To reach the programme outcomes, lift these students first
          </p>
          {po.map((p) => (
            <div key={p.poId} className="text-sm">
              <p>
                <span className="font-bold">{p.code}</span> is {p.value?.toFixed(2)} where it is mapped at {p.required}; held back by {p.laggingCos.join(", ")}.
              </p>
              {p.priority.length === 0 ? (
                <p className="text-muted">No one is within {CLOSE_MARGIN} marks of the threshold; the students are further behind, see the outcome cards above.</p>
              ) : (
                <ul className="mt-1 flex flex-wrap gap-1.5 text-xs">
                  {p.priority.map((s) => (
                    <li key={s.studentId} className="rounded-full bg-sand/50 px-2 py-0.5">
                      {s.name} <span className="text-muted">close in {s.cos.join(", ")}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
