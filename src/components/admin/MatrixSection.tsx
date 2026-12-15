"use client";

/** Programme Articulation Matrix (GA-1 to GA-5): one row per course, one column per PO/PSO, with coverage, weak flags, versions and export. */
import { useCallback, useEffect, useState } from "react";
import { adminMatrix, adminStructure, matrixSettings, matrixVersion, matrixVersions, saveMatrixSettings, saveMatrixVersion, type Matrix, type MatrixSettings, type MatrixVersion, type Programme } from "@/lib/admin";
import { DOUBT_LABEL, REASON_LABEL, matrixPdf, matrixXlsx } from "@/lib/matrix-export";
import { Empty, btn, card, input, quiet } from "./ui";

const SHADE = ["", "bg-sage-tint", "bg-sage-tint/80 font-semibold", "bg-deep-sage/20 font-bold"];
function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function Rules({ dept, s, onSaved }: { dept: string; s: MatrixSettings; onSaved: () => void }) {
  const [f, setF] = useState(s);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const num = (k: keyof MatrixSettings, label: string, step = 1) => (
    <label className="text-xs font-bold">{label}<input type="number" step={step} value={f[k]} onChange={(e) => setF({ ...f, [k]: Number(e.target.value) })} className={`${input} mt-1 block w-24 font-normal`} /></label>
  );
  return (
    <details className={`${card} text-sm`}>
      <summary className="cursor-pointer font-semibold">Rules for weak coverage and rounding</summary>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        {num("minCourses", "Fewest courses")}{num("minMean", "Lowest mean", 0.1)}{num("lowBloomMax", "Low Bloom level up to")}{num("decimals", "Decimals in cells")}{num("lowResponse", "Low response below")}
        <button type="button" className={btn} onClick={async () => { try { await saveMatrixSettings(dept, f); setMsg({ ok: true, text: "Saved." }); onSaved(); } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } }}>Save rules</button>
        {msg && <span role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-deep-sage" : "text-rose"}>{msg.text}</span>}
      </div>
    </details>
  );
}

