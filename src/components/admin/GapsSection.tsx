"use client";

/** Gap analysis (GA-9 to GA-20): attainment against targets, candidate gaps, the register with actions and impact, the three-year view and the University log. */
import { useCallback, useEffect, useState } from "react";
import { adminStructure, type Programme } from "@/lib/admin";
import { ACTION_LABEL, SOURCE_LABEL, STATUS_LABEL, decideGap, deleteAction, deleteGap, deleteUniv, draftGap, gapId, gapsOf, parseRolls, refreshGaps, saveAction, saveGap, saveGapRules, saveTargets, saveUniv, attainmentOf, universityLog,
  type ActionKind, type AttainmentView, type Gap, type GapRules, type GapStatus, type GapType, type UnivEntry } from "@/lib/gaps";
import { buildSar, sarDocx, sarXlsx } from "@/lib/sar-export";
import { logSarExport, saveSarTemplate, sarFacts, sarTemplate, type SarColumn, type SarTemplate } from "@/lib/gaps";
import { Empty, btn, card, input, quiet } from "./ui";

const fmt = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "-");
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const prevYear = (y: string) => `${Number(y.slice(0, 4)) - 1}-${Number(y.slice(5)) - 1}`;
type Tab = "attainment" | "candidates" | "register" | "three" | "university" | "sar";
const TABS: { id: Tab; label: string }[] = [{ id: "attainment", label: "Attainment and targets" }, { id: "candidates", label: "Candidate gaps" }, { id: "register", label: "Gap register" }, { id: "three", label: "Three years" }, { id: "university", label: "University log" }, { id: "sar", label: "SAR export" }];

function Part({ p }: { p?: { mean: number | null; n: number; low: boolean } | null }) {
  if (!p) return <span className="text-muted">-</span>;
  return <span>{p.mean ?? "-"} <span className="text-xs text-muted">({p.n}{p.low ? ", low response" : ""})</span></span>;
}

function AttainmentTab({ programme, year, canEdit, dept }: { programme: string; year: string; canEdit: boolean; dept: string }) {
  const [a, setA] = useState<AttainmentView | null>(null);
  const [rule, setRule] = useState<"direct" | "mean_cap">("direct");
  const [cap, setCap] = useState(2);
  const [t, setT] = useState<Record<string, string>>({});
  const [rules, setRules] = useState<GapRules | null>(null);
  const [msg, setMsg] = useState("");
  const load = useCallback(() => {
    attainmentOf(programme, year).then((r) => { setA(r); setRule(r.rule); setCap(r.cap); setRules(r.rules); setT(Object.fromEntries(r.outcomes.map((o) => [o.code, o.target !== null ? String(o.target) : ""]))); }).catch((e) => setMsg(errText(e)));
  }, [programme, year]);
  useEffect(() => { load(); }, [load]);
  if (!a) return <p className="text-sm text-muted">{msg || "Loading…"}</p>;
  return (
    <div className="space-y-4" data-testid="attainment-tab">
      <div className={`${card} overflow-x-auto`}>
        <table className="w-full min-w-max text-sm">
          <thead><tr className="text-left"><th scope="col" className="pr-3">Outcome</th><th scope="col" className="pr-3">Courses</th><th scope="col" className="pr-3">Direct</th><th scope="col" className="pr-3">Exit survey</th><th scope="col" className="pr-3">Alumni</th><th scope="col" className="pr-3">Employer</th><th scope="col" className="pr-3">Combined</th><th scope="col" className="pr-3">Target</th><th scope="col">Status</th></tr></thead>
          <tbody>{a.outcomes.map((o) => (
            <tr key={o.code} className="border-t border-line/60">
              <th scope="row" className="py-1.5 pr-3 text-left" title={o.statement}>{o.code}</th><td className="pr-3">{o.courses}</td><td className="pr-3">{o.direct ?? "-"}</td>
              <td className="pr-3"><Part p={o.exit} /></td><td className="pr-3"><Part p={o.alumni} /></td><td className="pr-3"><Part p={o.employer} /></td>
              <td className="pr-3 font-semibold">{o.combined ?? "-"}</td><td className="pr-3">{o.target ?? "-"}</td>
              <td>{o.combined === null ? <span className="text-muted">No data</span> : o.target === null ? <span className="text-muted">No target</span> : o.below ? <span className="rounded-full bg-peach-tint px-2.5 py-0.5 text-xs font-semibold text-rose">Below target</span> : <span className="text-deep-sage">Met</span>}</td>
            </tr>))}</tbody>
        </table>
        <p className="mt-2 text-xs text-muted">Direct is the mean of the PO and PSO levels that teachers published for the year (a course counts once). Surveys with fewer responses than the low-response limit are shown but not combined. Combined weights: direct {a.rules.wDirect}, exit {a.rules.wExit}, alumni {a.rules.wAlumni}, employer {a.rules.wEmployer}.</p>
      </div>
      {canEdit && (
        <form className={`${card} space-y-3`} onSubmit={async (e) => { e.preventDefault(); setMsg(""); try { await saveTargets(programme, year, rule, cap, Object.fromEntries(Object.entries(t).filter(([, v]) => v !== "").map(([k, v]) => [k, Number(v)]))); setMsg("Targets saved."); load(); } catch (x) { setMsg(errText(x)); } }}>
          <h3 className="text-base font-bold">Targets for {year}</h3>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="radio" checked={rule === "direct"} onChange={() => setRule("direct")} /> Set a target for each outcome</label>
            <label className="flex items-center gap-2"><input type="radio" checked={rule === "mean_cap"} onChange={() => setRule("mean_cap")} /> The mean attainment of all POs and PSOs, capped at <input type="number" step={0.1} min={0} max={3} value={cap} onChange={(e) => setCap(Number(e.target.value))} className={`${input} w-20`} /></label>
          </div>
          {rule === "direct" && <div className="flex flex-wrap gap-2">{a.outcomes.map((o) => <label key={o.code} className="text-xs font-bold">{o.code}<input type="number" step={0.1} min={0} max={3} value={t[o.code] ?? ""} onChange={(e) => setT({ ...t, [o.code]: e.target.value })} className={`${input} mt-1 block w-20 font-normal`} /></label>)}</div>}
          <div className="flex items-center gap-3"><button className={btn}>Save targets</button>{msg && <span role="status" className="text-sm text-muted">{msg}</span>}</div>
          <p className="text-xs text-muted">The rule you choose is printed in the SAR export.</p>
        </form>
      )}
      {canEdit && rules && <RulesForm dept={dept} rules={rules} onSaved={load} />}
    </div>
  );
}

