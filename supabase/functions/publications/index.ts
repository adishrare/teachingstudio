// Wingfold Edu — Edge Function "publications": a teacher's list of publications from their ORCID record.
//
// One self-contained file, so it can be pasted into the Supabase dashboard editor. No secrets: the
// ORCID public API and Crossref are free and need no key. (Browsers cannot call ORCID directly, so the
// server fetches it.)
//
// Task (any signed-in teacher):
//   orcid  { orcid } → { ok, works: [{ title, authors, venue, year, doi, type }] }
//          Works come from pub.orcid.org; for works with a DOI, authors, journal and year are completed
//          from Crossref; for the rest, authors come from ORCID's full work records.

declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Promise<Response>): void };

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const ORCID_API = "https://pub.orcid.org/v3.0";
const UA = "WingfoldEdu/1.0 (https://teachingstudio.vercel.app; publications import)";
const MAX_WORKS = 300;

export interface Work {
  title: string;
  authors?: string;
  venue?: string;
  year: number;
  doi?: string;
  type?: string;
  /** ORCID's id of the work, to fetch its full record (authors). */
  putCode?: number;
}

/**
 * The 16-character ORCID iD from what a teacher typed ("0000-0002-1825-0097", the orcid.org link,
 * or without dashes), or "" when it is not a valid iD (its last character is a checksum).
 */
export function normaliseOrcid(input: string): string {
  const raw = String(input ?? "")
    .trim()
    .replace(/^https?:\/\/(www\.)?orcid\.org\//i, "")
    .replace(/[\s-]/g, "")
    .toUpperCase();
  if (!/^\d{15}[\dX]$/.test(raw)) return "";
  let total = 0;
  for (const ch of raw.slice(0, 15)) total = (total + Number(ch)) * 2;
  const check = (12 - (total % 11)) % 11;
  if (raw[15] !== (check === 10 ? "X" : String(check))) return "";
  return raw.replace(/(.{4})(?=.)/g, "$1-");
}

/** "10.1364/OE.1" from a DOI written as a link or with a "doi:" prefix, in lower case; "" if none. */
export function cleanDoi(v: string | undefined | null): string {
  const d = String(v ?? "")
    .trim()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "")
    .toLowerCase();
  return /^10\.\d{4,9}\/\S+$/.test(d) ? d : "";
}

const TYPE_LABEL: Record<string, string> = {
  "journal-article": "Journal article",
  "conference-paper": "Conference paper",
  "conference-proceedings": "Conference paper",
  "proceedings-article": "Conference paper",
  "book-chapter": "Book chapter",
  book: "Book",
  "edited-book": "Book",
  "monograph": "Book",
  patent: "Patent",
  preprint: "Preprint",
  "posted-content": "Preprint",
  dissertation: "Thesis",
  "dissertation-thesis": "Thesis",
  report: "Report",
  review: "Review",
};
export const typeLabel = (t: string | undefined) => (t ? (TYPE_LABEL[t.toLowerCase()] ?? "") : "");

/** One work per ORCID group (a group holds the same work from several sources), from GET /works. */
export function parseOrcidWorks(data: unknown): Work[] {
  const groups = (data as { group?: unknown[] })?.group ?? [];
  const out: Work[] = [];
  for (const g of Array.isArray(groups) ? groups : []) {
    const grp = g as { "work-summary"?: Record<string, unknown>[]; "external-ids"?: { "external-id"?: Record<string, unknown>[] } };
    const s = grp["work-summary"]?.[0];
    if (!s) continue;
    const title = String((s.title as { title?: { value?: string } })?.title?.value ?? "").trim();
    if (!title) continue;
    const ids = [...(grp["external-ids"]?.["external-id"] ?? []), ...(((s["external-ids"] as { "external-id"?: Record<string, unknown>[] })?.["external-id"]) ?? [])];
    const doiId = ids.find((x) => String(x["external-id-type"]).toLowerCase() === "doi");
    const doi = cleanDoi(String(doiId?.["external-id-value"] ?? (doiId?.["external-id-normalized"] as { value?: string })?.value ?? ""));
    const year = Number((s["publication-date"] as { year?: { value?: string } })?.year?.value ?? 0) || 0;
    const venue = String((s["journal-title"] as { value?: string })?.value ?? "").trim();
    out.push({
      title,
      year,
      ...(venue ? { venue } : {}),
      ...(doi ? { doi } : {}),
      ...(typeLabel(String(s.type ?? "")) ? { type: typeLabel(String(s.type ?? "")) } : {}),
      ...(typeof s["put-code"] === "number" ? { putCode: s["put-code"] as number } : {}),
    });
  }
  return out.slice(0, MAX_WORKS);
}

/** "A. Sen, B. Roy, …" from a list of names; long lists end with "et al." after 10 names. */
export function joinAuthors(names: string[]): string {
  const n = names.map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean);
  return n.length > 10 ? `${n.slice(0, 10).join(", ")}, et al.` : n.join(", ");
}

