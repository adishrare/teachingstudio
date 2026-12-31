/**
 * Library: finding a book's or paper's details and cover on the internet.
 * Free sources, all read from the browser, each tolerated if it fails: Open Library, Crossref, Google Books, OpenAlex.
 * Only what the person typed (a title, an author, an ISBN or a DOI) is sent. Nothing else leaves the app.
 */
export type LibraryKind = "book" | "paper" | "journal" | "thesis" | "standard" | "other";
export type MetaSource = "Open Library" | "Crossref" | "Google Books" | "OpenAlex";

export interface MetaCandidate {
  source: MetaSource;
  title: string;
  authors: string[];
  year?: number;
  publisher?: string;
  journal?: string;
  isbn?: string;
  doi?: string;
  subjects: string[];
  coverUrl?: string;
  pages?: number;
  language?: string;
  kind?: LibraryKind;
  abstract?: string;
}

// ---------------------------------------------------------------------------------------------
// Identifiers
// ---------------------------------------------------------------------------------------------

/** Digits (and a final X) only. */
export const cleanIsbn = (s: string): string => s.replace(/[^0-9Xx]/g, "").toUpperCase();

export function isValidIsbn(raw: string): boolean {
  const s = cleanIsbn(raw);
  if (s.length === 10) {
    if (!/^[0-9]{9}[0-9X]$/.test(s)) return false;
    let sum = 0;
    for (let i = 0; i < 10; i++) sum += (s[i] === "X" ? 10 : Number(s[i])) * (10 - i);
    return sum % 11 === 0;
  }
  if (s.length === 13) {
    if (!/^[0-9]{13}$/.test(s)) return false;
    let sum = 0;
    for (let i = 0; i < 13; i++) sum += Number(s[i]) * (i % 2 === 0 ? 1 : 3);
    return sum % 10 === 0;
  }
  return false;
}

export function isbn10to13(raw: string): string {
  const s = cleanIsbn(raw);
  if (s.length !== 10) return s;
  const core = `978${s.slice(0, 9)}`;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(core[i]) * (i % 2 === 0 ? 1 : 3);
  return `${core}${(10 - (sum % 10)) % 10}`;
}

/** ISBN-13 where possible, so the same book from different sources compares equal. */
export const canonicalIsbn = (raw: string): string => (cleanIsbn(raw).length === 10 ? isbn10to13(raw) : cleanIsbn(raw));

const DOI_RE = /10\.\d{4,9}\/[^\s"'<>]+/i;
/** The DOI inside a string such as "https://doi.org/10.1000/xyz123.", lower case, without trailing punctuation. */
export function cleanDoi(raw: string): string {
  const m = raw.match(DOI_RE);
  return m ? m[0].replace(/[.,;:)\]}]+$/, "").toLowerCase() : "";
}
export const isValidDoi = (raw: string) => /^10\.\d{4,9}\/\S+$/.test(raw.trim()) && raw.trim().length <= 200;