function RulesForm({ dept, rules, onSaved }: { dept: string; rules: GapRules; onSaved: () => void }) {
  const [r, setR] = useState(rules);
  const [msg, setMsg] = useState("");
  const f = (k: keyof GapRules, label: string, step = 1) => <label className="text-xs font-bold">{label}<input type="number" step={step} value={r[k]} onChange={(e) => setR({ ...r, [k]: Number(e.target.value) })} className={`${input} mt-1 block w-24 font-normal`} /></label>;
  return (
    <details className={`${card} text-sm`}>
      <summary className="cursor-pointer font-semibold">Survey threshold and weights</summary>
      <div className="mt-3 flex flex-wrap items-end gap-3">{f("surveyThreshold", "Gap if survey mean below", 0.1)}{f("wDirect", "Weight: direct")}{f("wExit", "Weight: exit survey")}{f("wAlumni", "Weight: alumni")}{f("wEmployer", "Weight: employer")}
        <button type="button" className={btn} onClick={async () => { try { await saveGapRules(dept, r); setMsg("Saved."); onSaved(); } catch (e) { setMsg(errText(e)); } }}>Save</button>{msg && <span role="status">{msg}</span>}</div>
    </details>
  );
}

function Evidence({ g }: { g: Gap }) {
  const e = g.evidence as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  return (
    <p className="text-xs text-muted">
      {e.attainment && <>Attainment {e.attainment.combined} against a target of {e.target}. </>}
      {e.coverage && <>{e.coverage.courses} courses map it, mean {e.coverage.mean ?? "none"}. </>}
      {e.surveys && Object.entries(e.surveys as Record<string, { mean: number; n: number }>).map(([k, v]) => <span key={k}>{k} survey mean {v.mean} ({v.n}). </span>)}
      {e.feedback && <>{e.feedback.forum}, {fmt(e.feedback.heldOn)}. </>}
      {e.course && <>From course {e.course.code} {e.course.name}. </>}
    </p>
  );
}

