/** Institution-wide evidence pack for NBA and NAAC (IA-10) and the full institute data export (IA-12). Built in the browser from what the
 *  administrator may already read; nothing is sent anywhere. Students' personal data is not included in either file. */
import JSZip from "jszip";
import { adminAudit, adminDashboard, adminList, adminOfferings, adminStructure, type DashboardCourse } from "./admin";
import { attainmentOf, gapsOf, sarFacts, sarTemplate, universityLog } from "./gaps";
import { buildSar, sarSheets } from "./sar-export";
import { matrixSheets, writeXlsx } from "./matrix-export";
import { adminMatrix } from "./admin";

type Cell = string | number | null;
const safe = (s: string) => s.replace(/[^\p{L}\p{N} ._-]+/gu, "").trim().slice(0, 60) || "item";
export const prevYear = (y: string) => { const m = /^(\d{4})-(\d{4})$/.exec(y); return m ? `${Number(m[1]) - 1}-${Number(m[2]) - 1}` : y; };

export function courseSheet(courses: DashboardCourse[]): { name: string; rows: Cell[][] }[] {
  const head: Cell[] = ["Course", "Name", "Semester", "Section", "Programme", "Teacher", "Students", "COs", "COs mapped to a PO", "PO levels published", "Topics", "Topics taught", "Tests", "Assignments", "Live sessions", "Internal rubrics", "External rubrics"];
  return [{ name: "Courses", rows: [head, ...courses.map((c) => [c.code, c.name, Number(c.semester), c.section ?? "", c.programme ?? "", c.teacher, c.students, c.cos, c.cosMapped, c.published, c.topics, c.taught, c.tests, c.assignments, c.live, c.rubricsInternal, c.rubricsExternal])] }];
}

export interface PackProgress { (message: string): void }

/** One zip: for every department, the course overview, and for every programme the matrix, attainment and the SAR gap-analysis workbook. */
export async function buildEvidencePack(departments: string[], year: string, progress: PackProgress = () => {}): Promise<Blob> {
  const zip = new JSZip();
  const index: string[] = [`Evidence pack for ${year}`, `Generated ${new Date().toISOString().slice(0, 10)}`, ""];
  for (const dept of departments) {
    const d = zip.folder(safe(dept))!;
    progress(`${dept}: courses`);
    try { d.file("Courses.xlsx", await writeXlsx(courseSheet(await adminDashboard(dept, year)))); index.push(`${dept}/Courses.xlsx`); } catch (e) { index.push(`${dept}: courses not exported (${e instanceof Error ? e.message : "error"})`); }
    let template = null;
    try { template = await sarTemplate(dept); } catch { /* the coordinator may not read it */ }
    const { programmes } = await adminStructure(dept).catch(() => ({ programmes: [] }));
    for (const p of programmes) {
      progress(`${dept}: ${p.code}`);
      const f = d.folder(safe(p.code))!;
      try { f.file(`Articulation matrix ${year}.xlsx`, await writeXlsx(matrixSheets(await adminMatrix(p.id, year)))); index.push(`${dept}/${p.code}/Articulation matrix ${year}.xlsx`); } catch { index.push(`${dept}/${p.code}: matrix not exported`); }
      try {
        const years = [year, prevYear(year), prevYear(prevYear(year))];
        const att = await Promise.all(years.map((y) => attainmentOf(p.id, y).catch(() => null)));
        if (template) {
          const [facts, gaps, univ] = await Promise.all([sarFacts(p.id, year), gapsOf(p.id, null), universityLog(p.id)]);
          const doc = buildSar({ facts, template, years, gaps, attainment: att, university: univ, outcomes: p.outcomes.map((o) => ({ code: o.code, kind: o.kind, statement: o.statement })), generatedOn: new Date() });
          f.file(`SAR gap analysis ${year}.xlsx`, await writeXlsx(sarSheets(doc)));
          index.push(`${dept}/${p.code}/SAR gap analysis ${year}.xlsx`);
        }
      } catch { index.push(`${dept}/${p.code}: SAR workbook not exported`); }
    }
  }
  zip.file("Contents.txt", index.join("\n"));
  return zip.generateAsync({ type: "blob" });
}

/** The institute's own records as JSON files (structure, offerings, administrators, audit log). Student and teacher personal data stay out. */
export async function buildInstituteExport(departments: string[], progress: PackProgress = () => {}): Promise<Blob> {
  const zip = new JSZip();
  const readme = ["Wingfold Edu institute data export", `Generated ${new Date().toISOString()}`, "Contains: institute profile, programmes with their POs and PSOs, course offerings, administrator appointments, audit log.", "Does not contain student or teacher personal data, marks, or survey answers."];
  for (const dept of departments) {
    progress(dept);
    const d = zip.folder(safe(dept))!;
    const parts: [string, () => Promise<unknown>][] = [["programmes.json", () => adminStructure(dept)], ["offerings.json", () => adminOfferings(dept)], ["administrators.json", () => adminList(dept)], ["audit-log.json", () => adminAudit(dept)]];
    for (const [file, get] of parts) {
      try { d.file(file, JSON.stringify(await get(), null, 2)); } catch (e) { readme.push(`${dept}/${file} not exported: ${e instanceof Error ? e.message : "error"}`); }
    }
  }
  zip.file("README.txt", readme.join("\n"));
  return zip.generateAsync({ type: "blob" });
}
