/**
 * Bibliography export: turns library items into the formats reference managers and journals accept.
 * Pure text functions; the file paths and Drive ids of the books are never part of an export.
 */
import type { LibraryItem } from "./library";

export type ExportFormat = "bibtex" | "ris" | "endnote" | "csv" | "json" | "csl" | "text";

export const EXPORT_FORMATS: { id: ExportFormat; label: string; ext: string; mime: string; hint: string }[] = [
  { id: "bibtex", label: "BibTeX (.bib)", ext: "bib", mime: "application/x-bibtex", hint: "LaTeX, Overleaf, JabRef, Zotero" },
  { id: "ris", label: "RIS (.ris), RefMan / Reference Manager", ext: "ris", mime: "application/x-research-info-systems", hint: "Reference Manager, Mendeley, Zotero, EndNote, many journal systems" },
  { id: "endnote", label: "EndNote (.enw)", ext: "enw", mime: "application/x-endnote-refer", hint: "EndNote import" },
  { id: "csl", label: "CSL JSON (.json), Zotero / Word / Pandoc", ext: "json", mime: "application/vnd.citationstyles.csl+json", hint: "Zotero, Pandoc, Word citation tools" },
  { id: "csv", label: "CSV (.csv), spreadsheet", ext: "csv", mime: "text/csv", hint: "Excel, Google Sheets" },
  { id: "json", label: "JSON (.json), all details", ext: "json", mime: "application/json", hint: "Programs and scripts" },
  { id: "text", label: "Plain reference list (.txt)", ext: "txt", mime: "text/plain", hint: "Paste into a manuscript or report" },
];

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** "A. Kumar" → {family "Kumar", given "A."}; "Kumar, A." stays as it is. */
export function splitName(name: string): { family: string; given: string } {
  const n = oneLine(name);
  if (n.includes(",")) { const [f, ...g] = n.split(","); return { family: f!.trim(), given: g.join(",").trim() }; }
  const parts = n.split(" ");
  if (parts.length === 1) return { family: n, given: "" };
  // particles such as "van", "de", "von" stay with the family name
  let i = parts.length - 1;
  while (i > 1 && /^(van|von|de|der|den|di|da|del|la|le|bin|al|el)$/i.test(parts[i - 1]!)) i--;
  return { family: parts.slice(i).join(" "), given: parts.slice(0, i).join(" ") };
}
const inverted = (name: string) => { const { family, given } = splitName(name); return given ? `${family}, ${given}` : family; };
const initials = (given: string) => given.split(/[\s.-]+/).filter(Boolean).map((g) => `${g[0]!.toUpperCase()}.`).join(" ");
const urlOf = (i: LibraryItem) => (i.doi ? `https://doi.org/${i.doi}` : "");
const keywordsOf = (i: LibraryItem) => Array.from(new Set([...i.subjects, ...i.tags].map(oneLine).filter(Boolean)));

const ascii = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]/g, "");