function CandidatesTab({ programme, year, canEdit, onChanged }: { programme: string; year: string; canEdit: boolean; onChanged: () => void }) {
  const [gaps, setGaps] = useState<Gap[]>([]);
  const [msg, setMsg] = useState("");
  const [reason, setReason] = useState<Record<string, string>>({});
  const [type, setType] = useState<Record<string, GapType>>({});
  const load = useCallback(() => { gapsOf(programme, year).then(setGaps).catch((e) => setMsg(errText(e))); }, [programme, year]);
  useEffect(() => { load(); }, [load]);
  const cands = gaps.filter((g) => g.decision === "candidate");
  const rejected = gaps.filter((g) => g.decision === "rejected");
  const act = async (fn: () => Promise<void>) => { setMsg(""); try { await fn(); load(); onChanged(); } catch (e) { setMsg(errText(e)); } };
  return (
    <div className="space-y-3" data-testid="candidates-tab">
      {canEdit && <button type="button" className={btn} onClick={() => void act(async () => { const n = await refreshGaps(programme, year); setMsg(n ? `${n} new candidate${n === 1 ? "" : "s"} found.` : "Nothing new: every shortfall already has a candidate."); })}>Find candidate gaps for {year}</button>}
      {msg && <p role="status" className="text-sm text-muted">{msg}</p>}
      {cands.length === 0 && <Empty>No candidate waiting. Candidates come from attainment below target, weak matrix coverage, low survey ratings, curriculum feedback and teachers&apos; proposals.</Empty>}
      {cands.map((g) => (
        <div key={g.id} className={card}>
          <p className="text-xs font-bold text-muted">{gapId(g)} · {SOURCE_LABEL[g.source] ?? g.source} · {g.poCodes.join(", ") || "no outcome"}</p>
          <p className="mt-1 text-sm">{g.statement}</p>
          <Evidence g={g} />
          {canEdit && (
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <label className="text-xs font-bold">Kind<select value={type[g.id] ?? ""} onChange={(e) => setType({ ...type, [g.id]: e.target.value as GapType })} className={`${input} mt-1 block font-normal`}><option value="">Choose…</option><option value="curricular">Curricular: the syllabus lacks it</option><option value="delivery">Delivery: taught but not attained</option></select></label>
              <label className="text-xs font-bold">Reason<input value={reason[g.id] ?? ""} onChange={(e) => setReason({ ...reason, [g.id]: e.target.value })} maxLength={600} className={`${input} mt-1 block w-72 font-normal`} placeholder="Why confirm or reject" /></label>
              <button type="button" className={btn} onClick={() => void act(() => decideGap(g.id, "confirm", reason[g.id] ?? "", type[g.id] ?? null))}>Confirm as a gap</button>
              <button type="button" className={quiet} onClick={() => void act(() => decideGap(g.id, "reject", reason[g.id] ?? "", null))}>Reject</button>
            </div>
          )}
        </div>
      ))}
      {rejected.length > 0 && <details className="text-sm"><summary className="cursor-pointer font-semibold">Rejected candidates ({rejected.length})</summary><ul className="mt-2 list-disc space-y-1 pl-5">{rejected.map((g) => <li key={g.id}>{gapId(g)} {g.statement} <span className="text-muted">Reason: {g.reason}</span></li>)}</ul></details>}
    </div>
  );
}

function ActionForm({ gap, onDone }: { gap: Gap; onDone: () => void }) {
  const [f, setF] = useState({ kind: "workshop" as ActionKind, description: "", onDate: "", resourcePerson: "", designation: "", semester: "", rolls: "" });
  const [err, setErr] = useState("");
  return (
    <form className="mt-2 grid gap-2 rounded-lg bg-mist/50 p-3 sm:grid-cols-2" onSubmit={async (e) => { e.preventDefault(); setErr(""); try { await saveAction(gap.id, { kind: f.kind, description: f.description, onDate: f.onDate || null, resourcePerson: f.resourcePerson, designation: f.designation, poCodes: gap.poCodes, semester: f.semester ? Number(f.semester) : null, rolls: parseRolls(f.rolls) }); setF({ ...f, description: "", rolls: "" }); onDone(); } catch (x) { setErr(errText(x)); } }}>
      <label className="text-xs font-bold">Action<select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as ActionKind })} className={`${input} mt-1 block w-full font-normal`}>{(Object.keys(ACTION_LABEL) as ActionKind[]).map((k) => <option key={k} value={k}>{ACTION_LABEL[k]}</option>)}</select></label>
      <label className="text-xs font-bold">Date<input type="date" value={f.onDate} onChange={(e) => setF({ ...f, onDate: e.target.value })} className={`${input} mt-1 block w-full font-normal`} /></label>
      <label className="text-xs font-bold sm:col-span-2">What was or will be done<input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} maxLength={1500} className={`${input} mt-1 block w-full font-normal`} required /></label>
      <label className="text-xs font-bold">Resource person<input value={f.resourcePerson} onChange={(e) => setF({ ...f, resourcePerson: e.target.value })} className={`${input} mt-1 block w-full font-normal`} /></label>
      <label className="text-xs font-bold">Designation<input value={f.designation} onChange={(e) => setF({ ...f, designation: e.target.value })} className={`${input} mt-1 block w-full font-normal`} /></label>
      <label className="text-xs font-bold">Semester of the students (blank: every semester)<input type="number" min={1} max={12} value={f.semester} onChange={(e) => setF({ ...f, semester: e.target.value })} className={`${input} mt-1 block w-24 font-normal`} /></label>
      <label className="text-xs font-bold sm:col-span-2">Roll numbers of students present (paste; the percentage is counted from the roster)<textarea value={f.rolls} onChange={(e) => setF({ ...f, rolls: e.target.value })} rows={2} className={`${input} mt-1 block w-full font-normal`} /></label>
      <div className="sm:col-span-2"><button className={btn}>Add action</button>{err && <span role="alert" className="ml-3 text-sm text-rose">{err}</span>}</div>
    </form>
  );
}