/** The first valid ISBN and the first DOI found in a text (the first pages of a PDF, say). */
export function findIdentifiers(text: string): { isbn?: string; doi?: string } {
  const out: { isbn?: string; doi?: string } = {};
  const d = text.match(DOI_RE);
  if (d) {
    const v = cleanDoi(d[0]);
    if (isValidDoi(v)) out.doi = v;
  }
  const re = /(?:ISBN(?:-1[03])?[:\s]*)?((?:97[89][-\s]?)?\d{1,5}[-\s]?\d{1,7}[-\s]?\d{1,7}[-\s]?[\dXx])/g;
  for (const m of text.matchAll(re)) {
    if (!/ISBN/i.test(m[0]) && !/^97[89]/.test(m[1]!.replace(/[-\s]/g, ""))) continue; // bare numbers only if they look like ISBN-13
    const v = cleanIsbn(m[1]!);
    if (isValidIsbn(v)) {
      out.isbn = canonicalIsbn(v);
      break;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Turning each source's answer into candidates (pure, tested with sample answers)
// ---------------------------------------------------------------------------------------------

type J = Record<string, unknown>;
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const strs = (v: unknown, max = 20): string[] => arr(v).map(str).filter(Boolean).slice(0, max);
const yearOf = (v: unknown): number | undefined => {
  const m = String(v ?? "").match(/\b(1[0-9]{3}|20[0-9]{2}|21[0-9]{2})\b/);
  return m ? Number(m[1]) : undefined;
};
const https = (u: string | undefined) => (u && /^(https?:)?\/\//.test(u) ? u.replace(/^http:/, "https:").replace(/^\/\//, "https://") : undefined);
const stripTags = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const pagesOf = (v: unknown): number | undefined => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 1 && n <= 100000 ? Math.round(n) : undefined;
};

export function fromOpenLibrarySearch(json: unknown): MetaCandidate[] {
  return arr((json as J)?.docs).slice(0, 8).map((d) => {
    const x = d as J;
    const isbns = strs(x.isbn, 30).filter((i) => isValidIsbn(i));
    const cover = x.cover_i ? `https://covers.openlibrary.org/b/id/${str(x.cover_i)}-L.jpg` : isbns[0] ? `https://covers.openlibrary.org/b/isbn/${isbns[0]}-L.jpg` : undefined;
    return {
      source: "Open Library" as const,
      title: str(x.title),
      authors: strs(x.author_name, 12),
      year: yearOf(x.first_publish_year),
      publisher: strs(x.publisher, 1)[0],
      isbn: isbns[0] ? canonicalIsbn(isbns[0]) : undefined,
      subjects: strs(x.subject, 15),
      coverUrl: cover,
      pages: pagesOf(x.number_of_pages_median),
      language: strs(x.language, 1)[0],
      kind: "book" as const,
    };
  }).filter((c) => c.title);
}

/** Open Library's "books" answer for one ISBN: { "ISBN:123": {...} }. */
export function fromOpenLibraryIsbn(json: unknown, isbn: string): MetaCandidate[] {
  const rec = Object.values((json as J) ?? {})[0] as J | undefined;
  if (!rec || !str(rec.title)) return [];
  const cover = (rec.cover as J | undefined) ?? {};
  return [{
    source: "Open Library",
    title: [str(rec.title), str(rec.subtitle)].filter(Boolean).join(": "),
    authors: arr(rec.authors).map((a) => str((a as J).name)).filter(Boolean).slice(0, 12),
    year: yearOf(rec.publish_date),
    publisher: arr(rec.publishers).map((p) => str((p as J).name)).filter(Boolean)[0],
    isbn: canonicalIsbn(isbn),
    subjects: arr(rec.subjects).map((s) => str((s as J).name)).filter(Boolean).slice(0, 15),
    coverUrl: https(str(cover.large) || str(cover.medium)) ?? `https://covers.openlibrary.org/b/isbn/${cleanIsbn(isbn)}-L.jpg`,
    pages: pagesOf(rec.number_of_pages),
    kind: "book",
  }];
}

const CROSSREF_KIND: Record<string, LibraryKind> = {
  "journal-article": "paper", "proceedings-article": "paper", "posted-content": "paper", "book-chapter": "paper",
  book: "book", monograph: "book", "edited-book": "book", "reference-book": "book", journal: "journal", "journal-issue": "journal", dissertation: "thesis", standard: "standard",
};

function crossrefWork(w: J): MetaCandidate | null {
  const title = strs(w.title, 1)[0];
  if (!title) return null;
  const authors = arr(w.author).map((a) => [str((a as J).given), str((a as J).family)].filter(Boolean).join(" ") || str((a as J).name)).filter(Boolean).slice(0, 20);
  const dp = arr(arr((w.issued as J)?.["date-parts"])[0]);
  const isbn = strs(w.ISBN, 6).find((i) => isValidIsbn(i));
  const doi = cleanDoi(str(w.DOI));
  return {
    source: "Crossref",
    title: [title, strs(w.subtitle, 1)[0]].filter(Boolean).join(": "),
    authors,
    year: yearOf(dp[0]),
    publisher: str(w.publisher) || undefined,
    journal: strs(w["container-title"], 1)[0],
    isbn: isbn ? canonicalIsbn(isbn) : undefined,
    doi: doi && isValidDoi(doi) ? doi : undefined,
    subjects: strs(w.subject, 15),
    pages: undefined,
    language: str(w.language) || undefined,
    kind: CROSSREF_KIND[str(w.type)] ?? "paper",
    abstract: w.abstract ? stripTags(str(w.abstract)).slice(0, 3000) : undefined,
  };
}

/** Crossref: either a list ("message.items") or a single work ("message"). */
export function fromCrossref(json: unknown): MetaCandidate[] {
  const m = (json as J)?.message as J | undefined;
  if (!m) return [];
  const works = Array.isArray(m.items) ? m.items : [m];
  return works.slice(0, 8).map((w) => crossrefWork(w as J)).filter((c): c is MetaCandidate => Boolean(c));
}

export function fromGoogleBooks(json: unknown): MetaCandidate[] {
  return arr((json as J)?.items).slice(0, 8).map((it) => {
    const v = ((it as J).volumeInfo ?? {}) as J;
    const ids = arr(v.industryIdentifiers).map((i) => ({ t: str((i as J).type), v: str((i as J).identifier) }));
    const isbn = (ids.find((i) => i.t === "ISBN_13") ?? ids.find((i) => i.t === "ISBN_10"))?.v;
    const img = (v.imageLinks as J | undefined) ?? {};
    return {
      source: "Google Books" as const,
      title: [str(v.title), str(v.subtitle)].filter(Boolean).join(": "),
      authors: strs(v.authors, 12),
      year: yearOf(v.publishedDate),
      publisher: str(v.publisher) || undefined,
      isbn: isbn && isValidIsbn(isbn) ? canonicalIsbn(isbn) : undefined,
      subjects: strs(v.categories, 10),
      coverUrl: https(str(img.thumbnail) || str(img.smallThumbnail)),
      pages: pagesOf(v.pageCount),
      language: str(v.language) || undefined,
      kind: "book" as const,
      abstract: v.description ? stripTags(str(v.description)).slice(0, 3000) : undefined,
    };
  }).filter((c) => c.title);
}

const OPENALEX_KIND: Record<string, LibraryKind> = { article: "paper", preprint: "paper", review: "paper", book: "book", "book-chapter": "paper", dissertation: "thesis", standard: "standard" };

function openAlexWork(w: J): MetaCandidate | null {
  const title = str(w.title) || str(w.display_name);
  if (!title) return null;
  const doi = cleanDoi(str(w.doi));
  const loc = ((w.primary_location as J | undefined)?.source ?? {}) as J;
  return {
    source: "OpenAlex",
    title,
    authors: arr(w.authorships).map((a) => str(((a as J).author as J | undefined)?.display_name)).filter(Boolean).slice(0, 20),
    year: yearOf(w.publication_year),
    publisher: str(loc.host_organization_name) || undefined,
    journal: str(loc.display_name) || undefined,
    doi: doi && isValidDoi(doi) ? doi : undefined,
    subjects: [...arr(w.topics), ...arr(w.concepts)].map((t) => str((t as J).display_name)).filter(Boolean).slice(0, 12),
    language: str(w.language) || undefined,
    kind: OPENALEX_KIND[str(w.type)] ?? "paper",
  };
}

/** OpenAlex: a list ("results") or a single work. */
export function fromOpenAlex(json: unknown): MetaCandidate[] {
  const j = json as J;
  const works = Array.isArray(j?.results) ? (j.results as unknown[]) : j && (j.title || j.display_name) ? [j] : [];
  return works.slice(0, 8).map((w) => openAlexWork(w as J)).filter((c): c is MetaCandidate => Boolean(c));
}

// ---------------------------------------------------------------------------------------------
// Ranking and merging
// ---------------------------------------------------------------------------------------------

const tokens = (s: string) => new Set(s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((t) => t.length > 1));

/** 0 to 1: how much of the two titles' words are shared. */
export function titleSimilarity(a: string, b: string): number {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const t of A) if (B.has(t)) both++;
  return both / (A.size + B.size - both);
}

export interface LookupQuery { title?: string; authors?: string[]; isbn?: string; doi?: string }

const titleKey = (c: MetaCandidate) => `${[...tokens(c.title)].sort().join(" ")}:${c.year ?? ""}`;
/** The same work: the same DOI, the same ISBN, or the same title and year (an identifier one source lacks must not keep copies apart). */
const same = (a: MetaCandidate, b: MetaCandidate) => (a.doi && b.doi ? a.doi === b.doi : a.isbn && b.isbn ? a.isbn === b.isbn : titleKey(a) === titleKey(b));
const score = (c: MetaCandidate, q: LookupQuery) => {
  let s = q.title ? titleSimilarity(q.title, c.title) : 0;
  if (q.doi && c.doi === cleanDoi(q.doi)) s += 2;
  if (q.isbn && c.isbn === canonicalIsbn(q.isbn)) s += 2;
  if (q.authors?.length && c.authors.length) {
    const last = (n: string) => n.trim().split(/\s+/).pop()!.toLowerCase();
    const want = new Set(q.authors.map(last));
    if (c.authors.some((a) => want.has(last(a)))) s += 0.3;
  }
  if (c.coverUrl) s += 0.05;
  return s;
};

/** Merge duplicates (the same DOI, ISBN or title and year), filling gaps from each, and rank by how well they match the query. */
export function mergeCandidates(list: MetaCandidate[], q: LookupQuery): (MetaCandidate & { score: number; sources: MetaSource[] })[] {
  const merged: (MetaCandidate & { sources: MetaSource[] })[] = [];
  for (const c of list) {
    const at = merged.findIndex((h) => same(h, c));
    const have = merged[at];
    if (!have) { merged.push({ ...c, sources: [c.source] }); continue; }
    merged[at] = {
      ...have,
      authors: have.authors.length ? have.authors : c.authors,
      year: have.year ?? c.year,
      publisher: have.publisher ?? c.publisher,
      journal: have.journal ?? c.journal,
      isbn: have.isbn ?? c.isbn,
      doi: have.doi ?? c.doi,
      subjects: Array.from(new Set([...have.subjects, ...c.subjects])).slice(0, 20),
      coverUrl: have.coverUrl ?? c.coverUrl,
      pages: have.pages ?? c.pages,
      language: have.language ?? c.language,
      abstract: have.abstract ?? c.abstract,
      sources: have.sources.includes(c.source) ? have.sources : [...have.sources, c.source],
    };
  }
  return merged.map((c) => ({ ...c, score: score(c, q) })).sort((a, b) => b.score - a.score).slice(0, 10);
}

/** A match good enough to fill in the details without asking (an identifier matches, or the title is nearly the same). */
export const isConfident = (c: { score: number }) => c.score >= 0.75;

// ---------------------------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------------------------

async function getJson(url: string, ms = 9000): Promise<unknown> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { Accept: "application/json" }, credentials: "omit", referrerPolicy: "no-referrer" });
    if (!r.ok) throw new Error(String(r.status));
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

