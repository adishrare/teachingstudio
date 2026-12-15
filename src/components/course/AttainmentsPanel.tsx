"use client";

import { coCoverage, untaughtCos } from "@/lib/co-coverage";
import { announceTrashed, moveToTrash } from "@/lib/trash";
import { useEffect, useState } from "react";
import { AlertTriangle, Check, Download, Plus, Trash2 } from "lucide-react";
import {
  COMPONENT_LABEL,
  INTERNAL_COMPONENTS,
  articulationMeans,
  computeAttainment,
  type Component,
  type CoResult,
} from "@/lib/attainment";
import { exitSurveySummary, setExitSurveyOpen, type ExitSurveySummary } from "@/lib/student-data";
import { CoDiagnosisPanel } from "./CoDiagnosisPanel";
import { mapArticulationWithAI } from "@/lib/ai-syllabus";
import { diagnose, type CoDiagnosis } from "@/lib/co-diagnosis";
import { NBA_POS_12, NBA_POS_GAPC4 } from "@/lib/outcomes";
import { getSettings, putSettings, toCsv } from "@/lib/rubrics";
import {
  cleanText,
  createId,
  type AttainmentAction,
  type AttainmentSettings,
  type CoPoMapping,
  type Course,
  type ProgramOutcome,
  type WorkspaceState,
} from "@/lib/store";
import { ProgrammeSharePanel } from "./ProgrammeSharePanel";
import { dangerQuietBtn, downloadText, inputCls, secondaryBtn, sectionTitle, smallInputCls, tdCls, thCls } from "./ui";

type Props = { course: Course; state: WorkspaceState; onUpdateState: (next: WorkspaceState) => void };

const SHORT: Record<Component, string> = { ca: "CA", tests: "Tests", assignments: "Assign.", rubrics: "Rubrics", external: "End-sem" };
const show = (v: number | null | undefined) => (v === null || v === undefined ? "–" : Number.isInteger(v) ? String(v) : v.toFixed(2));