function GapCard({ programme, g, canEdit, outcomes, att, onChanged }: { programme: string; g: Gap; canEdit: boolean; outcomes: { code: string; statement: string }[]; att: AttainmentView | null; onChanged: () => void }) {
  const [edit, setEdit] = useState({ statement: g.statement, type: g.type ?? "", owner: g.owner, targetDate: g.targetDate ?? "", status: g.status, poCodes: g.poCodes.join(", ") });
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState("");
  const [draft, setDraft] = useState<{ statement: string; type: GapType; actions: { kind: ActionKind; description: string }[]; provider?: string } | null>(null);
  const act = async (fn: () => Promise<void>) => { setMsg(""); try { await fn(); onChanged(); } catch (e) { setMsg(errText(e)); } };
  const imp = g.impact;
  return (
    <div className={card} data-testid="gap-card">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-bold">{gapId(g)}</span><span className="rounded-full bg-mist px-2.5 py-0.5 text-xs font-semibold">{g.type === "curricular" ? "Curricular" : g.type === "delivery" ? "Delivery" : "Not classed"}</span>
        <span className="rounded-full bg-mist px-2.5 py-0.5 text-xs font-semibold">{STATUS_LABEL[g.status]}</span><span className="text-xs text-muted">{g.year} · {g.poCodes.join(", ")}</span>
        {imp.targetMet !== null && <span className={`ml-auto rounded-full px-2.5 py-0.5 text-xs font-semibold ${imp.targetMet ? "bg-sage-tint text-deep-sage" : "bg-peach-tint text-rose"}`}>{imp.targetMet ? `Target met in ${imp.year}` : `Target not met in ${imp.year}`}</span>}
      </div>
      <p className="mt-1 text-sm">{g.statement}</p>
      <Evidence g={g} />
      {g.reason && <p className="text-xs text-muted">Decision: {g.reason}</p>}
      <p className="mt-1 text-xs text-muted">Responsible: {g.owner || "not set"} · Target date: {fmt(g.targetDate)} · Impact in {imp.year}: {imp.outcomes.map((o) => `${o.code} ${o.next?.combined ?? "no data"}${o.target !== null ? ` (target ${o.target})` : ""}`).join(", ") || "-"}</p>
      {g.actions.length > 0 && (
        <table className="mt-2 w-full text-sm"><thead><tr className="text-left"><th scope="col">Action</th><th scope="col">Date</th><th scope="col">Resource person</th><th scope="col">Present</th><th scope="col" /></tr></thead>
          <tbody>{g.actions.map((a) => (
            <tr key={a.id} className="border-t border-line/60"><td className="py-1">{ACTION_LABEL[a.kind]}: {a.description}</td><td>{fmt(a.onDate)}</td><td>{a.resourcePerson}{a.designation ? `, ${a.designation}` : ""}</td>
              <td>{a.attendance.percent !== null ? `${a.attendance.percent}% (${a.attendance.present} of ${a.attendance.total})` : "-"}</td><td>{canEdit && <button type="button" className={quiet} onClick={() => void act(() => deleteAction(a.id))}>Remove</button>}</td></tr>))}</tbody></table>
      )}
      {canEdit && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={quiet} onClick={() => setOpen(!open)}>{open ? "Close editor" : "Edit and add actions"}</button>
          <button type="button" className={quiet} onClick={() => void act(async () => { const d = await draftGap(g, outcomes, att); setDraft(d); })}>Draft with AI</button>
        </div>
      )}
      {draft && (
        <div className="mt-3 space-y-2 rounded-lg bg-sand/50 p-3 text-sm" data-testid="ai-draft">
          <p className="font-semibold">AI draft (check and edit before using)</p>
          <p>{draft.statement}</p>
          <p className="text-muted">Suggested class: {draft.type === "curricular" ? "Curricular" : "Delivery"}</p>
          <ul className="list-disc pl-5">{draft.actions.map((a, i) => <li key={i}>{ACTION_LABEL[a.kind]}: {a.description}</li>)}</ul>
          <div className="flex gap-2">
            <button type="button" className={btn} onClick={() => { setEdit({ ...edit, statement: draft.statement, type: draft.type }); setOpen(true); setDraft(null); }}>Use the statement</button>
            <button type="button" className={quiet} onClick={() => void act(async () => { for (const a of draft.actions) await saveAction(g.id, { kind: a.kind, description: a.description, onDate: null, resourcePerson: "", designation: "", poCodes: g.poCodes, semester: null, rolls: [] }); setDraft(null); })}>Add the actions as planned</button>
            <button type="button" className={quiet} onClick={() => setDraft(null)}>Discard</button>
          </div>
        </div>
      )}
      {open && canEdit && (
        <div className="mt-3 space-y-2 border-t border-line pt-3">
          <textarea value={edit.statement} onChange={(e) => setEdit({ ...edit, statement: e.target.value })} rows={2} maxLength={2000} aria-label="Gap statement" className={`${input} w-full`} />
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs font-bold">Kind<select value={edit.type} onChange={(e) => setEdit({ ...edit, type: e.target.value })} className={`${input} mt-1 block font-normal`}><option value="">Not classed</option><option value="curricular">Curricular</option><option value="delivery">Delivery</option></select></label>
            <label className="text-xs font-bold">Status<select value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value as GapStatus })} className={`${input} mt-1 block font-normal`}>{(Object.keys(STATUS_LABEL) as GapStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select></label>
            <label className="text-xs font-bold">Responsible faculty<input value={edit.owner} onChange={(e) => setEdit({ ...edit, owner: e.target.value })} className={`${input} mt-1 block w-48 font-normal`} /></label>
            <label className="text-xs font-bold">Target date<input type="date" value={edit.targetDate} onChange={(e) => setEdit({ ...edit, targetDate: e.target.value })} className={`${input} mt-1 block font-normal`} /></label>
            <label className="text-xs font-bold">POs / PSOs<input value={edit.poCodes} onChange={(e) => setEdit({ ...edit, poCodes: e.target.value })} className={`${input} mt-1 block w-32 font-normal`} /></label>
            <button type="button" className={btn} onClick={() => void act(() => saveGap(programme, { id: g.id, year: g.year, statement: edit.statement, type: (edit.type || null) as GapType | null, poCodes: edit.poCodes.split(/[ ,]+/).map((x) => x.toUpperCase()).filter(Boolean), owner: edit.owner, targetDate: edit.targetDate || null, status: edit.status }))}>Save</button>
          </div>
          <ActionForm gap={g} onDone={onChanged} />
          {g.status === "open" && <button type="button" className={quiet} onClick={() => void act(() => deleteGap(g.id))}>Remove this gap</button>}
        </div>
      )}
      {msg && <p role="alert" className="mt-2 text-sm text-rose">{msg}</p>}
    </div>
  );
}