export function MatrixSection({ dept, year, canEdit }: { dept: string; year: string | null; canEdit: boolean }) {
  const [programmes, setProgrammes] = useState<Programme[]>([]);
  const [pid, setPid] = useState("");
  const [scope, setScope] = useState<"all" | "year">("all");
  const [m, setM] = useState<Matrix | null>(null);
  const [versions, setVersions] = useState<MatrixVersion[]>([]);
  const [note, setNote] = useState("");
  const [settings, setSettings] = useState<MatrixSettings | null>(null);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  useEffect(() => {
    adminStructure(dept).then((r) => { setProgrammes(r.programmes); setPid(r.programmes[0]?.id ?? ""); }).catch(fail);
    matrixSettings(dept).then(setSettings).catch(fail);
  }, [dept]);
  const load = useCallback(async () => {
    if (!pid) return;
    setError("");
    try { setM(await adminMatrix(pid, scope === "year" ? year : null)); setVersions(await matrixVersions(pid)); } catch (e) { fail(e); }
  }, [pid, scope, year]);
  useEffect(() => { void load(); }, [load]);

  if (programmes.length === 0 && !error) return <Empty>Add a programme with its POs and PSOs under “Institute and structure”, and link courses to it under “Academic setup”. The matrix is built from those.</Empty>;
  const prog = programmes.find((p) => p.id === pid);
  const base = `Articulation matrix ${prog?.code ?? ""}${m?.version ? ` ${m.version.year}` : scope === "year" && year ? ` ${year}` : ""}`.trim();
  return (
    <section className="space-y-4" data-testid="matrix-section">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-bold">Programme<select value={pid} onChange={(e) => setPid(e.target.value)} className={`${input} ml-2 font-normal`}>{programmes.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.code})</option>)}</select></label>
        <label className="text-xs font-bold">Courses from<select value={scope} onChange={(e) => setScope(e.target.value as "all" | "year")} className={`${input} ml-2 font-normal`}><option value="all">every year (latest section of each course)</option><option value="year" disabled={!year}>{year ? `academic year ${year}` : "pick an academic year above"}</option></select></label>
        {m && <button type="button" className={quiet} onClick={async () => download(await matrixXlsx(m), `${base}.xlsx`)}>Excel</button>}
        {m && <button type="button" className={quiet} onClick={async () => download(await matrixPdf(m), `${base}.pdf`)}>PDF</button>}
      </div>
      {error && <p role="alert" className="rounded-lg bg-peach-tint p-3 text-sm text-rose">{error}</p>}
      {m?.version && <p className="rounded-lg bg-sand/50 p-3 text-sm">Showing a saved version: regulation {m.version.regulation || "-"}, {m.version.year}{m.version.note ? `, ${m.version.note}` : ""}. <button type="button" className="font-semibold underline" onClick={() => void load()}>Back to the live matrix</button></p>}
      {m && m.outcomes.length === 0 && <Empty>This programme has no POs or PSOs yet. Add them under “Institute and structure”.</Empty>}
      {m && m.outcomes.length > 0 && (
        <>
          <div className={`${card} overflow-x-auto p-0`}>
            <table className="w-full min-w-max text-sm" data-testid="matrix-table">
              <caption className="sr-only">Course against programme outcome, cell is the mean mapping strength</caption>
              <thead><tr className="border-b border-line text-left"><th scope="col" className="px-3 py-2">Course</th><th scope="col" className="px-2 py-2">Sem</th>{m.outcomes.map((o) => <th key={o.code} scope="col" title={o.statement} className="px-2 py-2 text-center">{o.code}</th>)}</tr></thead>
              <tbody>
                {m.rows.length === 0 && <tr><td colSpan={m.outcomes.length + 2} className="px-3 py-4 text-muted">No courses are linked to this programme yet. Teachers pick the offering when they create a course.</td></tr>}
                {m.rows.map((r) => (
                  <tr key={r.id} className="border-b border-line/60">
                    <th scope="row" className="px-3 py-1.5 text-left font-semibold">{r.code} <span className="font-normal text-muted">{r.name}</span></th>
                    <td className="px-2 text-center">{r.semester ?? ""}</td>
                    {m.outcomes.map((o) => { const v = r.cells[o.code]; return <td key={o.code} className={`px-2 py-1.5 text-center tabular-nums ${v ? SHADE[Math.min(3, Math.round(v))] : ""}`}>{v ?? ""}</td>; })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className={`${card} overflow-x-auto`}>
            <h3 className="mb-2 text-base font-bold">Coverage of each PO and PSO</h3>
            <table className="w-full min-w-max text-sm" data-testid="coverage-table">
              <thead><tr className="text-left"><th scope="col" className="pr-3">Outcome</th><th scope="col" className="pr-3">Courses</th><th scope="col" className="pr-3">Mean</th><th scope="col" className="pr-3">Strong (3)</th><th scope="col" className="pr-3">Bloom levels</th><th scope="col">Status</th></tr></thead>
              <tbody>
                {m.coverage.map((c) => (
                  <tr key={c.code} className="border-t border-line/60">
                    <th scope="row" className="py-1.5 pr-3 text-left">{c.code}</th><td className="pr-3">{c.courses}</td><td className="pr-3">{c.mean ?? "-"}</td><td className="pr-3">{c.strong}</td><td className="pr-3">{c.blooms.map((b) => `BL${b}`).join(", ") || "-"}</td>
                    <td>{c.weak ? <span className="rounded-full bg-peach-tint px-2.5 py-0.5 text-xs font-semibold text-rose">Weak: {c.reasons.map((r) => REASON_LABEL[r]).join("; ")}</span> : <span className="text-deep-sage">Covered</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {m.doubtful.length > 0 && (
            <div className={card} data-testid="doubtful">
              <h3 className="mb-2 text-base font-bold">Courses to check ({m.doubtful.length})</h3>
              <ul className="list-disc space-y-1 pl-5 text-sm">{m.doubtful.map((d, i) => <li key={i}><b>{d.code}</b> {d.name} {DOUBT_LABEL[d.reason]}{d.count ? ` (${d.count})` : ""}</li>)}</ul>
            </div>
          )}
        </>
      )}
      <div className={`${card} space-y-3`}>
        <h3 className="text-base font-bold">Saved versions</h3>
        <p className="text-sm text-muted">A saved version keeps the matrix as it is now, for a regulation and academic year. Earlier versions stay available.</p>
        {canEdit && prog && (
          <div className="flex flex-wrap items-end gap-2">
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Note (optional)" aria-label="Note for the version" className={`${input} w-64`} />
            <button type="button" className={btn} disabled={!year} onClick={async () => { try { await saveMatrixVersion(pid, prog.regulation, year!, note); setNote(""); setInfo(`Saved for regulation ${prog.regulation || "-"}, ${year}.`); await load(); } catch (e) { fail(e); } }}>Save version for {year ?? "an academic year"}</button>
            {info && <span role="status" className="text-sm text-deep-sage">{info}</span>}
          </div>
        )}
        {versions.length > 0 && (
          <ul className="divide-y divide-line/60 text-sm">
            {versions.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="font-semibold">Regulation {v.regulation || "-"}, {v.year}</span>
                <span className="text-muted">{new Date(v.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}{v.by ? ` by ${v.by}` : ""}{v.note ? `, ${v.note}` : ""}</span>
                <button type="button" className={quiet} onClick={async () => { try { setM(await matrixVersion(v.id)); } catch (e) { fail(e); } }}>Open</button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {settings && canEdit && <Rules key={JSON.stringify(settings)} dept={dept} s={settings} onSaved={() => { void matrixSettings(dept).then(setSettings); void load(); }} />}
    </section>
  );
}
