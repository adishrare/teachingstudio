/**
 * Reads a CSV or Excel (.xlsx) file into rows of text, with no extra package: an .xlsx file is a zip of XML, which JSZip
 * (already in the app) opens. Only the first sheet is read, and formulas are read as the values Excel saved with them.
 */
import JSZip from "jszip";

/** Splits CSV text into rows. Handles quotes, doubled quotes, line breaks in cells, a byte-order mark, and , ; or tab as the separator. */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^﻿/, "");
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  const count = (c: string) => first.split(c).length - 1;
  const sep = count("\t") > Math.max(count(","), count(";")) ? "\t" : count(";") > count(",") ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      rows.push(row); row = [];
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ""));
}

const unxml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16))).replace(/&amp;/g, "&");
const textOf = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unxml(m[1]!)).join("");
const colIndex = (letters: string) => letters.split("").reduce((n, c) => n * 26 + (c.charCodeAt(0) - 64), 0) - 1;

/** Rows of the first sheet of an .xlsx file. */
export async function parseXlsx(data: ArrayBuffer | Uint8Array): Promise<string[][]> {
  const zip = await JSZip.loadAsync(data);
  const sheetName = Object.keys(zip.files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]))[0];
  if (!sheetName) throw new Error("This file has no sheet in it.");
  const shared = zip.file("xl/sharedStrings.xml") ? [...(await zip.file("xl/sharedStrings.xml")!.async("string")).matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]!)) : [];
  const xml = await zip.file(sheetName)!.async("string");
  const rows: string[][] = [];
  for (const rm of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const row: string[] = [];
    for (const cm of (rm[1] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1]!;
      const ref = attrs.match(/\br="([A-Z]+)\d+"/);
      const type = attrs.match(/\bt="(\w+)"/)?.[1];
      const body = cm[2] ?? "";
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let value = "";
      if (type === "s") value = shared[Number(v)] ?? "";
      else if (type === "inlineStr") value = textOf(body);
      else if (type === "b") value = v === "1" ? "TRUE" : "FALSE";
      else if (v !== undefined) value = unxml(v);
      const idx = ref ? colIndex(ref[1]!) : row.length;
      while (row.length < idx) row.push("");
      row[idx] = value.trim();
    }
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c !== ""));
}

export async function readTable(file: File): Promise<string[][]> {
  if (file.size > 5_000_000) throw new Error("This file is over 5 MB. Split it into smaller files.");
  if (/\.xlsx$/i.test(file.name)) return parseXlsx(await file.arrayBuffer());
  if (/\.(csv|txt|tsv)$/i.test(file.name)) return parseCsv(await file.text());
  throw new Error("Use an Excel (.xlsx) or CSV file. Save an old .xls file as .xlsx first.");
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export interface FieldSpec { key: string; label: string; aliases: string[]; required?: boolean }

/** Matches the header row to the fields wanted. Missing required columns are listed, so the person sees what to fix. */
export function mapColumns(table: string[][], fields: FieldSpec[]): { rows: Record<string, string>[]; missing: string[]; found: string[] } {
  const head = (table[0] ?? []).map(norm);
  const at = new Map<string, number>();
  for (const f of fields) {
    const i = head.findIndex((h) => f.aliases.map(norm).includes(h));
    if (i >= 0) at.set(f.key, i);
  }
  const missing = fields.filter((f) => f.required && !at.has(f.key)).map((f) => f.label);
  const rows = table.slice(1).map((r) => Object.fromEntries(fields.map((f) => [f.key, at.has(f.key) ? (r[at.get(f.key)!] ?? "").trim() : ""])));
  return { rows, missing, found: fields.filter((f) => at.has(f.key)).map((f) => f.label) };
}

export const FACULTY_FIELDS: FieldSpec[] = [
  { key: "name", label: "Name", aliases: ["name", "full name", "faculty name", "teacher", "teacher name", "faculty"], required: true },
  { key: "email", label: "Email", aliases: ["email", "email id", "emailid", "mail", "official email", "e-mail"], required: true },
  { key: "department", label: "Department", aliases: ["department", "dept", "branch", "department name"], required: true },
  { key: "designation", label: "Designation", aliases: ["designation", "post", "position", "rank"] },
];
export const STUDENT_FIELDS: FieldSpec[] = [
  { key: "roll", label: "Institute roll number", aliases: ["roll", "roll no", "roll number", "institute roll", "institute roll no", "institute roll number", "enrolment no", "enrollment no"], required: true },
  { key: "universityRoll", label: "University roll number", aliases: ["university roll", "university roll no", "university roll number", "univ roll no", "registration no", "registration number", "reg no"] },
  { key: "name", label: "Name", aliases: ["name", "student name", "full name"], required: true },
  { key: "email", label: "Email", aliases: ["email", "email id", "emailid", "mail", "student email", "institute email"] },
  { key: "programme", label: "Programme", aliases: ["programme", "program", "course", "degree", "programme code"] },
  { key: "semester", label: "Semester", aliases: ["semester", "sem", "current semester"] },
  { key: "section", label: "Section", aliases: ["section", "sec", "division"] },
];