/** Authors, journal, year and type from a Crossref /works/{doi} answer. */
export function fromCrossref(data: unknown): Partial<Work> {
  const m = (data as { message?: Record<string, unknown> })?.message;
  if (!m) return {};
  const authors = Array.isArray(m.author)
    ? joinAuthors((m.author as { given?: string; family?: string; name?: string }[]).map((a) => a.name ?? [a.given, a.family].filter(Boolean).join(" ")))
    : "";
  const venue = String((Array.isArray(m["container-title"]) ? m["container-title"][0] : "") ?? "").trim();
  const parts = ((m.issued as { "date-parts"?: number[][] })?.["date-parts"] ?? [])[0] ?? [];
  const year = Number(parts[0]) || 0;
  const type = typeLabel(String(m.type ?? ""));
  return { ...(authors ? { authors } : {}), ...(venue ? { venue } : {}), ...(year ? { year } : {}), ...(type ? { type } : {}) };
}

/** Authors of each work from ORCID's bulk GET /works/{put-codes} answer, keyed by put-code. */
export function authorsFromOrcidBulk(data: unknown): Map<number, string> {
  const out = new Map<number, string>();
  for (const b of ((data as { bulk?: unknown[] })?.bulk ?? []) as { work?: Record<string, unknown> }[]) {
    const w = b.work;
    if (!w || typeof w["put-code"] !== "number") continue;
    const list = ((w.contributors as { contributor?: { "credit-name"?: { value?: string } }[] })?.contributor ?? [])
      .map((c) => c["credit-name"]?.value ?? "")
      .filter(Boolean);
    if (list.length) out.set(w["put-code"] as number, joinAuthors(list));
  }
  return out;
}

async function getJson(url: string, accept = "application/json"): Promise<unknown | null> {
  try {
    const r = await fetch(url, { headers: { Accept: accept, "User-Agent": UA } });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

/** Run jobs a few at a time (Crossref asks for polite use). */
async function pool<T>(items: T[], size: number, job: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) await job(items[i++] as T);
  }));
}

export async function worksForOrcid(orcid: string): Promise<{ ok: true; works: Work[] } | { ok: false; error: string; detail: string; status: number }> {
  const r = await fetch(`${ORCID_API}/${orcid}/works`, { headers: { Accept: "application/json", "User-Agent": UA } });
  if (r.status === 404) return { ok: false, error: "not_found", detail: "No ORCID record has this iD. Check the iD on your Profile.", status: 404 };
  if (!r.ok) return { ok: false, error: "orcid_failed", detail: `ORCID did not answer (${r.status}). Try again in a few minutes.`, status: 502 };
  const works = parseOrcidWorks(await r.json());

  // Complete works that have a DOI from Crossref.
  await pool(works.filter((w) => w.doi), 6, async (w) => {
    const c = await getJson(`https://api.crossref.org/works/${encodeURIComponent(w.doi!).replace(/%2F/gi, "/")}`);
    if (c) Object.assign(w, fromCrossref(c), { title: w.title });
  });
  // Authors for the rest from ORCID's full records, 100 at a time.
  const rest = works.filter((w) => !w.authors && w.putCode);
  for (let i = 0; i < rest.length; i += 100) {
    const codes = rest.slice(i, i + 100).map((w) => w.putCode).join(",");
    const bulk = await getJson(`${ORCID_API}/${orcid}/works/${codes}`);
    const map = authorsFromOrcidBulk(bulk);
    for (const w of rest.slice(i, i + 100)) if (map.has(w.putCode!)) w.authors = map.get(w.putCode!);
  }
  return { ok: true, works: works.map(({ putCode: _p, ...w }) => w).sort((a, b) => b.year - a.year) };
}

async function signedIn(auth: string): Promise<boolean> {
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  if (!auth.startsWith("Bearer ") || !url || !anon) return false;
  const r = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: auth } });
  return r.ok;
}

async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  if (!(await signedIn(req.headers.get("Authorization") ?? ""))) return json({ ok: false, error: "unauthorised" }, 401);
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "bad_request" }, 400);
  }
  if (body.task !== "orcid") return json({ ok: false, error: "bad_request" }, 400);
  const orcid = normaliseOrcid(String(body.orcid ?? ""));
  if (!orcid) return json({ ok: false, error: "bad_orcid", detail: "This is not a valid ORCID iD. It looks like 0000-0002-1825-0097." }, 400);
  try {
    const r = await worksForOrcid(orcid);
    return r.ok ? json(r) : json({ ok: false, error: r.error, detail: r.detail }, r.status);
  } catch (e) {
    return json({ ok: false, error: "orcid_failed", detail: (e instanceof Error ? e.message : String(e)).slice(0, 300) }, 502);
  }
}

if (typeof Deno !== "undefined") Deno.serve(handler);
