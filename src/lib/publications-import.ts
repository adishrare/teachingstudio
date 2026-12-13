/**
 * Importing a teacher's publications from their ORCID record (Profile → List of Publications).
 *
 * The "publications" Edge Function fetches the ORCID record and completes it from Crossref; here the
 * found works are matched against the publications already listed (by DOI, else by title), so only
 * new ones are offered, and the chosen ones are added without changing the rest.
 */
import type { PublicationEntry } from "./store";
import { getSupabaseClient } from "./supabase";

export type FoundWork = PublicationEntry;

/** "10.1364/oe.1" from a DOI written as a link or with a "doi:" prefix; "" if none. */
export function doiKey(v: string | undefined): string {
  return String(v ?? "")
    .trim()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "")
    .toLowerCase();
}

/** A title reduced to letters and digits, so "Valley-Hall  edge states." matches "valley hall edge states". */
export function titleKey(v: string | undefined): string {
  return String(v ?? "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

/** Whether a found work is already in the list (same DOI, or same title). */
export function alreadyListed(work: FoundWork, existing: PublicationEntry[]): boolean {
  const d = doiKey(work.doi);
  const t = titleKey(work.title);
  return existing.some((p) => (d && doiKey(p.doi) === d) || (t.length > 0 && titleKey(p.title) === t));
}

/** The list with the chosen works added (none twice), newest first; existing entries are kept as they are. */
export function addWorks(existing: PublicationEntry[], chosen: FoundWork[]): PublicationEntry[] {
  const out = [...existing];
  for (const w of chosen) {
    if (alreadyListed(w, out)) continue;
    out.push({
      title: w.title,
      year: w.year,
      ...(w.authors ? { authors: w.authors } : {}),
      ...(w.venue ? { venue: w.venue } : {}),
      ...(w.doi ? { doi: w.doi } : {}),
      ...(w.type ? { type: w.type } : {}),
    });
  }
  return out.sort((a, b) => (b.year || 0) - (a.year || 0));
}

/** Fetch the works on an ORCID record through the "publications" function. */
export async function worksFromOrcid(orcid: string): Promise<FoundWork[]> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("Importing from ORCID works when you are signed in to Wingfold Edu online.");
  const { data, error } = await sb.functions.invoke("publications", { body: { task: "orcid", orcid } });
  if (error) {
    let detail = error.message;
    let missing = false;
    try {
      const ctx = (error as { context?: Response }).context;
      const j = ctx && typeof ctx.json === "function" ? await ctx.json() : null;
      if (j?.detail) detail = j.detail;
      // A 404 from Supabase itself (no "ok" field) means the function is not deployed.
      missing = ctx?.status === 404 && j?.ok === undefined;
    } catch {
      /* keep the message */
    }
    if (missing || /Failed to send a request/i.test(detail)) detail = "ORCID import is not set up yet: the \"publications\" function needs to be deployed in Supabase.";
    throw new Error(detail);
  }
  const works = (data as { works?: FoundWork[] })?.works;
  return Array.isArray(works) ? works : [];
}