export function AttainmentsPanel({ course, state, onUpdateState }: Props) {
  const diagnosis = diagnose(state, course);
  const report = diagnosis.report;
  const settings = report.settings;
  const cos = state.courseOutcomes.filter((c) => c.courseId === course.id);
  const pos = report.pos.map((p) => p.po);
  const scored = report.cos.filter((c) => c.final !== null);
  const met = scored.filter((c) => c.met).length;

  function exportCo() {
    const head = ["CO", "Statement", ...INTERNAL_COMPONENTS.map((c) => COMPONENT_LABEL[c]), "Internal", "End-semester", "Direct", "Exit survey", "Final", "Target", "Met"];
    const body = report.cos.map((c) => [
      c.co.code,
      c.co.statement,
      ...INTERNAL_COMPONENTS.map((k) => (c.components[k] ? c.components[k]!.level : "")),
      c.internal ?? "",
      c.external ?? "",
      c.direct ?? "",
      c.indirect ?? "",
      c.final ?? "",
      c.target,
      c.met === null ? "" : c.met ? "Yes" : "No",
    ]);
    const share = [
      [],
      ["Share of students reaching the threshold (" + settings.thresholdPct + "%)"],
      ["CO", ...[...INTERNAL_COMPONENTS, "external" as const].map((k) => COMPONENT_LABEL[k])],
      ...report.cos.map((c) => [
        c.co.code,
        ...[...INTERNAL_COMPONENTS, "external" as const].map((k) => {
          const r = c.components[k];
          return r ? `${r.attained} of ${r.students} (${r.sharePct}%)` : "";
        }),
      ]),
    ];
    downloadText(`${course.code}-CO-attainment.csv`, toCsv([[`${course.code} ${course.name}: CO attainment`], [], head, ...body, ...share]));
  }

  function exportPo() {
    const means = articulationMeans(state, course.id);
    const rows: (string | number)[][] = [
      [`${course.code} ${course.name}: course articulation matrix and PO/PSO attainment`],
      [],
      ["CO", ...pos.map((p) => p.code)],
      ...cos.map((co) => [
        co.code,
        ...pos.map((p) => state.coPoMappings.find((m) => m.coId === co.id && m.poId === p.id)?.strength ?? ""),
      ]),
      [course.code, ...pos.map((p) => means[p.id] ?? "")],
      [],
      ["Attainment", ...report.pos.map((p) => (p.value === null ? "" : p.value))],
    ];
    downloadText(`${course.code}-PO-attainment.csv`, toCsv(rows));
  }

  return (
    <div className="space-y-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold">Attainment</h1>
          <p className="mt-1 text-sm text-muted">
            {scored.length === 0
              ? "CO, PO and PSO attainment appear here as tagged marks come in."
              : `${met} of ${scored.length} CO${scored.length === 1 ? "" : "s"} with marks ${met === 1 ? "meets its" : "meet their"} target, from ${report.evidenceCount} question-wise marks.`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={secondaryBtn} onClick={exportCo} disabled={cos.length === 0}>
            <Download className="h-4 w-4" /> CO sheet
          </button>
          <button type="button" className={secondaryBtn} onClick={exportPo} disabled={pos.length === 0}>
            <Download className="h-4 w-4" /> PO and PSO sheet
          </button>
        </div>
      </header>

      {report.flags.length > 0 && (
        <div role="note" className="rounded-lg bg-butter-tint p-4 text-sm">
          <p className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 text-clay" /> Check before using these figures
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-6 text-muted marker:text-clay">
            {report.flags.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </div>
      )}

      <CoTable results={report.cos} settings={settings} lagging={new Map(diagnosis.cos.map((c) => [c.coId, c]))} />
      <CoDiagnosisPanel diagnosis={diagnosis} />
      <PoResults report={report} />
      <ProgrammeSharePanel course={course} report={report} />
      <Matrix course={course} state={state} onUpdateState={onUpdateState} />
      <Outcomes course={course} state={state} onUpdateState={onUpdateState} />
      <Survey course={course} state={state} onUpdateState={onUpdateState} />
      <Settings course={course} state={state} onUpdateState={onUpdateState} />
      <Actions course={course} state={state} results={report.cos} onUpdateState={onUpdateState} />
    </div>
  );
}

// ---------------------------------------------------------------------------
function CoTable({ results, settings, lagging }: { results: CoResult[]; settings: AttainmentSettings; lagging: Map<string, CoDiagnosis> }) {
  return (
    <section aria-labelledby="at-co" className="space-y-3">
      <div>
        <h2 id="at-co" className={sectionTitle}>
          Course outcomes
        </h2>
        <p className="mt-0.5 text-sm text-muted">
          Level 3 when {settings.levelCutsPct[2]}% or more of students reach {settings.thresholdPct}%, level 2 at {settings.levelCutsPct[1]}%, level 1 at{" "}
          {settings.levelCutsPct[0]}%. Point at a level to see the count.
        </p>
      </div>
      {results.length === 0 ? (
        <p className="text-sm text-muted">Add the course outcomes first.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-line">
                <th className={thCls}>CO</th>
                {INTERNAL_COMPONENTS.map((c) => (
                  <th key={c} className={`${thCls} text-center`} title={COMPONENT_LABEL[c]}>
                    {SHORT[c]}
                  </th>
                ))}
                <th className={`${thCls} text-center`}>Internal</th>
                <th className={`${thCls} text-center`}>End-sem</th>
                <th className={`${thCls} text-center`}>Direct</th>
                <th className={`${thCls} text-center`}>Survey</th>
                <th className={`${thCls} text-center`}>Final</th>
                <th className={`${thCls} text-center`}>Target</th>
                <th className={thCls}>
                  <span className="sr-only">Status</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {results.map((r) => (
                <tr key={r.co.id} className={lagging.get(r.co.id)?.lagging ? "bg-red-50 dark:bg-red-950/20" : undefined}>
                  <td className={tdCls}>
                    <span className="font-bold">{r.co.code}</span>
                  </td>
                  {INTERNAL_COMPONENTS.map((c) => {
                    const x = r.components[c];
                    return (
                      <td
                        key={c}
                        className="py-2 pr-3 text-center tabular-nums"
                        title={x ? `${x.attained} of ${x.students} students reached ${settings.thresholdPct}% (${x.sharePct}%)` : "Not assessed"}
                      >
                        {x ? x.level : <span className="text-muted">–</span>}
                      </td>
                    );
                  })}
                  <td className="py-2 pr-3 text-center tabular-nums">{show(r.internal)}</td>
                  <td
                    className="py-2 pr-3 text-center tabular-nums"
                    title={r.components.external ? `${r.components.external.attained} of ${r.components.external.students} students (${r.components.external.sharePct}%)` : "No question-wise marks"}
                  >
                    {show(r.external)}
                  </td>
                  <td className="py-2 pr-3 text-center tabular-nums">{show(r.direct)}</td>
                  <td className="py-2 pr-3 text-center tabular-nums">{show(r.indirect)}</td>
                  <td className="py-2 pr-3 text-center font-bold tabular-nums">{show(r.final)}</td>
                  <td className="py-2 pr-3 text-center tabular-nums text-muted">{show(r.target)}</td>
                  <td className="py-2 text-sm">
                    {r.met === null ? (
                      <span className="text-muted">No marks yet</span>
                    ) : r.met && lagging.get(r.co.id)?.lagging ? (
                      <span className="font-bold text-red-700">Below the {lagging.get(r.co.id)!.required} it is mapped at</span>
                    ) : r.met ? (
                      <span className="inline-flex items-center gap-1 font-medium">
                        <Check className="h-4 w-4 text-clay" /> Met
                      </span>
                    ) : (
                      <span className="font-medium text-rose">Below target</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function PoResults({ report }: { report: ReturnType<typeof computeAttainment> }) {
  if (report.pos.length === 0) return null;
  return (
    <section aria-labelledby="at-po" className="space-y-3">
      <div>
        <h2 id="at-po" className={sectionTitle}>
          Programme outcomes
        </h2>
        <p className="mt-0.5 text-sm text-muted">Mean of the final CO levels, weighted by each CO&apos;s mapping strength.</p>
      </div>
      <dl className="grid grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-2">
        {report.pos.map((p) => (
          <div key={p.po.id} className="rounded-lg border border-line px-3 py-2.5" title={p.po.statement}>
            <dt className="text-xs font-semibold text-muted">{p.po.code}</dt>
            <dd className={`mt-0.5 text-lg font-bold tabular-nums ${p.value === null ? "text-muted/60" : ""}`}>
              {p.value === null ? "–" : p.value.toFixed(2)}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Course articulation matrix (3.10.3)
// ---------------------------------------------------------------------------
function Matrix({ course, state, onUpdateState }: Props) {
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMsg, setAiMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [undo, setUndo] = useState<CoPoMapping[] | null>(null);
  const cos = state.courseOutcomes.filter((c) => c.courseId === course.id);
  const pos = state.programOutcomes
    .filter((p) => p.courseId === course.id)
    .sort((a, b) => (a.kind === b.kind ? a.sortOrder - b.sortOrder : a.kind === "PO" ? -1 : 1));
  if (pos.length === 0 || cos.length === 0) return null;
  const means = articulationMeans(state, course.id);

  function set(coId: string, poId: string, v: string) {
    const rest = state.coPoMappings.filter((m) => !(m.coId === coId && m.poId === poId));
    const next: CoPoMapping[] = v ? [...rest, { courseId: course.id, coId, poId, strength: Number(v) as 1 | 2 | 3 }] : rest;
    onUpdateState({ ...state, coPoMappings: next });
  }

  // One click: every CO against every PO and PSO. The proposal replaces this course's matrix at once;
  // Undo brings the old one back.
  async function suggest() {
    setAiBusy(true);
    setAiMsg(null);
    try {
      const withTopics = cos.map((c) => ({
        id: c.id,
        code: c.code,
        statement: c.statement,
        // Lab experiments are told apart so the AI can map them to the practical outcomes.
        topics: state.topics.filter((t) => t.courseId === course.id && t.coIds.includes(c.id)).map((t) => (t.kind === "lab" ? `${t.title} (lab experiment)` : t.title)),
      }));
      const proposal = await mapArticulationWithAI(withTopics, pos);
      if (proposal.size === 0) throw new Error("The AI returned no mapping. Try again, or fill the matrix by clicking.");
      const keep = state.coPoMappings.filter((m) => m.courseId !== course.id);
      const mine: CoPoMapping[] = [];
      for (const [coId, row] of proposal) for (const [poId, strength] of row) mine.push({ courseId: course.id, coId, poId, strength });
      setUndo(state.coPoMappings.filter((m) => m.courseId === course.id));
      onUpdateState({ ...state, coPoMappings: [...keep, ...mine] });
      setAiMsg({ ok: true, text: `The AI filled ${mine.length} cells for ${proposal.size} of ${cos.length} COs. Check them: change any cell, or Undo.` });
    } catch (e) {
      setAiMsg({ ok: false, text: e instanceof Error ? e.message : "The AI could not map the matrix." });
    }
    setAiBusy(false);
  }
  function undoSuggestion() {
    if (!undo) return;
    onUpdateState({ ...state, coPoMappings: [...state.coPoMappings.filter((m) => m.courseId !== course.id), ...undo] });
    setUndo(null);
    setAiMsg(null);
  }

  const coverage = coCoverage(state, course.id);
  const untaught = untaughtCos(state, course.id);
  return (
    <section aria-labelledby="at-cam" className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="at-cam" className={sectionTitle}>
            Course articulation matrix
          </h2>
          <p className="mt-0.5 text-sm text-muted">How strongly each CO addresses each outcome: 1 slight, 2 moderate, 3 substantial. Leave blank if not addressed.</p>
        </div>
        <button type="button" onClick={() => void suggest()} disabled={aiBusy} className={secondaryBtn}>
          {aiBusy ? "Asking the AI…" : "Suggest with AI"}
        </button>
      </div>
      {untaught.length > 0 && (
        <p className="rounded-lg bg-butter-tint px-3 py-2 text-xs">
          {untaught.map((c) => c.code).join(", ")} {untaught.length === 1 ? "has" : "have"} no syllabus topic and no lab experiment mapped to {untaught.length === 1 ? "it" : "them"}. Map them in Syllabus (theory) or Syllabus → Laboratory syllabus so the POs they serve are taught somewhere.
        </p>
      )}
      {aiMsg && (
        <p role={aiMsg.ok ? "status" : "alert"} className={`flex flex-wrap items-center gap-3 rounded-lg px-3 py-2 text-sm ${aiMsg.ok ? "bg-sage-tint text-deep-sage" : "bg-peach-tint text-rose"}`}>
          {aiMsg.text}
          {aiMsg.ok && undo && (
            <button type="button" onClick={undoSuggestion} className="font-bold underline">
              Undo
            </button>
          )}
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="text-sm">
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>CO</th>
              {pos.map((p) => (
                <th key={p.id} className="px-1 py-2 text-center text-xs font-semibold text-muted" title={p.statement}>
                  {p.code}
                </th>
              ))}
              <th className="px-3 py-2 text-center text-xs font-semibold text-muted" title="Syllabus topics mapped to this CO">
                Theory topics
              </th>
              <th className="px-3 py-2 text-center text-xs font-semibold text-muted" title="Lab experiments mapped to this CO">
                Lab experiments
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {cos.map((co) => (
              <tr key={co.id}>
                <td className="py-1.5 pr-3 font-bold" title={co.statement}>
                  {co.code}
                </td>
                {pos.map((p) => {
                  const m = state.coPoMappings.find((x) => x.coId === co.id && x.poId === p.id);
                  return (
                    <td key={p.id} className="px-1 py-1.5 text-center">
                      <select
                        value={m?.strength ?? ""}
                        aria-label={`${co.code} to ${p.code}`}
                        onChange={(e) => set(co.id, p.id, e.target.value)}
                        className={`w-12 rounded-md border px-1 py-1 text-center text-sm tabular-nums focus:border-clay focus:outline-none ${
                          m ? "border-slate bg-slate font-semibold text-white" : "border-line bg-white text-muted dark:bg-dark-bg"
                        }`}
                      >
                        <option value="">–</option>
                        <option value="1">1</option>
                        <option value="2">2</option>
                        <option value="3">3</option>
                      </select>
                    </td>
                  );
                })}
                {(() => {
                  const c = coverage.find((x) => x.co.id === co.id);
                  return (
                    <>
                      <td className={`px-3 py-1.5 text-center text-xs tabular-nums ${c && !c.theory.length && !c.lab.length ? "font-bold text-rose" : "text-muted"}`} title={c?.theory.map((t) => t.title).join("; ")}>
                        {c?.theory.length ?? 0}
                      </td>
                      <td className="px-3 py-1.5 text-center text-xs tabular-nums text-muted" title={c?.lab.map((t) => t.title).join("; ")}>
                        {c?.lab.length ?? 0}
                      </td>
                    </>
                  );
                })()}
              </tr>
            ))}
            <tr>
              <td className="py-2 pr-3 text-xs font-semibold text-muted">Mean</td>
              {pos.map((p) => (
                <td key={p.id} className="px-1 py-2 text-center text-xs tabular-nums text-muted">
                  {show(means[p.id])}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// POs and PSOs
// ---------------------------------------------------------------------------
function Outcomes({ course, state, onUpdateState }: Props) {
  const list = state.programOutcomes
    .filter((p) => p.courseId === course.id)
    .sort((a, b) => (a.kind === b.kind ? a.sortOrder - b.sortOrder : a.kind === "PO" ? -1 : 1));
  const [kind, setKind] = useState<"PO" | "PSO">("PSO");
  const [statement, setStatement] = useState("");

  function load(preset: { code: string; statement: string }[]) {
    const items: ProgramOutcome[] = preset.map((p, i) => ({
      id: createId(),
      courseId: course.id,
      kind: "PO",
      code: p.code,
      statement: p.statement,
      sortOrder: i + 1,
    }));
    onUpdateState({ ...state, programOutcomes: [...state.programOutcomes, ...items] });
  }

  function add(e: React.FormEvent) {
    e.preventDefault();
    const text = cleanText(statement).slice(0, 2000);
    if (!text) return;
    const same = list.filter((p) => p.kind === kind);
    let n = same.length + 1;
    while (list.some((p) => p.code === `${kind}${n}`)) n++;
    onUpdateState({
      ...state,
      programOutcomes: [
        ...state.programOutcomes,
        { id: createId(), courseId: course.id, kind, code: `${kind}${n}`, statement: text, sortOrder: Math.max(0, ...same.map((p) => p.sortOrder)) + 1 },
      ],
    });
    setStatement("");
  }

  function remove(p: ProgramOutcome) {
    const { state: next, item } = moveToTrash(state, {
      kind: "program_outcome",
      label: `${p.code}: ${p.statement.slice(0, 120)}`,
      courseId: course.id,
      take: {
        programOutcomes: (x: ProgramOutcome) => x.id === p.id,
        coPoMappings: (m: CoPoMapping) => m.poId === p.id,
      },
    });
    onUpdateState(next);
    announceTrashed(item);
  }

  function edit(p: ProgramOutcome, text: string) {
    const v = cleanText(text).slice(0, 2000);
    if (!v || v === p.statement) return;
    onUpdateState({ ...state, programOutcomes: state.programOutcomes.map((x) => (x.id === p.id ? { ...x, statement: v } : x)) });
  }

  return (
    <section aria-labelledby="at-pos" className="space-y-3">
      <div>
        <h2 id="at-pos" className={sectionTitle}>
          POs and PSOs
        </h2>
        <p className="mt-0.5 text-sm text-muted">The outcomes your programme uses. Edit them to match your programme&apos;s adopted list.</p>
      </div>

      {list.filter((p) => p.kind === "PO").length === 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={secondaryBtn} onClick={() => load(NBA_POS_GAPC4)}>
            Use NBA&apos;s 11 POs (GAPC 4.0)
          </button>
          <button type="button" className={secondaryBtn} onClick={() => load(NBA_POS_12)}>
            Use the earlier 12 POs
          </button>
          <span className="text-xs text-muted">NBA&apos;s 2024 SAR format uses 11; programmes on the older format use 12.</span>
        </div>
      )}

      {list.length > 0 && (
        <ul className="divide-y divide-line">
          {list.map((p) => (
            <li key={p.id} className="flex items-start gap-3 py-2">
              <span className="w-12 shrink-0 pt-1.5 text-sm font-bold">{p.code}</span>
              <textarea
                defaultValue={p.statement}
                rows={Math.min(4, Math.max(1, Math.ceil(p.statement.length / 115)))}
                aria-label={`${p.code} statement`}
                onBlur={(e) => edit(p, e.target.value)}
                className="min-w-0 flex-1 resize-y rounded-md border border-transparent bg-transparent px-2 py-1 text-sm leading-6 text-muted hover:border-line focus:border-clay focus:text-ink focus:outline-none"
              />
              <button type="button" className={`${dangerQuietBtn} mt-1`} onClick={() => remove(p)} aria-label={`Remove ${p.code}`}>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={add} className="flex flex-wrap items-center gap-2">
        <select value={kind} onChange={(e) => setKind(e.target.value as "PO" | "PSO")} aria-label="Kind" className={inputCls}>
          <option value="PSO">PSO</option>
          <option value="PO">PO</option>
        </select>
        <input
          value={statement}
          onChange={(e) => setStatement(e.target.value)}
          placeholder={kind === "PSO" ? "Programme-specific outcome statement" : "Programme outcome statement"}
          aria-label="Statement"
          className={`${inputCls} min-w-0 flex-1`}
        />
        <button type="submit" className={secondaryBtn} disabled={!statement.trim()}>
          <Plus className="h-4 w-4" /> Add {kind}
        </button>
      </form>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Course exit survey (indirect attainment)
// ---------------------------------------------------------------------------
function Survey({ course, state, onUpdateState }: Props) {
  const settings = getSettings(state, course);
  const cos = state.courseOutcomes.filter((c) => c.courseId === course.id);
  const [sum, setSum] = useState<ExitSurveySummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void exitSurveySummary(course.id).then((r) => live && setSum(r));
    return () => {
      live = false;
    };
  }, [course.id]);

  // The ratings come only from the students' answers, never typed in: the app copies the class means
  // into the attainment settings whenever they change.
  useEffect(() => {
    if (!sum) return;
    const same = JSON.stringify(settings.exitSurvey.ratings) === JSON.stringify(sum.means) && settings.exitSurvey.respondents === sum.respondents;
    if (!same) onUpdateState(putSettings(state, { ...settings, exitSurvey: { ratings: sum.means, respondents: sum.respondents } }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sum]);

  if (cos.length === 0) return null;

  async function toggle() {
    if (!sum) return;
    setBusy(true);
    setErr(null);
    try {
      await setExitSurveyOpen(course.id, !sum.isOpen);
      setSum(await exitSurveySummary(course.id));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not change the survey.");
    }
    setBusy(false);
  }

  return (
    <section aria-labelledby="at-survey" className="space-y-3">
      <div>
        <h2 id="at-survey" className={sectionTitle}>
          Course exit survey
        </h2>
        <p className="mt-0.5 text-sm text-muted">
          Students rate how well they achieved each CO, from 1 to 3, in their own account. You see only the class mean, once at least 3 students have answered. It
          makes up {100 - settings.directWeightPct}% of the final attainment.
        </p>
      </div>
      {!sum ? (
        <p className="rounded-xl border border-dashed border-line px-4 py-4 text-sm text-muted">The survey needs the app to be connected to its database.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className={`rounded-full px-3 py-1 text-xs font-bold ${sum.isOpen ? "bg-sage-tint text-deep-sage" : "bg-mist text-muted"}`}>{sum.isOpen ? "Open" : "Closed"}</span>
            <span>
              {sum.respondents} of {sum.enrolled} students answered
            </span>
            <button type="button" onClick={() => void toggle()} disabled={busy} className={secondaryBtn}>
              {sum.isOpen ? "Close the survey" : sum.respondents > 0 ? "Open it again" : "Open the survey"}
            </button>
            {err && <span role="alert" className="text-rose">{err}</span>}
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            {cos.map((co) => (
              <div key={co.id} className="text-sm">
                <span className="font-medium text-muted">{co.code}</span>{" "}
                <span className="font-black tabular-nums">{sum.means[co.id] !== undefined ? sum.means[co.id]!.toFixed(2) : "–"}</span>
              </div>
            ))}
          </div>
          {sum.respondents > 0 && sum.respondents < 3 && <p className="text-xs text-muted">Means appear when at least 3 students have answered, so that no one can be identified.</p>}
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Threshold, levels and weights (3.18.1, 3.18.2)
// ---------------------------------------------------------------------------
function Settings({ course, state, onUpdateState }: Props) {
  const settings = getSettings(state, course);
  const wSum = INTERNAL_COMPONENTS.reduce((n, c) => n + (settings.weights[c] ?? 0), 0);
  const [error, setError] = useState("");

  function save(p: Partial<AttainmentSettings>) {
    const next = { ...settings, ...p };
    const [a, b, c] = next.levelCutsPct;
    if (!(a < b && b < c && a > 0 && c <= 100)) {
      setError("Level cut-offs must rise from level 1 to level 3, between 1 and 100.");
      return;
    }
    setError("");
    onUpdateState(putSettings(state, next));
  }

  return (
    <section aria-labelledby="at-settings" className="space-y-4">
      <div>
        <h2 id="at-settings" className={sectionTitle}>
          How attainment is calculated
        </h2>
        <p className="mt-0.5 text-sm text-muted">Defaults are the department&apos;s proposal; NBA lets each programme set and justify its own.</p>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <fieldset className="space-y-3">
          <legend className="text-sm font-semibold">Levels</legend>
          <PctRow
            label="A student attains a CO with a score of at least"
            value={settings.thresholdPct}
            min={1}
            onSave={(n) => save({ thresholdPct: n })}
          />
          {([0, 1, 2] as const).map((i) => (
            <PctRow
              key={i}
              label={`Level ${i + 1} when the share of students attaining it is at least`}
              value={settings.levelCutsPct[i]}
              min={1}
              onSave={(n) => {
                const cuts = [...settings.levelCutsPct] as [number, number, number];
                cuts[i] = n;
                save({ levelCutsPct: cuts });
              }}
            />
          ))}
          <PctRow
            label="Weight of direct attainment in the final (the rest is the exit survey)"
            value={settings.directWeightPct}
            min={0}
            onSave={(n) => save({ directWeightPct: n })}
          />
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="text-sm font-semibold">Weights of internal components</legend>
          {INTERNAL_COMPONENTS.map((c) => (
            <PctRow key={c} label={COMPONENT_LABEL[c]} value={settings.weights[c]} min={0} onSave={(n) => save({ weights: { ...settings.weights, [c]: n } })} />
          ))}
          <p className={`text-xs ${wSum === 100 ? "text-muted" : "text-rose"}`}>
            {wSum === 100
              ? "Weights add up to 100%. A component with no marks for a CO is left out and the rest are rescaled."
              : `Weights add up to ${wSum}%. They should add up to 100%.`}
          </p>
        </fieldset>
      </div>
      {error && (
        <p role="alert" className="flex items-center gap-1.5 text-sm text-rose">
          <AlertTriangle className="h-4 w-4" /> {error}
        </p>
      )}
    </section>
  );
}

function PctRow({ label, value, min, onSave }: { label: string; value: number; min: number; onSave: (n: number) => void }) {
  return (
    <label className="grid grid-cols-[1fr_auto] items-center gap-3 text-sm">
      <span>{label}</span>
      <span className="flex items-center gap-1">
        <input
          type="number"
          min={min}
          max={100}
          defaultValue={value}
          onBlur={(e) => {
            const n = Number(e.target.value);
            if (!Number.isFinite(n) || n < min || n > 100) e.target.value = String(value);
            else if (n !== value) onSave(n);
          }}
          className={`${smallInputCls} w-16 text-right tabular-nums`}
        />
        <span className="w-3 text-muted">%</span>
      </span>
    </label>
  );
}

// ---------------------------------------------------------------------------
// Action register (3.18.3)
// ---------------------------------------------------------------------------
function Actions({ course, state, results, onUpdateState }: Props & { results: CoResult[] }) {
  const list = state.attainmentActions.filter((a) => a.courseId === course.id);
  const below = results.filter((r) => r.met === false && !list.some((a) => a.coId === r.co.id && a.status !== "closed"));

  function addFor(rs: CoResult[]) {
    const now = new Date().toISOString();
    const items: AttainmentAction[] = rs.map((r) => ({
      id: createId(),
      courseId: course.id,
      coId: r.co.id,
      finding: `${r.co.code} attained ${show(r.final)} against a target of ${show(r.target)}.`,
      action: "",
      owner: state.profile.fullName,
      result: "",
      status: "open",
      createdAt: now,
    }));
    onUpdateState({ ...state, attainmentActions: [...state.attainmentActions, ...items] });
  }

  function patch(a: AttainmentAction, p: Partial<AttainmentAction>) {
    onUpdateState({ ...state, attainmentActions: state.attainmentActions.map((x) => (x.id === a.id ? { ...x, ...p } : x)) });
  }

  const textField = (a: AttainmentAction, field: "finding" | "action" | "owner" | "result", label: string, rows = 2) => (
    <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
      {label}
      <textarea
        defaultValue={a[field]}
        rows={rows}
        onBlur={(e) => {
          const v = cleanText(e.target.value).slice(0, field === "owner" ? 200 : 4000);
          if (v !== a[field]) patch(a, { [field]: v });
        }}
        className={`${inputCls} resize-y font-normal`}
      />
    </label>
  );

  return (
    <section aria-labelledby="at-actions" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="at-actions" className={sectionTitle}>
            Action register
          </h2>
          <p className="mt-0.5 text-sm text-muted">For each CO below target: what was found, what you will do, and what happened next time.</p>
        </div>
        {below.length > 0 && (
          <button type="button" className={secondaryBtn} onClick={() => addFor(below)}>
            <Plus className="h-4 w-4" /> Add for {below.map((r) => r.co.code).join(", ")}
          </button>
        )}
      </div>
      {list.length === 0 ? (
        <p className="text-sm text-muted">No actions recorded.</p>
      ) : (
        <ul className="space-y-4">
          {list.map((a) => {
            const co = state.courseOutcomes.find((c) => c.id === a.coId);
            return (
              <li key={a.id} className="rounded-xl border border-line p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold">{co?.code ?? "CO removed"}</span>
                  <span className="flex items-center gap-2">
                    <select
                      value={a.status}
                      aria-label="Status"
                      onChange={(e) => patch(a, { status: e.target.value as AttainmentAction["status"] })}
                      className={smallInputCls}
                    >
                      <option value="open">Open</option>
                      <option value="in_progress">In progress</option>
                      <option value="closed">Closed</option>
                    </select>
                    <button
                      type="button"
                      className={dangerQuietBtn}
                      aria-label="Delete action"
                      onClick={() => {
                        const { state: next, item } = moveToTrash(state, {
                          kind: "attainment_action",
                          label: `Action: ${(a.action || a.finding || "untitled").slice(0, 120)}`,
                          courseId: course.id,
                          take: { attainmentActions: (x: AttainmentAction) => x.id === a.id },
                        });
                        onUpdateState(next);
                        announceTrashed(item);
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </span>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  {textField(a, "finding", "Finding")}
                  {textField(a, "action", "Corrective action")}
                  {textField(a, "owner", "Owner", 1)}
                  {textField(a, "result", "Result in the next offering")}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-xs text-muted">Sending an action to the department&apos;s gap register comes with the department admin console.</p>
    </section>
  );
}