function RegisterTab({ programme, year, canEdit, outcomes }: { programme: string; year: string; canEdit: boolean; outcomes: { code: string; statement: string }[] }) {
  const [gaps, setGaps] = useState<Gap[]>([]);
  const [att, setAtt] = useState<AttainmentView | null>(null);
  const [err, setErr] = useState("");
  const [f, setF] = useState({ statement: "", type: "", poCodes: "" });
  const load = useCallback(() => { gapsOf(programme, year).then(setGaps).catch((e) => setErr(errText(e))); attainmentOf(programme, year).then(setAtt).catch(() => setAtt(null)); }, [programme, year]);
  useEffect(() => { load(); }, [load]);
  const confirmed = gaps.filter((g) => g.decision === "confirmed");
  return (
    <div className="space-y-3" data-testid="register-tab">
      {err && <p role="alert" className="text-sm text-rose">{err}</p>}
      {confirmed.length === 0 && <Empty>No confirmed gap for {year} yet. Confirm candidates, or add a gap below.</Empty>}
      {confirmed.map((g) => <GapCard key={g.id} programme={programme} g={g} canEdit={canEdit} outcomes={outcomes} att={att} onChanged={load} />)}
      {canEdit && (
        <form className={`${card} space-y-2`} onSubmit={async (e) => { e.preventDefault(); setErr(""); try { await saveGap(programme, { year, statement: f.statement, type: (f.type || null) as GapType | null, poCodes: f.poCodes.split(/[ ,]+/).map((x) => x.toUpperCase()).filter(Boolean), owner: "", targetDate: null, status: "open" }); setF({ statement: "", type: "", poCodes: "" }); load(); } catch (x) { setErr(errText(x)); } }}>
          <h3 className="text-base font-bold">Add a gap yourself</h3>
          <textarea value={f.statement} onChange={(e) => setF({ ...f, statement: e.target.value })} rows={2} maxLength={2000} aria-label="Gap statement" className={`${input} w-full`} required />
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs font-bold">Kind<select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} className={`${input} mt-1 block font-normal`}><option value="">Not classed</option><option value="curricular">Curricular</option><option value="delivery">Delivery</option></select></label>
            <label className="text-xs font-bold">POs / PSOs<input value={f.poCodes} onChange={(e) => setF({ ...f, poCodes: e.target.value })} className={`${input} mt-1 block w-32 font-normal`} placeholder="PO3, PSO1" /></label>
            <button className={btn}>Add to the register</button>
          </div>
        </form>
      )}
    </div>
  );
}

