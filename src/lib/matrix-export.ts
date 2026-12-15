/**
 * Programme Articulation Matrix export (GA-5): Excel and PDF with the coverage summary.
 * The Excel file is written with JSZip (already in the app), so no new package is needed.
 * The column layout follows the NBA SAR style (courses down, POs then PSOs across); the exact SAR layout is still to be confirmed.
 */
import JSZip from "jszip";
import type { Matrix } from "./admin";

export const REASON_LABEL: Record<string, string> = {
  none: "no course maps it", few_courses: "mapped by too few courses", low_mean: "mean strength is low", low_bloom: "only low Bloom levels (remember, understand)",
};
export const DOUBT_LABEL: Record<string, string> = {
  no_cos: "has no course outcomes", no_mapping: "has no CO–PO mapping", co_unmapped: "has COs mapped to no PO", all_3: "maps every PO at strength 3 (doubtful)",
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
export function colName(i: number): string { let n = i + 1, s = ""; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; }

type Cell = string | number | null;
/** A minimal .xlsx: one or more sheets of text and numbers, with the first row in bold. Text starting with = + - @ is stored as plain text, never as a formula. */
export async function writeXlsx(sheets: { name: string; rows: Cell[][] }[]): Promise<Blob> {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`);
  zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file("xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  zip.file("xl/styles.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>`);
  sheets.forEach((sh, si) => {
    const rows = sh.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
      if (v === null || v === "") return "";
      const ref = `${colName(ci)}${ri + 1}`, st = ri === 0 ? ` s="1"` : "";
      return typeof v === "number" && Number.isFinite(v) ? `<c r="${ref}"${st}><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"${st}><is><t xml:space="preserve">${esc(String(v))}</t></is></c>`;
    }).join("")}</row>`).join("");
    zip.file(`xl/worksheets/sheet${si + 1}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`);
  });
  return zip.generateAsync({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

/** The sheets of the Excel export: the matrix, the coverage summary, and the doubtful list. */
export function matrixSheets(m: Matrix): { name: string; rows: Cell[][] }[] {
  const codes = m.outcomes.map((o) => o.code);
  const title = `${m.programme.name} (${m.programme.code}), ${m.version ? `regulation ${m.version.regulation || "-"}, ${m.version.year}` : m.year ? m.year : "all years"}`;
  const matrix: Cell[][] = [["Course code", "Course", "Sem", ...codes]];
  for (const r of m.rows) matrix.push([r.code, r.name, r.semester, ...codes.map((c) => r.cells[c] ?? null)]);
  matrix.push([], [title]);
  const cov: Cell[][] = [["PO / PSO", "Courses mapping it", "Mean strength", "Strong (3) mappings", "Bloom levels of the COs", "Weak?", "Why"]];
  for (const c of m.coverage) cov.push([c.code, c.courses, c.mean, c.strong, c.blooms.map((b) => `BL${b}`).join(", "), c.weak ? "Weak" : "", c.reasons.map((r) => REASON_LABEL[r]).join("; ")]);
  const out: { name: string; rows: Cell[][] }[] = [{ name: "Matrix", rows: matrix }, { name: "Coverage", rows: cov }];
  if (m.doubtful.length) out.push({ name: "To check", rows: [["Course code", "Course", "Problem"], ...m.doubtful.map((d): Cell[] => [d.code, d.name, `${DOUBT_LABEL[d.reason]}${d.count ? ` (${d.count})` : ""}`])] });
  out.push({ name: "Outcomes", rows: [["Code", "Type", "Statement"], ...m.outcomes.map((o): Cell[] => [o.code, o.kind, o.statement])] });
  return out;
}
export const matrixXlsx = (m: Matrix) => writeXlsx(matrixSheets(m));

/** Landscape A4: the matrix, then the coverage summary and the courses to check. */
export async function matrixPdf(m: Matrix, institute: { name: string; universityName: string } | null = null): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape" });
  const W = 297, H = 210, M = 12;
  const codes = m.outcomes.map((o) => o.code);
  let y = M;
  const ensure = (h: number) => { if (y + h > H - M) { doc.addPage(); y = M; } };
  const line = (t: string, size = 10, bold = false, gap = 5) => { doc.setFont("helvetica", bold ? "bold" : "normal"); doc.setFontSize(size); for (const l of doc.splitTextToSize(t, W - 2 * M) as string[]) { ensure(gap); doc.text(l, M, y + 4); y += gap; } };
  if (institute?.name) line(institute.name, 13, true, 6);
  line("Programme Articulation Matrix", 15, true, 7);
  line(`${m.programme.name} (${m.programme.code}) | Department of ${m.programme.department} | ${m.version ? `Regulation ${m.version.regulation || "-"}, ${m.version.year}` : m.year ? `Academic year ${m.year}` : "All academic years"}${m.programme.regulation && !m.version ? ` | Regulation ${m.programme.regulation}` : ""}`, 9.5, false, 5);
  line(`Each cell is the mean strength (1 weak, 2 moderate, 3 strong) of the course outcomes mapped to that outcome. Generated ${new Date().toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}.`, 8.5, false, 4.5);
  y += 2;
  doc.outline.add(null, "Matrix", { pageNumber: doc.getNumberOfPages() });
  const first = 62, colW = Math.max(8, Math.min(14, (W - 2 * M - first) / Math.max(1, codes.length)));
  const header = () => { ensure(10); doc.setFont("helvetica", "bold"); doc.setFontSize(8); doc.text("Course", M, y + 4); codes.forEach((c, i) => doc.text(c, M + first + i * colW + colW / 2, y + 4, { align: "center" })); y += 6; doc.line(M, y - 1, M + first + codes.length * colW, y - 1); };
  header();
  doc.setFont("helvetica", "normal"); doc.setFontSize(8);
  for (const r of m.rows) {
    if (y + 5 > H - M) { doc.addPage(); y = M; header(); doc.setFont("helvetica", "normal"); doc.setFontSize(8); }
    doc.text(`${r.code} ${r.name}`.slice(0, 42), M, y + 3.5);
    codes.forEach((c, i) => { const v = r.cells[c]; if (v != null) doc.text(String(v), M + first + i * colW + colW / 2, y + 3.5, { align: "center" }); });
    y += 5;
  }
  y += 4;
  doc.addPage(); y = M;
  doc.outline.add(null, "Coverage summary", { pageNumber: doc.getNumberOfPages() });
  line("Coverage summary", 13, true, 7);
  line(`Weak if mapped by fewer than ${m.settings.minCourses} courses, a mean below ${m.settings.minMean}, or only Bloom levels up to BL${m.settings.lowBloomMax}. These are the department's rules.`, 8.5, false, 4.5);
  y += 2;
  for (const c of m.coverage) line(`${c.code}: ${c.courses} courses, mean ${c.mean ?? "-"}, ${c.strong} strong, ${c.blooms.map((b) => `BL${b}`).join(" ") || "no Bloom levels"}${c.weak ? `   WEAK: ${c.reasons.map((r) => REASON_LABEL[r]).join("; ")}` : ""}`, 9, c.weak, 5);
  if (m.doubtful.length) {
    y += 3; line("Courses to check", 12, true, 6.5);
    for (const d of m.doubtful) line(`${d.code} ${d.name}: ${DOUBT_LABEL[d.reason]}${d.count ? ` (${d.count})` : ""}`, 9, false, 5);
  }
  y += 3; line("Programme outcomes", 12, true, 6.5);
  for (const o of m.outcomes) line(`${o.code}: ${o.statement}`, 8.5, false, 4.5);
  return doc.output("blob");
}
