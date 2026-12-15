"use client";

/** People and import (IA-3): faculty and students from Excel or CSV, and the NBA/NAAC coordinator. */
import { useCallback, useEffect, useState } from "react";
import { REFUSED_REASON, appointCoordinator, coordinators, importFaculty, importStudents, revokeAdmin, rosterSummary, type Coordinator, type ImportResult } from "@/lib/admin";
import { FACULTY_FIELDS, STUDENT_FIELDS, mapColumns, readTable } from "@/lib/spreadsheet";
import { Empty, btn, card, input, quiet } from "./ui";

type Kind = "faculty" | "students";

function Importer({ kind, dept, onDone }: { kind: Kind; dept: string; onDone: () => void }) {
  const fields = kind === "faculty" ? FACULTY_FIELDS : STUDENT_FIELDS;
  const [parsed, setParsed] = useState<{ rows: Record<string, string>[]; missing: string[]; found: string[]; name: string } | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function pick(f: File | undefined) {
    setResult(null); setError(""); setParsed(null);
    if (!f) return;
    try {
      const table = await readTable(f);
      const m = mapColumns(table, fields);
      setParsed({ ...m, name: f.name });
      if (m.rows.length === 0) setError("The file has a header row but no people below it.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  async function run() {
    if (!parsed) return;
    setBusy(true); setError("");
    try {
      setResult(kind === "faculty" ? await importFaculty(parsed.rows) : await importStudents(dept, parsed.rows));
      setParsed(null);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={`${card} max-w-4xl space-y-3`} data-testid={`import-${kind}`}>
      <h3 className="text-base font-bold">{kind === "faculty" ? "Import faculty" : `Import students of ${dept}`}</h3>
      <p className="text-sm text-muted">
        An Excel (.xlsx) or CSV file whose first row names the columns: {fields.map((f) => f.label + (f.required ? " (needed)" : "")).join(", ")}.
        {kind === "faculty" ? " Each person can then sign up with this email, and gets their department and name automatically." : " A roll number already imported is updated, never duplicated."}
      </p>
      <input type="file" accept=".xlsx,.csv,.tsv,.txt" onChange={(e) => void pick(e.target.files?.[0])} aria-label={`Choose the ${kind} file`} className="block text-sm" />
      {error && <p role="alert" className="text-sm font-medium text-rose">{error}</p>}
      {parsed && (
        <div className="space-y-2">
          {parsed.missing.length > 0 ? (
            <p role="alert" className="text-sm font-medium text-rose">The file has no column for: {parsed.missing.join(", ")}. Add it to the first row and choose the file again.</p>
          ) : (
            <>
              <p className="text-sm"><b>{parsed.rows.length}</b> rows in {parsed.name}. Columns read: {parsed.found.join(", ")}.</p>
              <div className="overflow-x-auto"><table className="w-full text-xs"><tbody>
                {parsed.rows.slice(0, 5).map((r, i) => <tr key={i} className="border-b border-line">{fields.filter((f) => parsed.found.includes(f.label)).map((f) => <td key={f.key} className="px-2 py-1">{r[f.key]}</td>)}</tr>)}
              </tbody></table></div>
              <button type="button" className={btn} disabled={busy} onClick={run}>{busy ? "Importing…" : `Import ${parsed.rows.length} rows`}</button>
            </>
          )}
        </div>
      )}
      {result && (
        <div role="status" className="space-y-1 text-sm" data-testid="import-result">
          <p className="font-semibold text-deep-sage">{result.added} added, {result.updated} updated{result.refused.length ? `, ${result.refused.length} refused` : ""}.</p>
          {result.refused.length > 0 && <ul className="list-disc pl-5 text-rose">{result.refused.slice(0, 20).map((x, i) => <li key={i}>Row {x.row + 1}: {REFUSED_REASON[x.reason] ?? x.reason}</li>)}{result.refused.length > 20 && <li>and {result.refused.length - 20} more</li>}</ul>}
        </div>
      )}
    </div>
  );
}

function Coordinators() {
  const [list, setList] = useState<Coordinator[] | null>(null);
  const [email, setEmail] = useState("");
  const [until, setUntil] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(async () => { try { setList(await coordinators()); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } }, []);
  useEffect(() => { void load(); }, [load]);
  async function add(e: React.FormEvent) {
    e.preventDefault(); setError("");
    try { await appointCoordinator(email, until || null); setEmail(""); setUntil(""); await load(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  }
  return (
    <div className={`${card} max-w-4xl space-y-3`} data-testid="coordinators">
      <h3 className="text-base font-bold">NBA/NAAC coordinators</h3>
      <p className="text-sm text-muted">A coordinator sees institute-wide accreditation evidence only (dashboards and exports come later). They get no access to any student or teacher record.</p>
      <form onSubmit={add} className="flex flex-wrap items-end gap-2">
        <label className="text-sm font-semibold">Email<input value={email} onChange={(e) => setEmail(e.target.value)} className={`${input} mt-1 block w-64`} /></label>
        <label className="text-sm font-semibold">Until (optional)<input type="date" value={until} onChange={(e) => setUntil(e.target.value)} className={`${input} mt-1 block`} /></label>
        <button type="submit" className={btn}>Appoint</button>
      </form>
      {error && <p role="alert" className="text-sm font-medium text-rose">{error}</p>}
      {list && list.length === 0 && <Empty>No coordinator appointed.</Empty>}
      {list && list.length > 0 && (
        <ul className="space-y-1 text-sm">
          {list.map((c) => (
            <li key={c.id} className="flex items-center gap-3"><span className="flex-1"><b>{c.name}</b> <span className="text-muted">{c.email}{c.validTo ? `, until ${c.validTo}` : ""}</span></span>
              {c.revokedAt ? <span className="text-muted">Removed</span> : c.active ? <button type="button" className={quiet} onClick={async () => { if (!window.confirm(`Remove ${c.name} as coordinator?`)) return; try { await revokeAdmin(c.id); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } }}>Remove</button> : <span className="text-clay">Ended</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ImportSection({ dept, institute, canEdit }: { dept: string; institute: boolean; canEdit: boolean }) {
  const [sum, setSum] = useState<Awaited<ReturnType<typeof rosterSummary>> | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => { try { setSum(await rosterSummary(dept)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } }, [dept]);
  useEffect(() => { void load(); }, [load]);
  return (
    <section className="space-y-6" data-testid="import-section">
      <div>
        <h2 className="text-xl font-bold">People and import</h2>
        <p className="mt-1 max-w-3xl text-sm text-muted">Bring in faculty and students from a spreadsheet instead of typing them one by one.</p>
      </div>
      {error && <p role="alert" className="rounded-lg bg-peach-tint p-3 text-sm text-rose">{error}</p>}
      {sum && <p className="text-sm">{dept}: <b>{sum.total}</b> students and <b>{sum.faculty}</b> faculty imported so far.{sum.groups.length > 0 && <span className="text-muted"> {sum.groups.map((g) => `${g.programme || "no programme"} sem ${g.semester ?? "?"}${g.section ? ` ${g.section}` : ""}: ${g.students}`).join("; ")}.</span>}</p>}
      {institute && <Importer kind="faculty" dept={dept} onDone={load} />}
      {canEdit ? <Importer kind="students" dept={dept} onDone={load} /> : <Empty>Only the head of the department or the institute admin can import students.</Empty>}
      {institute && <Coordinators />}
    </section>
  );
}