function ThreeYearTab({ programme, year }: { programme: string; year: string }) {
  const years = [year, prevYear(year), prevYear(prevYear(year))];
  const [data, setData] = useState<{ gaps: Gap[]; att: (AttainmentView | null)[] } | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    Promise.all([gapsOf(programme, null), ...years.map((y) => attainmentOf(programme, y).catch(() => null))]).then(([gaps, ...att]) => setData({ gaps: gaps as Gap[], att: att as (AttainmentView | null)[] })).catch((e) => setErr(errText(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [programme, year]);
  if (!data) return <p className="text-sm text-muted">{err || "Loading…"}</p>;
  const label = ["CAY", "CAYm1", "CAYm2"];
  return (
    <div className="grid gap-3 md:grid-cols-3" data-testid="three-year">
      {years.map((y, i) => {
        const gs = data.gaps.filter((g) => g.year === y && g.decision === "confirmed");
        const acts = gs.reduce((n, g) => n + g.actions.length, 0);
        const met = gs.filter((g) => g.impact.targetMet === true).length;
        const att = data.att[i];
        const below = att?.outcomes.filter((o) => o.below).map((o) => o.code) ?? [];
        return (
          <div key={y} className={card}>
            <h3 className="text-base font-bold">{label[i]} <span className="font-normal text-muted">{y}</span></h3>
            <dl className="mt-2 space-y-1 text-sm">
              <div className="flex justify-between"><dt>Gaps</dt><dd className="font-semibold">{gs.length}</dd></div>
              <div className="flex justify-between"><dt>Curricular / delivery</dt><dd>{gs.filter((g) => g.type === "curricular").length} / {gs.filter((g) => g.type === "delivery").length}</dd></div>
              <div className="flex justify-between"><dt>Actions</dt><dd>{acts}</dd></div>
              <div className="flex justify-between"><dt>Closed or carried forward</dt><dd>{gs.filter((g) => g.status === "closed").length} / {gs.filter((g) => g.status === "carried_forward").length}</dd></div>
              <div className="flex justify-between"><dt>Target met the next year</dt><dd>{met} of {gs.length}</dd></div>
              <div className="flex justify-between"><dt>Outcomes below target</dt><dd>{att ? (below.join(", ") || "none") : "no data"}</dd></div>
            </dl>
          </div>
        );
      })}
    </div>
  );
}

function UniversityTab({ programme, canEdit }: { programme: string; canEdit: boolean }) {
  const [list, setList] = useState<UnivEntry[]>([]);
  const [err, setErr] = useState("");
  const [f, setF] = useState({ sentOn: new Date().toISOString().slice(0, 10), kind: "letter", referenceNo: "", summary: "", attachment: "", response: "", responseOn: "" });
  const load = useCallback(() => { universityLog(programme).then(setList).catch((e) => setErr(errText(e))); }, [programme]);
  useEffect(() => { load(); }, [load]);
  return (
    <div className="space-y-3" data-testid="university-tab">
      <p className="text-sm text-muted">Letters, emails and Board of Studies submissions to the University about curricular gaps and new content or add-on courses, with its response. The University&apos;s name is taken from Institute settings.</p>
      {canEdit && (
        <form className={`${card} grid gap-2 sm:grid-cols-2`} onSubmit={async (e) => { e.preventDefault(); setErr(""); try { await saveUniv(programme, { ...f, responseOn: f.responseOn || null }); setF({ ...f, referenceNo: "", summary: "", attachment: "", response: "", responseOn: "" }); load(); } catch (x) { setErr(errText(x)); } }}>
          <label className="text-xs font-bold">Date sent<input type="date" value={f.sentOn} onChange={(e) => setF({ ...f, sentOn: e.target.value })} className={`${input} mt-1 block w-full font-normal`} required /></label>
          <label className="text-xs font-bold">Kind<select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} className={`${input} mt-1 block w-full font-normal`}><option value="letter">Letter</option><option value="email">Email</option><option value="bos">Board of Studies submission</option></select></label>
          <label className="text-xs font-bold">Reference number<input value={f.referenceNo} onChange={(e) => setF({ ...f, referenceNo: e.target.value })} maxLength={80} className={`${input} mt-1 block w-full font-normal`} /></label>
          <label className="text-xs font-bold">Where the copy is kept<input value={f.attachment} onChange={(e) => setF({ ...f, attachment: e.target.value })} maxLength={300} className={`${input} mt-1 block w-full font-normal`} placeholder="a link or the file's location" /></label>
          <label className="text-xs font-bold sm:col-span-2">Summary<textarea value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} rows={2} maxLength={2000} className={`${input} mt-1 block w-full font-normal`} required /></label>
          <label className="text-xs font-bold sm:col-span-2">University&apos;s response (if any)<textarea value={f.response} onChange={(e) => setF({ ...f, response: e.target.value })} rows={2} maxLength={2000} className={`${input} mt-1 block w-full font-normal`} /></label>
          <label className="text-xs font-bold">Response date<input type="date" value={f.responseOn} onChange={(e) => setF({ ...f, responseOn: e.target.value })} className={`${input} mt-1 block w-full font-normal`} /></label>
          <div className="self-end"><button className={btn}>Add to the log</button></div>
        </form>
      )}
      {err && <p role="alert" className="text-sm text-rose">{err}</p>}
      <ul className="space-y-2">{list.map((u) => (
        <li key={u.id} className={card}><p className="text-sm font-semibold">{fmt(u.sentOn)} · {u.kind === "bos" ? "Board of Studies" : u.kind === "email" ? "Email" : "Letter"}{u.referenceNo ? ` · ${u.referenceNo}` : ""}</p><p className="text-sm">{u.summary}</p>
          {u.attachment && <p className="text-xs text-muted">Copy: {u.attachment}</p>}<p className="mt-1 text-sm">{u.response ? <><b>Response{u.responseOn ? ` (${fmt(u.responseOn)})` : ""}:</b> {u.response}</> : <span className="text-muted">No response recorded.</span>}</p>
          {canEdit && <button type="button" className={`${quiet} mt-2`} onClick={async () => { try { await deleteUniv(u.id); load(); } catch (x) { setErr(errText(x)); } }}>Remove</button>}</li>))}</ul>
    </div>
  );
}

