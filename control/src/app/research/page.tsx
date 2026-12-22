"use client";
import { useCallback, useEffect, useState } from "react";
import { Download, FlaskConical, Power } from "lucide-react";
import { api, type ResearchSummary } from "@/lib/api";
import { supabase } from "@/lib/supabase";
import { Alert, Badge, btn, btn2, Card, Table } from "@/components/ui";
import { can, useMe } from "@/components/Session";

const EDU = (process.env.NEXT_PUBLIC_EDU_FUNCTIONS_URL ?? "").replace(/\/+$/, "");
const CATS = [
  { id: "assignment", label: "Assignment marks", note: "Marks the teacher has accepted, per question." },
  { id: "ca", label: "Continuous assessment marks", note: "Live-question answers: marks, correct or not, response time, difficulty band." },
  { id: "test", label: "Test marks", note: "Per test question, with its CO and Bloom level." },
  { id: "rubric", label: "Rubric marks", note: "Theory rubrics, internal and external." },
  { id: "lab", label: "Lab marks", note: "Lab rubrics." },
  { id: "attainment", label: "CO and Bloom achievement", note: "Each student's percentage per CO and Bloom level, from all the marks above." },
] as const;
const COLS = ["student", "institute", "academic_year", "semester", "year_of_study", "subject_type", "subject_code", "subject", "co", "bloom", "marks", "max_marks", "extra"] as const;
interface Status { ok: boolean; enabled?: boolean; min_group?: number; institute?: string; counts?: Record<string, number>; message?: string; error?: string }
type Page = { ok: boolean; rows?: Record<string, unknown>[]; next?: string | null; done?: boolean; message?: string; error?: string };

/** Calls the Wingfold Edu function "research-sync" with this person's Control sign-in; Edu checks they are the owner. */
async function call<T>(body: Record<string, unknown>): Promise<T> {
  if (!EDU) return { ok: false, message: "Wingfold Edu is not connected here (NEXT_PUBLIC_EDU_FUNCTIONS_URL is not set)." } as T;
  const { data } = await supabase().auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, message: "Please sign in again." } as T;
  try {
    const r = await fetch(`${EDU}/research-sync`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return (await r.json()) as T;
  } catch {
    return { ok: false, message: "Wingfold Edu could not be reached. Check that the research-sync function is deployed." } as T;
  }
}
const cell = (v: unknown) => { const t = v !== null && typeof v === "object" ? JSON.stringify(v) : String(v ?? ""); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };

