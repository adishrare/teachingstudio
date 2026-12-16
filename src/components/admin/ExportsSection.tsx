"use client";

/** Exports (IA-10, IA-12): the institution-wide evidence pack for NBA and NAAC and the full institute data export. */
import { useEffect, useState } from "react";
import { myAdminAccess } from "@/lib/admin";
import { buildEvidencePack, buildInstituteExport } from "@/lib/evidence-export";
import { saveBlob } from "@/lib/material-storage";
import { btn, card } from "./ui";

export function ExportsSection({ year, dept }: { year: string | null; dept: string }) {
  const [depts, setDepts] = useState<string[]>([dept]);
  const [institute, setInstitute] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => { myAdminAccess().then((a) => { setInstitute(a.instituteAdmin); setDepts(a.departments.length ? a.departments : [dept]); }).catch(() => undefined); }, [dept]);
  async function run(kind: "evidence" | "institute") {
    setBusy(true); setMsg("Preparing…");
    try {
      const blob = kind === "evidence" ? await buildEvidencePack(depts, year ?? "", setMsg) : await buildInstituteExport(depts, setMsg);
      saveBlob(blob, kind === "evidence" ? `Evidence pack ${year}.zip` : `Institute data export ${new Date().toISOString().slice(0, 10)}.zip`);
      setMsg("Done. The file was downloaded.");
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  return (
    <section className="space-y-4">
      <div><h2 className="text-xl font-bold">Exports</h2><p className="mt-1 text-sm text-muted">Files are made in your browser from what your account may read, for {depts.join(", ")}.</p></div>
      <div className={`${card} space-y-2`}>
        <h3 className="font-bold">Evidence pack for NBA and NAAC, {year ?? "choose a year"}</h3>
        <p className="text-sm text-muted">One zip with, for each department, the course overview, and for each programme the articulation matrix and the gap-analysis workbook (gaps, actions, attainment, University log).</p>
        <button type="button" className={btn} disabled={busy || !year} onClick={() => void run("evidence")}>Download evidence pack</button>
      </div>
      <div className={`${card} space-y-2`}>
        <h3 className="font-bold">Full institute data export</h3>
        <p className="text-sm text-muted">Programmes and outcomes, course offerings, administrator appointments and the audit log as JSON files. Student and teacher personal data, marks and survey answers are not included.</p>
        <button type="button" className={btn} disabled={busy || !institute} onClick={() => void run("institute")}>Download institute data</button>
        {!institute && <p className="text-xs text-muted">Only the institute admin can download this.</p>}
      </div>
      {msg && <p role="status" className="text-sm text-muted">{msg}</p>}
    </section>
  );
}