export function GapsSection({ dept, year, canEdit }: { dept: string; year: string | null; canEdit: boolean }) {
  const [programmes, setProgrammes] = useState<Programme[]>([]);
  const [pid, setPid] = useState("");
  const [tab, setTab] = useState<Tab>("attainment");
  const [tick, setTick] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => { adminStructure(dept).then((r) => { setProgrammes(r.programmes); setPid(r.programmes[0]?.id ?? ""); }).catch((e) => setError(errText(e))); }, [dept]);
  if (programmes.length === 0 && !error) return <Empty>Add a programme with its POs and PSOs under “Institute and structure” first.</Empty>;
  const prog = programmes.find((p) => p.id === pid);
  const needsYear = tab !== "university";
  return (
    <section className="space-y-4" data-testid="gaps-section">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-bold">Programme<select value={pid} onChange={(e) => setPid(e.target.value)} className={`${input} ml-2 font-normal`}>{programmes.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.code})</option>)}</select></label>
        <span className="text-sm text-muted">{year ? `Academic year ${year} (change it at the top of the page)` : "Pick an academic year at the top of the page."}</span>
      </div>
      <div role="tablist" aria-label="Gap analysis" className="flex flex-wrap gap-2">
        {TABS.map((t) => <button key={t.id} role="tab" type="button" aria-selected={tab === t.id} onClick={() => setTab(t.id)} className={`rounded-full border px-4 py-1.5 text-sm font-semibold ${tab === t.id ? "border-slate bg-slate text-white" : "border-line bg-white dark:bg-dark-card"}`}>{t.label}</button>)}
      </div>
      {error && <p role="alert" className="rounded-lg bg-peach-tint p-3 text-sm text-rose">{error}</p>}
      {prog && needsYear && !year && <Empty>Pick an academic year at the top of the page.</Empty>}
      {prog && tab === "attainment" && year && <AttainmentTab key={`a${pid}${year}${tick}`} programme={pid} year={year} canEdit={canEdit} dept={dept} />}
      {prog && tab === "candidates" && year && <CandidatesTab key={`c${pid}${year}`} programme={pid} year={year} canEdit={canEdit} onChanged={() => setTick((n) => n + 1)} />}
      {prog && tab === "register" && year && <RegisterTab key={`r${pid}${year}${tick}`} programme={pid} year={year} canEdit={canEdit} outcomes={prog.outcomes} />}
      {prog && tab === "three" && year && <ThreeYearTab key={`t${pid}${year}${tick}`} programme={pid} year={year} />}
      {prog && tab === "sar" && year && <SarTab key={`s${pid}${year}${tick}`} programme={pid} year={year} dept={dept} canEdit={canEdit} outcomes={prog.outcomes} />}
      {prog && tab === "university" && <UniversityTab key={`u${pid}`} programme={pid} canEdit={canEdit} />}
    </section>
  );
}

const HEADING_LABEL: Record<string, string> = { process: "Process", gaps: "Curricular gaps", content: "Content beyond the syllabus", mapping: "Mapping to POs and PSOs", university: "University suggestions", attainment: "Attainment against targets" };

