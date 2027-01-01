/** The personal Library: item shape, checks and storage (Supabase table `library_items`; a browser-only copy when offline). */
import { getSupabaseClient } from "./supabase";
import { categoryFor } from "./library-categories";
import { cleanDoi, isValidDoi, isValidIsbn, canonicalIsbn, type LibraryKind } from "./library-metadata";

export type { LibraryKind };
export type LibraryFileType = "pdf" | "epub";

export interface LibraryItem {
  id: string;
  kind: LibraryKind;
  title: string;
  authors: string[];
  isbn: string;
  doi: string;
  year: number | null;
  publisher: string;
  journal: string;
  edition: string;
  language: string;
  pages: number | null;
  abstract: string;
  subjects: string[];
  category: string;
  categoryManual: boolean;
  tags: string[];
  coverUrl: string;
  filePath: string;
  fileName: string;
  fileType: LibraryFileType;
  fileSize: number;
  source: string;
  /** Where reading stopped: a PDF page number or an EPUB place. */
  lastLocation: string;
  createdAt: string;
  updatedAt: string;
}

export const KIND_LABEL: Record<LibraryKind, string> = { book: "Book", paper: "Paper", journal: "Journal", thesis: "Thesis", standard: "Standard", other: "Other" };
export const KINDS = Object.keys(KIND_LABEL) as LibraryKind[];

/** Split "A. Kumar; B. Rao, C. Das" into names. A semicolon or a new line separates people; a comma too, unless it is "Surname, Given". */
export function parseAuthors(text: string): string[] {
  const parts = text.split(/[;\n]+/).flatMap((p) => {
    const pieces = p.split(",").map((s) => s.trim()).filter(Boolean);
    // "Rao, K." (a surname then initials) is one person
    if (pieces.length === 2 && /^[A-Z][.\sA-Z]{0,8}$/.test(pieces[1]!)) return [`${pieces[1]} ${pieces[0]}`.replace(/\s+/g, " ")];
    return pieces;
  });
  return Array.from(new Set(parts.map((s) => s.slice(0, 120)))).slice(0, 40);
}

export const authorsText = (a: string[]) => a.join("; ");

export function emptyItem(file: { name: string; size: number; type: LibraryFileType; path: string }): LibraryItem {
  const title = file.name.replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(), kind: "book", title, authors: [], isbn: "", doi: "", year: null, publisher: "", journal: "", edition: "", language: "", pages: null,
    abstract: "", subjects: [], category: "other", categoryManual: false, tags: [], coverUrl: "", filePath: file.path, fileName: file.name, fileType: file.type,
    fileSize: file.size, source: "", lastLocation: "", createdAt: now, updatedAt: now,
  };
}

