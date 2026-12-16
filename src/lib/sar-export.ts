/**
 * NBA SAR gap-analysis export (GA-21, GA-22): one document with the process, the curricular gaps, the content-beyond-syllabus tables for CAY, CAYm1 and CAYm2,
 * their mapping to the POs and PSOs, the University suggestions log, and the PO and PSO attainment against targets. Word (.docx) and Excel (.xlsx) are both
 * written with JSZip, so no new package is needed. The template version is printed on every export. The layout is a template the department can edit,
 * because NBA revises its SAR formats; check it against the current SAR format before submitting.
 */
import JSZip from "jszip";
import { writeXlsx } from "./matrix-export";
import { ACTION_LABEL, gapId, type AttainmentView, type Gap, type SarFacts, type SarTemplate, type UnivEntry } from "./gaps";

export interface SarTable { columns: string[]; rows: (string | number | null)[][]; note?: string }
export interface SarSection { heading: string; paragraphs: string[]; tables: { caption?: string; table: SarTable }[] }
export interface SarDocument { title: string; subtitle: string; templateLine: string; sections: SarSection[]; sheetNames: string[] }
export interface SarInput { facts: SarFacts; template: SarTemplate; years: string[]; gaps: Gap[]; attainment: (AttainmentView | null)[]; university: UnivEntry[]; outcomes: { code: string; kind: string; statement: string }[]; generatedOn: Date }

const KIND_SURVEY: Record<string, string> = { exit: "exit survey", alumni: "alumni survey", employer: "employer survey" };
const dmy = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");
const label = ["CAY", "CAYm1", "CAYm2"];

/** Fills the placeholders of the process text with the department's actual steps, dates and survey counts. */
export function fillProcessText(text: string, f: SarFacts, gaps: Gap[], year: string): string {
  const surveys = f.surveys.length === 0 ? "no survey was held" : f.surveys.map((s) => `${KIND_SURVEY[s.kind] ?? s.kind}: ${s.responses} response${s.responses === 1 ? "" : "s"}${s.invited ? ` from ${s.invited} invited` : ""}`).join("; ");
  const fb = f.feedback.length === 0 ? "No curriculum feedback meeting was recorded for the year." : `Curriculum feedback was recorded from ${f.feedback.length} meeting${f.feedback.length === 1 ? "" : "s"} (${f.feedback.map((x) => `${x.forum}, ${dmy(x.heldOn)}`).join("; ")}).`;
  const rule = !f.targetRule ? "no target was set" : f.targetRule.rule === "mean_cap" ? `target = the mean attainment of all POs and PSOs, capped at ${f.targetRule.cap}` : "a target set for each PO and PSO";
  const confirmed = gaps.filter((g) => g.year === year && g.decision === "confirmed").length;
  const map: Record<string, string> = {
    programme: `${f.programme.name} (${f.programme.code})`, university: f.university?.name || (f.university?.autonomous ? "the institute's own academic council" : "the affiliating University"), year, weak: String(f.weakOutcomes),
    surveys, feedback: fb, targetRule: rule, candidates: String(f.candidates), gaps: String(confirmed),
    matrixDate: f.matrixVersions[0] ? dmy(f.matrixVersions[0].savedOn) : "not saved",
  };
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in map ? map[k]! : m));
}

function present(g: Gap, a: Gap["actions"][number]): string { return a.attendance.percent !== null ? `${a.attendance.percent}` : ""; }