function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function TemplateEditor({ dept, t, onSaved }: { dept: string; t: SarTemplate; onSaved: () => void }) {
  const [h, setH] = useState<Record<string, string>>({ ...t.headings });
  const [text, setText] = useState(t.processText);
  const [cols, setCols] = useState<SarColumn[]>(t.columns);
  const [msg, setMsg] = useState("");
  const move = (i: number, d: number) => { const c = [...cols]; const j = i + d; if (j < 0 || j >= c.length) return; [c[i], c[j]] = [c[j]!, c[i]!]; setCols(c); };
  return (
    <details className={`${card} text-sm`}>
      <summary className="cursor-pointer font-semibold">Edit the SAR template (headings, process text, columns)</summary>
      <div className="mt-3 space-y-3">
        <p className="text-xs text-muted">NBA revises its SAR formats. Compare these headings and columns with the format you are asked to use. Every save raises the template version, which is printed on each export.</p>
        <div className="grid gap-2 sm:grid-cols-2">{Object.keys(HEADING_LABEL).map((k) => <label key={k} className="text-xs font-bold">{HEADING_LABEL[k]}<input value={h[k] ?? ""} onChange={(e) => setH({ ...h, [k]: e.target.value })} maxLength={200} className={`${input} mt-1 block w-full font-normal`} /></label>)}</div>
        <label className="block text-xs font-bold">Process text. Placeholders: {"{programme} {year} {university} {surveys} {feedback} {weak} {candidates} {gaps} {targetRule} {matrixDate}"}<textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} maxLength={4000} className={`${input} mt-1 block w-full font-normal`} /></label>
        <div><p className="text-xs font-bold">Columns of the content-beyond-syllabus table</p>
          <ul className="mt-1 space-y-1">{cols.map((c, i) => (
            <li key={c.key} className="flex items-center gap-2"><input type="checkbox" checked={c.show} onChange={(e) => setCols(cols.map((x, j) => (j === i ? { ...x, show: e.target.checked } : x)))} aria-label={`Show ${c.label}`} />
              <input value={c.label} onChange={(e) => setCols(cols.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} maxLength={80} aria-label={`Heading of ${c.key}`} className={`${input} w-72`} />
              <button type="button" className={quiet} onClick={() => move(i, -1)} aria-label="Move up">Up</button><button type="button" className={quiet} onClick={() => move(i, 1)} aria-label="Move down">Down</button></li>))}</ul></div>
        <div className="flex items-center gap-3"><button type="button" className={btn} onClick={async () => { try { const v = await saveSarTemplate(dept, { headings: h, processText: text, columns: cols }); setMsg(`Saved as template version ${v}.`); onSaved(); } catch (e) { setMsg(errText(e)); } }}>Save as a new version</button>{msg && <span role="status">{msg}</span>}</div>
      </div>
    </details>
  );
}

function SarTab({ programme, year, dept, canEdit, outcomes }: { programme: string; year: string; dept: string; canEdit: boolean; outcomes: { code: string; kind: string; statement: string }[] }) {
  const [t, setT] = useState<SarTemplate | null>(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const loadT = useCallback(() => { sarTemplate(dept).then(setT).catch((e) => setMsg(errText(e))); }, [dept]);
  useEffect(() => { loadT(); }, [loadT]);
  async function exportAs(kind: "docx" | "xlsx") {
    if (!t) return;
    setBusy(true); setMsg("");
    try {
      const years = [year, prevYear(year), prevYear(prevYear(year))];
      const [facts, gaps, att, univ] = await Promise.all([sarFacts(programme, year), gapsOf(programme, null), Promise.all(years.map((y) => attainmentOf(programme, y).catch(() => null))), universityLog(programme)]);
      const doc = buildSar({ facts, template: t, years, gaps, attainment: att, university: univ, outcomes, generatedOn: new Date() });
      const name = `SAR gap analysis ${facts.programme.code} ${year}`;
      download(kind === "docx" ? await sarDocx(doc) : await sarXlsx(doc), `${name}.${kind}`);
      await logSarExport(programme, year, kind, t.version);
      setMsg(`Exported with template version ${t.version === 0 ? "1 (default)" : t.version}.`);
    } catch (e) { setMsg(errText(e)); } finally { setBusy(false); }
  }
  return (
    <div className="space-y-4" data-testid="sar-tab">
      <div className={`${card} space-y-3`}>
        <h3 className="text-base font-bold">Export for the SAR, {year}</h3>
        <p className="text-sm text-muted">One document with the process used, the curricular gaps, the content-beyond-syllabus tables for {year} and the two years before it, their mapping to the POs and PSOs, the suggestions to the University, and the PO and PSO attainment against targets with observations. The template version is printed on every export. Check the layout against the SAR format you are asked to use.</p>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={btn} disabled={!t || busy} onClick={() => void exportAs("docx")}>Word (.docx)</button>
          <button type="button" className={btn} disabled={!t || busy} onClick={() => void exportAs("xlsx")}>Excel (.xlsx)</button>
          {t && <span className="text-sm text-muted">Template version {t.version === 0 ? "1 (default)" : t.version}</span>}
        </div>
        {msg && <p role="status" className="text-sm text-muted">{msg}</p>}
      </div>
      {t && canEdit && <TemplateEditor key={t.version} dept={dept} t={t} onSaved={loadT} />}
    </div>
  );
}