const enc = encodeURIComponent;

/** The addresses to ask for this query, with the function that reads each answer. Pure, so it can be tested. */
export function lookupRequests(q: LookupQuery): { source: MetaSource; url: string; parse: (j: unknown) => MetaCandidate[] }[] {
  const out: { source: MetaSource; url: string; parse: (j: unknown) => MetaCandidate[] }[] = [];
  const isbn = q.isbn && isValidIsbn(q.isbn) ? cleanIsbn(q.isbn) : "";
  const doi = q.doi ? cleanDoi(q.doi) : "";
  const title = (q.title ?? "").trim().slice(0, 200);
  const author = (q.authors ?? [])[0]?.trim().slice(0, 80) ?? "";
  if (isbn) {
    out.push({ source: "Open Library", url: `https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`, parse: (j) => fromOpenLibraryIsbn(j, isbn) });
    out.push({ source: "Google Books", url: `https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn}&maxResults=3`, parse: fromGoogleBooks });
    out.push({ source: "Crossref", url: `https://api.crossref.org/works?filter=isbn:${isbn}&rows=3`, parse: fromCrossref });
  }
  if (doi) {
    out.push({ source: "Crossref", url: `https://api.crossref.org/works/${enc(doi).replace(/%2F/g, "/")}`, parse: fromCrossref });
    out.push({ source: "OpenAlex", url: `https://api.openalex.org/works/doi:${doi}`, parse: fromOpenAlex });
  }
  if (title.length >= 3 && !isbn && !doi) {
    out.push({ source: "Open Library", url: `https://openlibrary.org/search.json?title=${enc(title)}${author ? `&author=${enc(author)}` : ""}&limit=6`, parse: fromOpenLibrarySearch });
    out.push({ source: "Crossref", url: `https://api.crossref.org/works?query.bibliographic=${enc(`${title} ${author}`.trim())}&rows=6&select=DOI,title,subtitle,author,issued,publisher,container-title,ISBN,subject,type,language,abstract`, parse: fromCrossref });
    out.push({ source: "Google Books", url: `https://www.googleapis.com/books/v1/volumes?q=${enc(`intitle:${title}${author ? ` inauthor:${author}` : ""}`)}&maxResults=6`, parse: fromGoogleBooks });
    out.push({ source: "OpenAlex", url: `https://api.openalex.org/works?search=${enc(`${title} ${author}`.trim())}&per-page=6`, parse: fromOpenAlex });
  }
  return out;
}

export interface LookupResult { candidates: (MetaCandidate & { score: number; sources: MetaSource[] })[]; failed: MetaSource[]; asked: number }

export async function lookupMetadata(q: LookupQuery): Promise<LookupResult> {
  const reqs = lookupRequests(q);
  const settled = await Promise.allSettled(reqs.map(async (r) => r.parse(await getJson(r.url))));
  const all: MetaCandidate[] = [];
  const failed: MetaSource[] = [];
  settled.forEach((s, i) => (s.status === "fulfilled" ? all.push(...s.value) : failed.push(reqs[i]!.source)));
  return { candidates: mergeCandidates(all, q), failed: Array.from(new Set(failed)), asked: reqs.length };
}