export function buildSar(i: SarInput): SarDocument {
  const { facts: f, template: t, gaps } = i;
  const year = i.years[0]!;
  const confirmed = gaps.filter((g) => g.decision === "confirmed");
  const uni = f.university?.name || "the affiliating University";
  const cols = t.columns.filter((c) => c.show);
  const sections: SarSection[] = [];

  sections.push({ heading: t.headings.process, paragraphs: [fillProcessText(t.processText, f, gaps, year)], tables: [] });

  const curricular = confirmed.filter((g) => g.type === "curricular");
  sections.push({
    heading: t.headings.gaps, paragraphs: curricular.length === 0 ? ["No curricular gap is recorded."] : [],
    tables: curricular.length === 0 ? [] : [{ table: { columns: ["ID", "Year identified", "Gap", "POs and PSOs affected", "Status"], rows: curricular.map((g) => [gapId(g), g.year, g.statement, g.poCodes.join(", "), g.status.replace("_", " ")]) } }],
  });

  const contentTables = i.years.map((y, n) => {
    const rows: (string | number | null)[][] = [];
    let s = 0;
    for (const g of confirmed.filter((x) => x.year === y)) {
      for (const a of g.actions) {
        s += 1;
        const value: Record<string, string | number> = { sno: s, gap: `${gapId(g)}: ${g.statement}`, action: `${ACTION_LABEL[a.kind]}: ${a.description}`, date: dmy(a.onDate) || "Planned", resource: [a.resourcePerson, a.designation].filter(Boolean).join(", "), present: present(g, a), relevance: (a.poCodes.length ? a.poCodes : g.poCodes).join(", ") };
        rows.push(cols.map((c) => value[c.key] ?? ""));
      }
    }
    return { caption: `${label[n]} (${y})`, table: { columns: cols.map((c) => c.label), rows } as SarTable };
  });
  sections.push({ heading: t.headings.content, paragraphs: [], tables: contentTables });

  const poCodes = i.outcomes.map((o) => o.code);
  const mapRows: (string | number | null)[][] = [];
  let n = 0;
  for (const y of i.years) for (const g of confirmed.filter((x) => x.year === y)) for (const a of g.actions) { n += 1; const rel = new Set(a.poCodes.length ? a.poCodes : g.poCodes); mapRows.push([n, `${ACTION_LABEL[a.kind]}: ${a.description}`, ...poCodes.map((c) => (rel.has(c) ? "✓" : ""))]); }
  sections.push({ heading: t.headings.mapping, paragraphs: mapRows.length ? [] : ["No action is recorded yet."], tables: mapRows.length ? [{ table: { columns: ["S.No.", "Content beyond the syllabus", ...poCodes], rows: mapRows } }] : [] });

  sections.push({
    heading: t.headings.university, paragraphs: [`Suggestions to ${uni} about curricular gaps and new content or add-on courses.`].concat(i.university.length ? [] : ["No suggestion is recorded."]),
    tables: i.university.length ? [{ table: { columns: ["Date", "Kind", "Reference no.", "Summary", "University's response"], rows: i.university.map((u) => [dmy(u.sentOn), u.kind === "bos" ? "Board of Studies" : u.kind === "email" ? "Email" : "Letter", u.referenceNo, u.summary, u.response ? `${u.response}${u.responseOn ? ` (${dmy(u.responseOn)})` : ""}` : "None yet"]) } }] : [],
  });

  const att = i.attainment;
  const head = ["PO / PSO", ...i.years.map((y, k) => `${label[k]} attainment`), `Target (${year})`, "Observation and action taken"];
  const attRows = (att[0]?.outcomes ?? i.outcomes.map((o) => ({ code: o.code, combined: null, target: null, below: false }))).map((o) => {
    const code = o.code;
    const rel = confirmed.filter((g) => g.poCodes.includes(code));
    const acts = rel.reduce((s, g) => s + g.actions.length, 0);
    const obs = o.combined === null ? "No attainment data yet." : o.target === null ? "No target set." : o.below ? `Below target.${rel.length ? ` ${rel.map((g) => gapId(g)).join(", ")}: ${acts} action${acts === 1 ? "" : "s"} recorded.` : " No gap confirmed yet."}` : "Target met.";
    return [code, ...att.map((a) => a?.outcomes.find((x) => x.code === code)?.combined ?? null), o.target ?? null, obs];
  });
  sections.push({ heading: t.headings.attainment, paragraphs: [f.targetRule ? `Target rule used for ${year}: ${f.targetRule.rule === "mean_cap" ? `the mean attainment of all POs and PSOs, capped at ${f.targetRule.cap}` : "a target set directly for each PO and PSO"}.` : `No target was set for ${year}.`], tables: [{ table: { columns: head, rows: attRows } }] });

  return {
    title: `${f.programme.name} (${f.programme.code}): gap analysis for the SAR`, subtitle: `${f.institute?.name ?? ""} · Department of ${f.programme.department} · ${year} with the two previous years · ${f.university?.short || uni}`,
    templateLine: `SAR template version ${t.version === 0 ? "1 (default)" : t.version} · generated ${i.generatedOn.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}`, sections,
    sheetNames: ["Process", "Curricular gaps", ...i.years.map((_, k) => `Content ${label[k]}`), "Mapping", "University log", "Attainment"],
  };
}

