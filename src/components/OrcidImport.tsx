"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import type { PublicationEntry } from "@/lib/store";
import { addWorks, alreadyListed, worksFromOrcid, type FoundWork } from "@/lib/publications-import";

/** The ORCID iD looks right: 16 characters, the last a digit or X (the server checks the checksum). */
const looksLikeOrcid = (v: string) => /^\d{4}-?\d{4}-?\d{4}-?\d{3}[\dX]$/i.test(v.trim().replace(/^https?:\/\/(www\.)?orcid\.org\//i, ""));

/**
 * "Import from ORCID": fetches the works on the teacher's ORCID record, shows them with the ones
 * already listed marked, and adds only the ticked ones to the list of publications.
 */
export function OrcidImport({ orcid, publications, onChange }: { orcid: string; publications: PublicationEntry[]; onChange: (next: PublicationEntry[]) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [found, setFound] = useState<FoundWork[] | null>(null);
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const ready = looksLikeOrcid(orcid ?? "");

  async function fetchWorks() {
    setBusy(true);
    setError("");
    setDone("");
    try {
      const works = await worksFromOrcid(orcid);
      setFound(works);
      setTicked(new Set(works.map((w, i) => (alreadyListed(w, publications) ? -1 : i)).filter((i) => i >= 0)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function add() {
    if (!found) return;
    const chosen = found.filter((_, i) => ticked.has(i));
    onChange(addWorks(publications, chosen));
    setDone(`Added ${chosen.length} publication${chosen.length === 1 ? "" : "s"}. Click Save Profile to keep them.`);
    setFound(null);
  }

  const fresh = found ? found.map((w, i) => ({ w, i, listed: alreadyListed(w, publications) })) : [];
  const newCount = fresh.filter((x) => !x.listed).length;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={fetchWorks}
          disabled={!ready || busy}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate px-3 py-1.5 text-xs font-bold text-slate disabled:opacity-50 dark:border-sky dark:text-sky"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
          {busy ? "Fetching from ORCID…" : "Import from ORCID"}
        </button>
        {!ready && <span className="text-[11px] text-muted">Add your ORCID iD under Researcher IDs (section 4) to import your publications.</span>}
      </div>
      {error && (
        <p role="alert" className="rounded-lg bg-peach-tint px-2 py-1 text-xs font-semibold text-rose dark:bg-dark-bg">
          {error}
        </p>
      )}
      {done && <p className="text-xs font-semibold text-deep-sage">{done}</p>}

      {found && (
        <div role="group" aria-label="Works on your ORCID record" className="space-y-2 rounded-lg border border-line bg-white p-3 dark:border-dark-bg dark:bg-dark-card">
          <p className="text-xs font-bold">
            {found.length === 0
              ? "Your ORCID record has no works yet. Add them at orcid.org (Works → Add → Search & link), then import again."
              : `Found ${found.length} work${found.length === 1 ? "" : "s"} on your ORCID record; ${newCount} ${newCount === 1 ? "is" : "are"} not in your list yet.`}
          </p>
          {found.length > 0 && (
            <ul className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
              {fresh.map(({ w, i, listed }) => (
                <li key={i}>
                  <label className={`flex items-start gap-2 text-xs ${listed ? "opacity-60" : "cursor-pointer"}`}>
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-clay)]"
                      checked={ticked.has(i)}
                      disabled={listed}
                      onChange={(e) =>
                        setTicked((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(i);
                          else next.delete(i);
                          return next;
                        })
                      }
                    />
                    <span>
                      <span className="font-semibold">{w.title}</span>
                      {w.authors && <span className="block text-muted">{w.authors}</span>}
                      <span className="block text-muted">
                        {[w.venue, w.year || "", w.type, w.doi ? `DOI ${w.doi}` : ""].filter(Boolean).join(", ")}
                        {listed && <span className="font-semibold text-deep-sage"> (already in your list)</span>}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            {found.length > 0 && (
              <button type="button" onClick={add} disabled={ticked.size === 0} className="rounded-lg bg-slate px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">
                Add {ticked.size} publication{ticked.size === 1 ? "" : "s"}
              </button>
            )}
            <button type="button" onClick={() => setFound(null)} className="rounded-lg px-3 py-1.5 text-xs font-bold text-muted hover:bg-mist">
              {found.length > 0 ? "Cancel" : "Close"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