export default function Research() {
  const me = useMe();
  const owner = can.staff(me.role);
  const [st, setSt] = useState<Status | null>(null);
  const [sum, setSum] = useState<ResearchSummary | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    const s = await call<Status>({ action: "status" });
    if (s.ok) { setSt(s); setError(""); } else setError(s.message ?? "Could not reach Wingfold Edu.");
    try { setSum(await api.researchSummary()); } catch { /* shown when empty */ }
  }, []);
  useEffect(() => { if (owner) void load(); }, [owner, load]);

  async function toggle() {
    if (!st) return;
    const turnOn = !st.enabled;
    if (turnOn && !confirm("Switch the research import on?\n\nMake sure students have been told and, where your ethics approval or consent rules require it, that consent is in place. Only pseudonymous marks are exported: no names, roll numbers, e-mails or student ids.")) return;
    setBusy("switch");
    const r = await call<Status>({ action: "set", enabled: turnOn });
    setBusy("");
    if (!r.ok) setError(r.message ?? "That did not work."); else { setNote(turnOn ? "Research import is on." : "Research import is off."); await load(); }
  }
  async function importCat(id: string, label: string) {
    setBusy(id); setNote(""); setError("");
    let after = ""; let received = 0; let added = 0;
    for (let i = 0; i < 400; i++) {
      const p = await call<Page>({ action: "export", category: id, after, limit: 500 });
      if (!p.ok) { setError(p.error === "off" ? "The research import is switched off in Wingfold Edu." : (p.message ?? "The import stopped.")); break; }
      if (p.rows?.length) {
        const s = await api.researchSave(id, p.rows).catch(() => ({ ok: false, error: "save" } as { ok: boolean; error?: string; received?: number; added?: number }));
        if (!s.ok) { setError(`Control refused the rows (${s.error ?? "error"}). Nothing more was imported.`); break; }
        received += s.received ?? 0; added += s.added ?? 0;
      }
      if (p.done || !p.next) { setNote(`${label}: ${received.toLocaleString("en-IN")} rows read, ${added.toLocaleString("en-IN")} new.`); break; }
      after = p.next;
    }
    setBusy(""); await load();
  }
  async function download(id: string) {
    setBusy(`dl-${id}`);
    const lines = [["row_key", ...COLS].join(",")];
    let after = "";
    for (let i = 0; i < 1000; i++) {
      const rows = await api.researchPage(id, after, 1000);
      for (const r of rows) lines.push([r.key, ...COLS.map((c) => r[c])].map(cell).join(","));
      if (rows.length < 1000) break;
      after = String(rows[rows.length - 1]!.key);
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    a.download = `research-${id}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click(); URL.revokeObjectURL(a.href);
    setBusy("");
  }

  return (
    <>
      <h1 className="flex items-center gap-2 text-2xl font-black"><FlaskConical className="h-6 w-6" aria-hidden /> Research data</h1>
      <p className="text-sm text-muted">Import student marks from Wingfold Edu for research and development, one category at a time. Students are never named: each gets an automatic pseudonym (S-…), the same in every category and every import. Only the institute, year, semester, subject, CO, Bloom level and marks come across.</p>
      {!owner && <Alert>Only the owner can use the research import.</Alert>}
      {owner && (
        <>
          {error && <Alert>{error}</Alert>}
          {note && <Alert kind="ok">{note}</Alert>}
          <Card title="Switch" action={<button className={st?.enabled ? btn2 : btn} disabled={!st || busy !== ""} onClick={() => void toggle()}><Power className="h-4 w-4" /> {st?.enabled ? "Switch off" : "Switch on"}</button>}>
            <p className="text-sm">{st ? <>The import is <Badge tone={st.enabled ? "good" : "warn"}>{st.enabled ? "on" : "off"}</Badge> for <b>{st.institute}</b>. Courses with fewer than {st.min_group} students are left out, so nobody can be picked out of a small group.</> : "Loading…"}</p>
            <p className="mt-2 text-xs text-muted">Switching on and each import start are written to the Edu admin audit log. Pseudonyms are not anonymous in law: keep downloads private, and check consent and ethics approval before you share results.</p>
          </Card>
          <Card title="Categories">
            <Table head={["Category", "Waiting in Edu", "Imported here", ""]} empty="">
              {CATS.map((c) => (
                <tr key={c.id}>
                  <td><b>{c.label}</b><div className="text-xs text-muted">{c.note}</div></td>
                  <td>{st?.counts ? (st.counts[c.id] ?? 0).toLocaleString("en-IN") : "…"}</td>
                  <td>{(sum?.categories[c.id] ?? 0).toLocaleString("en-IN")}</td>
                  <td className="flex flex-wrap gap-2">
                    <button className={btn} disabled={!st?.enabled || busy !== ""} onClick={() => void importCat(c.id, c.label)}>{busy === c.id ? "Importing…" : "Import"}</button>
                    <button className={btn2} disabled={busy !== "" || !(sum?.categories[c.id])} onClick={() => void download(c.id)}><Download className="h-4 w-4" /> CSV</button>
                  </td>
                </tr>
              ))}
            </Table>
            <p className="mt-2 text-xs text-muted">&ldquo;Waiting in Edu&rdquo; counts rows that can be imported now. Importing again is safe: rows already here are updated, not doubled.</p>
          </Card>
          <Card title="By institute">
            <Table head={["Institute", "Category", "Rows", "Students"]} empty="Nothing imported yet.">
              {sum?.institutes.map((i) => (<tr key={`${i.institute}-${i.category}`}><td>{i.institute || "—"}</td><td>{CATS.find((c) => c.id === i.category)?.label ?? i.category}</td><td>{i.rows.toLocaleString("en-IN")}</td><td>{i.students.toLocaleString("en-IN")}</td></tr>))}
            </Table>
          </Card>
        </>
      )}
    </>
  );
}