/** Excel: one sheet per table, the template version in the first row of every sheet. */
export function sarSheets(d: SarDocument): { name: string; rows: (string | number | null)[][] }[] {
  const top = (s: string): (string | number | null)[][] => [[s], [d.templateLine], []];
  const out: { name: string; rows: (string | number | null)[][] }[] = [];
  out.push({ name: "Process", rows: [...top(d.sections[0]!.heading), ...d.sections[0]!.paragraphs.map((p) => [p])] });
  const tbl = (name: string, s: SarSection, k = 0) => { const t = s.tables[k]; out.push({ name, rows: [...top(t?.caption ? `${s.heading}: ${t.caption}` : s.heading), ...(t ? [t.table.columns, ...t.table.rows] : s.paragraphs.map((p) => [p]))] }); };
  tbl("Curricular gaps", d.sections[1]!);
  d.sections[2]!.tables.forEach((_, k) => tbl(d.sheetNames[2 + k]!, d.sections[2]!, k));
  tbl("Mapping", d.sections[3]!); tbl("University log", d.sections[4]!);
  out.push({ name: "Attainment", rows: [...top(d.sections[5]!.heading), ...d.sections[5]!.paragraphs.map((p) => [p]), [], d.sections[5]!.tables[0]!.table.columns, ...d.sections[5]!.tables[0]!.table.rows] });
  return out;
}
export const sarXlsx = (d: SarDocument) => writeXlsx(sarSheets(d));

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const run = (t: string, o: { b?: boolean; sz?: number } = {}) => `<w:r><w:rPr>${o.b ? "<w:b/>" : ""}${o.sz ? `<w:sz w:val="${o.sz}"/>` : ""}</w:rPr><w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
const para = (t: string, o: { b?: boolean; sz?: number; style?: string; after?: number } = {}) => `<w:p><w:pPr>${o.style ? `<w:pStyle w:val="${o.style}"/>` : ""}<w:spacing w:after="${o.after ?? 120}"/></w:pPr>${run(t, o)}</w:p>`;
function docxTable(t: SarTable): string {
  const cell = (v: string | number | null, head: boolean) => `<w:tc><w:tcPr>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="E7E6E6"/>' : ""}</w:tcPr>${para(v === null ? "" : String(v), { b: head, sz: 18, after: 40 })}</w:tc>`;
  const borders = ["top", "left", "bottom", "right", "insideH", "insideV"].map((b) => `<w:${b} w:val="single" w:sz="4" w:space="0" w:color="808080"/>`).join("");
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr>` +
    `<w:tr><w:trPr><w:tblHeader/></w:trPr>${t.columns.map((c) => cell(c, true)).join("")}</w:tr>${t.rows.map((r) => `<w:tr>${r.map((v) => cell(v, false)).join("")}</w:tr>`).join("")}</w:tbl>${para("", { after: 120 })}`;
}
/** Word: landscape A4, headings, paragraphs and tables, with the template version in the footer and under the title. */
export async function sarDocx(d: SarDocument): Promise<Blob> {
  const body = [para(d.title, { b: true, sz: 36, style: "Title" }), para(d.subtitle, { sz: 22 }), para(d.templateLine, { sz: 20 })]
    .concat(d.sections.flatMap((s) => [para(s.heading, { b: true, sz: 28, style: "Heading1", after: 160 }), ...s.paragraphs.map((p) => para(p)), ...s.tables.flatMap((t) => [...(t.caption ? [para(t.caption, { b: true, after: 60 })] : []), docxTable(t.table)])]))
    .join("");
  const zip = new JSZip();
  zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>`);
  zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file("word/_rels/document.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/></Relationships>`);
  zip.file("word/styles.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:outlineLvl w:val="0"/></w:pPr></w:style></w:styles>`);
  zip.file("word/footer1.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${para(d.templateLine, { sz: 16 })}</w:ftr>`);
  zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}<w:sectPr><w:footerReference w:type="default" r:id="rId2"/><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="1000" w:right="1000" w:bottom="1000" w:left="1000" w:header="500" w:footer="500" w:gutter="0"/></w:sectPr></w:body></w:document>`);
  return zip.generateAsync({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
}
