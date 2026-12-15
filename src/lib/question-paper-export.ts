/**
 * Word (.docx) files of a question paper (QP-5): the paper, and the answer key with the blueprint table.
 * Written by hand as WordprocessingML and zipped with JSZip, so nothing new is needed.
 */
import JSZip from "jszip";
import { blueprint, headerFor, numbered } from "./question-paper";
import type { Course, CourseOutcome, QuestionPaper } from "./store";

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** LaTeX between $ signs is kept as plain text in Word: the $ signs go, the formula stays readable. */
const plain = (s: string) => s.replace(/\$\$?([^$]+)\$\$?/g, "$1");

interface RunOpts {
  b?: boolean;
  i?: boolean;
  sz?: number;
}
const run = (t: string, o: RunOpts = {}) => {
  const lines = plain(t).split("\n");
  const props = `<w:rPr>${o.b ? "<w:b/>" : ""}${o.i ? "<w:i/>" : ""}${o.sz ? `<w:sz w:val="${o.sz}"/>` : ""}</w:rPr>`;
  return lines.map((l, k) => `<w:r>${props}${k ? "<w:br/>" : ""}<w:t xml:space="preserve">${xml(l)}</w:t></w:r>`).join("");
};
const para = (runs: string, o: { center?: boolean; right?: string; ind?: number; before?: number } = {}) =>
  `<w:p><w:pPr>${o.right ? `<w:tabs><w:tab w:val="right" w:pos="9000"/></w:tabs>` : ""}<w:spacing w:before="${o.before ?? 60}" w:after="60"/>${o.ind ? `<w:ind w:left="${o.ind}" w:hanging="${o.ind}"/>` : ""}${o.center ? `<w:jc w:val="center"/>` : ""}</w:pPr>${runs}</w:p>`;
const tab = `<w:r><w:tab/></w:r>`;

function table(rows: string[][], widths: number[]): string {
  const cell = (t: string, w: number, head: boolean) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/></w:tcPr>${para(run(t, { b: head }))}</w:tc>`;
  const border = ["top", "left", "bottom", "right", "insideH", "insideV"].map((e) => `<w:${e} w:val="single" w:sz="4" w:space="0" w:color="888888"/>`).join("");
  return `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblBorders>${border}</w:tblBorders></w:tblPr>${rows
    .map((r, ri) => `<w:tr>${r.map((c, ci) => cell(c, widths[ci]!, ri === 0)).join("")}</w:tr>`)
    .join("")}</w:tbl>`;
}

async function pack(body: string): Promise<Blob> {
  const z = new JSZip();
  z.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  z.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  z.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1304" w:bottom="1134" w:left="1304" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr></w:body></w:document>`
  );
  return z.generateAsync({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
}

export interface ExportOptions {
  /** Print the CO and Bloom's level beside each question. */
  tags: boolean;
}

const marksText = (m: number) => `[${m}]`;
export const tagText = (coCode: string | undefined, bl: number) => `(${coCode ?? "?"}, BL${bl})`;

/** The question paper itself. */
export async function paperDocx(paper: QuestionPaper, course: Course, cos: CourseOutcome[], o: ExportOptions): Promise<Blob> {
  const t = paper.template;
  const code = new Map(cos.map((c) => [c.id, c.code]));
  const out: string[] = [];
  headerFor(t, course).forEach((l, i) => out.push(para(run(l, { b: true, sz: i === 0 ? 30 : 26 }), { center: true })));
  out.push(para(run(`Time: ${t.durationText}`) + tab + run(`Full marks: ${t.fullMarks}`), { right: "1", before: 160 }));
  if (t.instructions.length) {
    out.push(para(run("Instructions", { b: true }), { before: 120 }));
    t.instructions.forEach((x, i) => out.push(para(run(`${i + 1}. ${x}`, { i: true }), { ind: 360 })));
  }
  const nums = numbered(paper);
  for (const g of t.groups) {
    out.push(para(run(g.moduleName && g.basis === "module" ? `${g.title}: ${g.moduleName}` : g.title, { b: true, sz: 24 }), { center: true, before: 240 }));
    if (g.instruction) out.push(para(run(g.instruction + (g.attempt < g.count ? "" : ""), { i: true }), { center: true }));
    for (const { q, no } of nums.filter((x) => x.group.id === g.id)) {
      out.push(para(run(`${no}.  ${q.text}`) + (o.tags ? run(`  ${tagText(code.get(q.coId), q.bloomLevel)}`, { i: true, sz: 18 }) : "") + tab + run(marksText(q.marks)), { right: "1", ind: 500 }));
    }
  }
  return pack(out.join(""));
}

/** The answer key and marking scheme, then the blueprint table for the course file. */
export async function keyDocx(paper: QuestionPaper, course: Course, cos: CourseOutcome[]): Promise<Blob> {
  const code = new Map(cos.map((c) => [c.id, c.code]));
  const out: string[] = [];
  headerFor(paper.template, course).forEach((l) => out.push(para(run(l, { b: true, sz: 26 }), { center: true })));
  out.push(para(run("Answer key and marking scheme", { b: true, sz: 28 }), { center: true, before: 160 }));
  for (const { q, no, group } of numbered(paper)) {
    out.push(para(run(`${no}. ${group.title} ${tagText(code.get(q.coId), q.bloomLevel)} ${marksText(q.marks)}`, { b: true }), { before: 160 }));
    out.push(para(run(q.text), { ind: 300 }));
    out.push(para(run(q.answer.trim() || "(no answer key written)", { i: true }), { ind: 300 }));
  }
  const bp = blueprint(paper, cos);
  out.push(para(run("Blueprint (marks to attempt)", { b: true, sz: 26 }), { center: true, before: 360 }));
  out.push(table([["CO", "LOCQ", "IOCQ", "HOCQ", "Total", "%"], ...bp.rows.map((r) => [r.co.code, String(r.LOCQ), String(r.IOCQ), String(r.HOCQ), String(r.total), `${r.pct}%`]), ["All", String(bp.bands.LOCQ), String(bp.bands.IOCQ), String(bp.bands.HOCQ), String(bp.total), "100%"], ["Share", `${bp.share.LOCQ}%`, `${bp.share.IOCQ}%`, `${bp.share.HOCQ}%`, "", ""]], [1500, 1500, 1500, 1500, 1500, 1500]));
  return pack(out.join(""));
}

export function saveBlob(fileName: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A file name with only letters, digits, spaces and . _ - */
export const safeName = (s: string) => s.replace(/[^\p{L}\p{N} ._-]+/gu, " ").replace(/\s+/g, " ").trim() || "Question paper";