/* ---------- BibTeX ---------- */
const bibEscape = (s: string) => oneLine(s).replace(/([&%$#_])/g, "\\$1").replace(/[{}]/g, "").replace(/\\(?![&%$#_])/g, "");
const BIB_TYPE: Record<LibraryItem["kind"], string> = { book: "book", paper: "article", journal: "misc", thesis: "phdthesis", standard: "techreport", other: "misc" };

export function bibtexKeys(items: LibraryItem[]): string[] {
  const used = new Map<string, number>();
  return items.map((i) => {
    const fam = ascii(i.authors[0] ? splitName(i.authors[0]).family : "anon").toLowerCase() || "anon";
    const word = ascii(i.title.split(/\s+/).find((w) => ascii(w).length > 3) ?? i.title.split(/\s+/)[0] ?? "").toLowerCase();
    const base = `${fam}${i.year ?? ""}${word}`;
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    return n === 0 ? base : `${base}${String.fromCharCode(96 + n)}`;
  });
}

export function toBibtex(items: LibraryItem[]): string {
  const keys = bibtexKeys(items);
  return items.map((i, idx) => {
    let type = BIB_TYPE[i.kind];
    if (type === "article" && !i.journal) type = "misc";
    const f: [string, string][] = [];
    if (i.authors.length) f.push(["author", i.authors.map((a) => bibEscape(inverted(a))).join(" and ")]);
    f.push(["title", `{${bibEscape(i.title)}}`]);
    if (i.journal) f.push([type === "article" ? "journal" : "howpublished", bibEscape(i.journal)]);
    if (i.publisher) f.push([type === "phdthesis" ? "school" : type === "techreport" ? "institution" : "publisher", bibEscape(i.publisher)]);
    if (i.edition) f.push(["edition", bibEscape(i.edition)]);
    if (i.year) f.push(["year", String(i.year)]);
    if (i.doi) f.push(["doi", i.doi]);
    if (i.isbn) f.push(["isbn", i.isbn]);
    if (i.language) f.push(["language", bibEscape(i.language)]);
    if (urlOf(i)) f.push(["url", urlOf(i)]);
    if (i.abstract) f.push(["abstract", bibEscape(i.abstract)]);
    const kw = keywordsOf(i); if (kw.length) f.push(["keywords", bibEscape(kw.join(", "))]);
    return `@${type}{${keys[idx]},\n${f.map(([k, v]) => `  ${k} = {${v}}`).join(",\n")}\n}`;
  }).join("\n\n") + "\n";
}

/* ---------- RIS ---------- */
const RIS_TYPE: Record<LibraryItem["kind"], string> = { book: "BOOK", paper: "JOUR", journal: "JFULL", thesis: "THES", standard: "STAND", other: "GEN" };
export function toRis(items: LibraryItem[]): string {
  return items.map((i) => {
    const l: string[] = [`TY  - ${i.kind === "paper" && !i.journal ? "GEN" : RIS_TYPE[i.kind]}`];
    for (const a of i.authors) l.push(`AU  - ${inverted(a)}`);
    l.push(`TI  - ${oneLine(i.title)}`);
    if (i.journal) l.push(`${i.kind === "book" ? "T2" : "JO"}  - ${oneLine(i.journal)}`);
    if (i.publisher) l.push(`PB  - ${oneLine(i.publisher)}`);
    if (i.year) l.push(`PY  - ${i.year}`);
    if (i.edition) l.push(`ET  - ${oneLine(i.edition)}`);
    if (i.doi) l.push(`DO  - ${i.doi}`);
    if (i.isbn) l.push(`SN  - ${i.isbn}`);
    if (i.language) l.push(`LA  - ${oneLine(i.language)}`);
    if (i.abstract) l.push(`AB  - ${oneLine(i.abstract)}`);
    for (const k of keywordsOf(i)) l.push(`KW  - ${k}`);
    if (urlOf(i)) l.push(`UR  - ${urlOf(i)}`);
    l.push("ER  - ");
    return l.join("\r\n");
  }).join("\r\n\r\n") + "\r\n";
}

/* ---------- EndNote tagged (Refer) ---------- */
const ENW_TYPE: Record<LibraryItem["kind"], string> = { book: "Book", paper: "Journal Article", journal: "Journal", thesis: "Thesis", standard: "Report", other: "Generic" };
export function toEndnote(items: LibraryItem[]): string {
  return items.map((i) => {
    const l: string[] = [`%0 ${i.kind === "paper" && !i.journal ? "Generic" : ENW_TYPE[i.kind]}`];
    for (const a of i.authors) l.push(`%A ${inverted(a)}`);
    l.push(`%T ${oneLine(i.title)}`);
    if (i.journal) l.push(`%J ${oneLine(i.journal)}`);
    if (i.publisher) l.push(`%I ${oneLine(i.publisher)}`);
    if (i.year) l.push(`%D ${i.year}`);
    if (i.edition) l.push(`%7 ${oneLine(i.edition)}`);
    if (i.doi) l.push(`%R ${i.doi}`);
    if (i.isbn) l.push(`%@ ${i.isbn}`);
    if (i.language) l.push(`%G ${oneLine(i.language)}`);
    for (const k of keywordsOf(i)) l.push(`%K ${k}`);
    if (i.abstract) l.push(`%X ${oneLine(i.abstract)}`);
    if (urlOf(i)) l.push(`%U ${urlOf(i)}`);
    return l.join("\r\n");
  }).join("\r\n\r\n") + "\r\n";
}

/* ---------- CSV ---------- */
/** A cell that a spreadsheet would read as a formula gets a leading apostrophe, so it stays text. */
function cell(v: string): string {
  let s = v.replace(/\r?\n/g, " ");
  if (/^[=+\-@\t]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function toCsv(items: LibraryItem[], categoryName: (id: string) => string = (id) => id): string {
  const head = ["Type", "Title", "Authors", "Year", "Journal", "Publisher", "Edition", "DOI", "ISBN", "Language", "Pages", "Category", "Keywords", "Abstract", "URL"];
  const rows = items.map((i) => [i.kind, i.title, i.authors.join("; "), i.year ? String(i.year) : "", i.journal, i.publisher, i.edition, i.doi, i.isbn, i.language, i.pages ? String(i.pages) : "", categoryName(i.category), keywordsOf(i).join("; "), i.abstract, urlOf(i)]);
  return "\uFEFF" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

/* ---------- JSON ---------- */
export function toJson(items: LibraryItem[], categoryName: (id: string) => string = (id) => id): string {
  return JSON.stringify(items.map((i) => ({
    type: i.kind, title: i.title, authors: i.authors, year: i.year, journal: i.journal, publisher: i.publisher, edition: i.edition,
    doi: i.doi, isbn: i.isbn, language: i.language, pages: i.pages, abstract: i.abstract, subjects: i.subjects, tags: i.tags,
    category: categoryName(i.category), url: urlOf(i), added: i.createdAt,
  })), null, 2) + "\n";
}

/* ---------- CSL JSON ---------- */
const CSL_TYPE: Record<LibraryItem["kind"], string> = { book: "book", paper: "article-journal", journal: "periodical", thesis: "thesis", standard: "standard", other: "document" };
export function toCsl(items: LibraryItem[]): string {
  const keys = bibtexKeys(items);
  return JSON.stringify(items.map((i, idx) => {
    const o: Record<string, unknown> = { id: keys[idx], type: i.kind === "paper" && !i.journal ? "document" : CSL_TYPE[i.kind], title: oneLine(i.title) };
    if (i.authors.length) o.author = i.authors.map((a) => { const { family, given } = splitName(a); return given ? { family, given } : { literal: family }; });
    if (i.year) o.issued = { "date-parts": [[i.year]] };
    if (i.journal) o["container-title"] = i.journal;
    if (i.publisher) o.publisher = i.publisher;
    if (i.edition) o.edition = i.edition;
    if (i.doi) o.DOI = i.doi;
    if (i.isbn) o.ISBN = i.isbn;
    if (i.language) o.language = i.language;
    if (i.abstract) o.abstract = oneLine(i.abstract);
    const kw = keywordsOf(i); if (kw.length) o.keyword = kw.join(", ");
    if (urlOf(i)) o.URL = urlOf(i);
    return o;
  }), null, 2) + "\n";
}

/* ---------- plain reference list (APA-like) ---------- */
export function toText(items: LibraryItem[]): string {
  const sorted = [...items].sort((a, b) => (a.authors[0] ? splitName(a.authors[0]).family : a.title).localeCompare(b.authors[0] ? splitName(b.authors[0]).family : b.title));
  return sorted.map((i) => {
    const names = i.authors.map((a) => { const { family, given } = splitName(a); return given ? `${family}, ${initials(given)}` : family; });
    const who = names.length <= 1 ? names[0] ?? "" : names.length <= 20 ? `${names.slice(0, -1).join(", ")}, & ${names[names.length - 1]}` : `${names.slice(0, 19).join(", ")}, … ${names[names.length - 1]}`;
    const parts = [who ? (who.endsWith(".") ? who : `${who}.`) : "", `(${i.year ?? "n.d."}).`, /[.?!]$/.test(oneLine(i.title)) ? oneLine(i.title) : `${oneLine(i.title)}.`];
    if (i.journal) parts.push(`${i.journal}.`);
    if (i.edition) parts.push(`(${i.edition}).`);
    if (i.publisher) parts.push(`${i.publisher}.`);
    if (urlOf(i)) parts.push(urlOf(i));
    return parts.filter(Boolean).join(" ");
  }).join("\n\n") + "\n";
}

export function exportItems(format: ExportFormat, items: LibraryItem[], categoryName?: (id: string) => string): string {
  switch (format) {
    case "bibtex": return toBibtex(items);
    case "ris": return toRis(items);
    case "endnote": return toEndnote(items);
    case "csv": return toCsv(items, categoryName);
    case "json": return toJson(items, categoryName);
    case "csl": return toCsl(items);
    case "text": return toText(items);
  }
}

export function exportFileName(format: ExportFormat, now = new Date()): string {
  const f = EXPORT_FORMATS.find((x) => x.id === format)!;
  return `library-references-${now.toISOString().slice(0, 10)}${format === "csl" ? "-csl" : ""}.${f.ext}`;
}