/** What is wrong with the details, in plain words (empty when the item can be saved). Title, kind and at least one author are required. */
export function libraryProblems(i: Pick<LibraryItem, "title" | "authors" | "isbn" | "doi" | "year" | "coverUrl" | "pages">): string[] {
  const p: string[] = [];
  if (i.title.trim().length < 2) p.push("Add the title.");
  if (i.title.length > 500) p.push("The title is too long.");
  if (i.authors.filter((a) => a.trim()).length === 0) p.push("Add at least one author.");
  if (i.isbn.trim() && !isValidIsbn(i.isbn)) p.push("The ISBN is not valid. Check the digits.");
  if (i.doi.trim() && !isValidDoi(cleanDoi(i.doi) || i.doi)) p.push("The DOI is not valid. It looks like 10.1000/xyz123.");
  if (i.year !== null && (!Number.isInteger(i.year) || i.year < 1000 || i.year > new Date().getFullYear() + 1)) p.push("The year is not valid.");
  if (i.pages !== null && (!Number.isInteger(i.pages) || i.pages < 1)) p.push("The number of pages is not valid.");
  if (i.coverUrl && !(/^https:\/\//.test(i.coverUrl) || /^data:image\/(jpeg|png|webp);base64,/.test(i.coverUrl))) p.push("The cover must be a picture.");
  if (i.coverUrl.length > 150000) p.push("The cover picture is too big.");
  return p;
}

/** Tidy the typed values the same way every time: canonical ISBN and DOI, trimmed text, and the automatic category unless it was chosen by hand. */
export function normaliseItem(i: LibraryItem): LibraryItem {
  const doi = i.doi.trim() ? cleanDoi(i.doi) || i.doi.trim().toLowerCase() : "";
  const out: LibraryItem = {
    ...i,
    title: i.title.trim().replace(/\s+/g, " "),
    authors: i.authors.map((a) => a.trim()).filter(Boolean),
    isbn: i.isbn.trim() && isValidIsbn(i.isbn) ? canonicalIsbn(i.isbn) : i.isbn.trim(),
    doi,
    publisher: i.publisher.trim(), journal: i.journal.trim(), edition: i.edition.trim(), language: i.language.trim(), abstract: i.abstract.trim(),
    subjects: i.subjects.map((s) => s.trim()).filter(Boolean).slice(0, 40),
    tags: Array.from(new Set(i.tags.map((s) => s.trim()).filter(Boolean))).slice(0, 40),
  };
  if (!out.categoryManual) out.category = categoryFor(out).id;
  return out;
}

// ---------------------------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------------------------

type Row = Record<string, unknown>;
const s = (v: unknown) => (typeof v === "string" ? v : "");
const sa = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function toRow(i: LibraryItem): Row {
  return {
    id: i.id, kind: i.kind, title: i.title, authors: i.authors, isbn: i.isbn || null, doi: i.doi || null, year: i.year, publisher: i.publisher || null,
    journal: i.journal || null, edition: i.edition || null, language: i.language || null, pages: i.pages, abstract: i.abstract || null, subjects: i.subjects,
    category: i.category, category_manual: i.categoryManual, tags: i.tags, cover_url: i.coverUrl || null, file_path: i.filePath, file_name: i.fileName,
    file_type: i.fileType, file_size: i.fileSize, metadata_source: i.source || null,
  };
}

export function fromRow(r: Row): LibraryItem {
  return {
    id: s(r.id), kind: (KINDS as string[]).includes(s(r.kind)) ? (r.kind as LibraryKind) : "other", title: s(r.title), authors: sa(r.authors), isbn: s(r.isbn), doi: s(r.doi),
    year: typeof r.year === "number" ? r.year : null, publisher: s(r.publisher), journal: s(r.journal), edition: s(r.edition), language: s(r.language),
    pages: typeof r.pages === "number" ? r.pages : null, abstract: s(r.abstract), subjects: sa(r.subjects), category: s(r.category) || "other", categoryManual: r.category_manual === true,
    tags: sa(r.tags), coverUrl: s(r.cover_url), filePath: s(r.file_path), fileName: s(r.file_name), fileType: r.file_type === "epub" ? "epub" : "pdf",
    fileSize: Number(r.file_size) || 0, source: s(r.metadata_source), lastLocation: s(r.last_location), createdAt: s(r.created_at), updatedAt: s(r.updated_at),
  };
}

export interface LibraryStore {
  /** True when the details live only in this browser (no online account), and files are not sent to Google Drive. */
  readonly local: boolean;
  list(): Promise<LibraryItem[]>;
  create(item: LibraryItem): Promise<LibraryItem>;
  update(item: LibraryItem): Promise<LibraryItem>;
  remove(ids: string[]): Promise<void>;
}

const supabaseStore = (): LibraryStore | null => {
  const sb = getSupabaseClient();
  if (!sb) return null;
  const fail = (e: { message: string }) => new Error(e.message.includes("library_items") ? "The Library is not set up yet. Ask the administrator to run migration 092." : e.message);
  return {
    local: false,
    async list() {
      const { data, error } = await sb.from("library_items").select("*").order("created_at", { ascending: false }).limit(5000);
      if (error) throw fail(error);
      return (data ?? []).map((r) => fromRow(r as Row));
    },
    async create(item) {
      const { data, error } = await sb.from("library_items").insert(toRow(item)).select("*").single();
      if (error) throw fail(error);
      return fromRow(data as Row);
    },
    async update(item) {
      const row = toRow(item);
      delete row.id;
      const { data, error } = await sb.from("library_items").update(row).eq("id", item.id).select("*").single();
      if (error) throw fail(error);
      return fromRow(data as Row);
    },
    async remove(ids) {
      const { error } = await sb.from("library_items").delete().in("id", ids);
      if (error) throw fail(error);
    },
  };
};

const LOCAL_KEY = "ts_library_local";
const localStore = (): LibraryStore => {
  const read = (): LibraryItem[] => {
    try {
      return JSON.parse(localStorage.getItem(LOCAL_KEY) ?? "[]") as LibraryItem[];
    } catch {
      return [];
    }
  };
  const write = (l: LibraryItem[]) => localStorage.setItem(LOCAL_KEY, JSON.stringify(l));
  return {
    local: true,
    async list() { return read(); },
    async create(item) { write([item, ...read()]); return item; },
    async update(item) { const u = { ...item, updatedAt: new Date().toISOString() }; write(read().map((x) => (x.id === item.id ? u : x))); return u; },
    async remove(ids) { write(read().filter((x) => !ids.includes(x.id))); },
  };
};

export const getLibraryStore = (): LibraryStore => supabaseStore() ?? localStore();

// ---------------------------------------------------------------------------------------------
// Searching and sorting what is on the shelf (pure)
// ---------------------------------------------------------------------------------------------

export type LibrarySort = "added" | "title" | "author" | "year";

export function filterItems(items: LibraryItem[], o: { query: string; kind: LibraryKind | "all"; category: string; sort: LibrarySort }): LibraryItem[] {
  const q = o.query.trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  const list = items.filter((i) => {
    if (o.kind !== "all" && i.kind !== o.kind) return false;
    if (o.category !== "all" && i.category !== o.category) return false;
    if (!words.length) return true;
    const hay = [i.title, i.authors.join(" "), i.isbn, i.doi, i.publisher, i.journal, i.subjects.join(" "), i.tags.join(" "), String(i.year ?? "")].join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  const by: Record<LibrarySort, (a: LibraryItem, b: LibraryItem) => number> = {
    added: (a, b) => b.createdAt.localeCompare(a.createdAt),
    title: (a, b) => a.title.localeCompare(b.title),
    author: (a, b) => (a.authors[0] ?? "").localeCompare(b.authors[0] ?? "") || a.title.localeCompare(b.title),
    year: (a, b) => (b.year ?? 0) - (a.year ?? 0),
  };
  return [...list].sort(by[o.sort]);
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const lastName = (a: string) => norm(a).split(" ").pop() ?? "";

/** An item already on the shelf that is the same work: same DOI, same ISBN, the same title with the same first author, or the same file. */
export function findDuplicate(items: LibraryItem[], d: Pick<LibraryItem, "title" | "authors" | "isbn" | "doi" | "fileName" | "fileSize">): LibraryItem | undefined {
  const isbn = d.isbn.trim() && isValidIsbn(d.isbn) ? canonicalIsbn(d.isbn) : "";
  const doi = d.doi.trim() ? cleanDoi(d.doi) : "";
  const title = norm(d.title);
  return items.find((i) =>
    (doi && i.doi && cleanDoi(i.doi) === doi) ||
    (isbn && i.isbn && canonicalIsbn(i.isbn) === isbn) ||
    (title.length > 3 && norm(i.title) === title && (!d.authors.length || !i.authors.length || lastName(d.authors[0]!) === lastName(i.authors[0]!))) ||
    (i.fileName === d.fileName && i.fileSize === d.fileSize));
}
