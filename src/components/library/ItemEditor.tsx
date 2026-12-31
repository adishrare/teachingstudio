"use client";

/** Library: edit one item's details, with the online matches beside the form so the cover and the details can be compared. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Search, X } from "lucide-react";
import { Cover } from "./Cover";
import { CATEGORIES, categoryName, classify } from "@/lib/library-categories";
import { KINDS, KIND_LABEL, authorsText, libraryProblems, normaliseItem, parseAuthors, type LibraryItem, type LibraryKind } from "@/lib/library";
import { coverFromFile } from "@/lib/library-files";
import { cleanDoi, isValidDoi, isValidIsbn, lookupMetadata, type LookupResult, type MetaCandidate } from "@/lib/library-metadata";

const input = "w-full rounded-lg border border-line bg-white px-3 py-2 text-sm dark:bg-dark-bg";
const label = "block text-xs font-bold text-muted";

type Cand = LookupResult["candidates"][number];

/** Put an online match's details on the item. Typed values stay unless the match has something for the field. */
export function applyCandidate(item: LibraryItem, c: MetaCandidate & { sources?: string[] }, o: { coverOnly?: boolean } = {}): LibraryItem {
  // The cover stays a web address (the page may show pictures from any https site, but may only fetch from the listed ones).
  const coverUrl = c.coverUrl || item.coverUrl;
  if (o.coverOnly) return { ...item, coverUrl };
  return {
    ...item,
    title: c.title || item.title,
    authors: c.authors.length ? c.authors : item.authors,
    year: c.year ?? item.year,
    publisher: c.publisher ?? item.publisher,
    journal: c.journal ?? item.journal,
    isbn: c.isbn ?? item.isbn,
    doi: c.doi ?? item.doi,
    pages: c.pages ?? item.pages,
    language: c.language ?? item.language,
    kind: c.kind ?? item.kind,
    abstract: c.abstract ?? item.abstract,
    subjects: c.subjects.length ? c.subjects : item.subjects,
    source: (c.sources ?? [c.source]).join(", "),
    coverUrl,
  };
}

export function ItemEditor({ item, onSave, onClose }: { item: LibraryItem; onSave: (i: LibraryItem) => Promise<void>; onClose: () => void }) {
  const [draft, setDraft] = useState<LibraryItem>(item);
  const [authorsInput, setAuthorsInput] = useState(authorsText(item.authors));
  const [tagsInput, setTagsInput] = useState(item.tags.join(", "));
  const [yearInput, setYearInput] = useState(item.year ? String(item.year) : "");
  const [pagesInput, setPagesInput] = useState(item.pages ? String(item.pages) : "");
  const [q, setQ] = useState({ title: item.title, author: item.authors[0] ?? "", isbn: item.isbn, doi: item.doi });
  const [searching, setSearching] = useState(false);
  const [result, setResult] = useState<LookupResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    first.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const set = (patch: Partial<LibraryItem>) => setDraft((d) => ({ ...d, ...patch }));
  const current = useMemo(() => {
    const y = yearInput.trim() ? Number(yearInput) : null;
    const p = pagesInput.trim() ? Number(pagesInput) : null;
    return { ...draft, authors: parseAuthors(authorsInput), tags: tagsInput.split(",").map((t) => t.trim()).filter(Boolean), year: y, pages: p };
  }, [draft, authorsInput, tagsInput, yearInput, pagesInput]);
  const problems = libraryProblems(current);
  const auto = classify(current);
  const canSearch = q.title.trim().length >= 3 || isValidIsbn(q.isbn) || isValidDoi(cleanDoi(q.doi) || q.doi);

  async function search() {
    setSearching(true);
    setError("");
    setResult(null);
    try {
      setResult(await lookupMetadata({ title: q.title, authors: q.author ? [q.author] : [], isbn: q.isbn, doi: q.doi }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSearching(false);
    }
  }

  function use(c: Cand, coverOnly = false) {
    const next = applyCandidate(current, c, { coverOnly });
    setDraft(next);
    if (!coverOnly) {
      setAuthorsInput(authorsText(next.authors));
      setYearInput(next.year ? String(next.year) : "");
      setPagesInput(next.pages ? String(next.pages) : "");
    }
  }

  async function save() {
    if (problems.length) return;
    setBusy(true);
    setError("");
    try {
      await onSave(normaliseItem(current));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label="Edit details" data-testid="item-editor">
      <div className="w-full max-w-6xl rounded-2xl bg-mist p-4 shadow-xl dark:bg-dark-bg sm:p-5">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-lg font-black">Details of this {KIND_LABEL[current.kind].toLowerCase()}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-2 hover:bg-white dark:hover:bg-dark-card"><X className="h-5 w-5" /></button>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          {/* Window 1: the details */}
          <section className="space-y-3 rounded-xl border border-line bg-white p-4 dark:bg-dark-card" aria-label="Your details">
            <div className="flex gap-3">
              <div className="w-24 shrink-0"><Cover title={current.title || "Untitled"} coverUrl={current.coverUrl} kind={current.kind} /></div>
              <div className="min-w-0 flex-1 space-y-2">
                <label className={label}>Title (required)
                  <input ref={first} className={input} value={draft.title} onChange={(e) => { set({ title: e.target.value }); setQ((x) => ({ ...x, title: e.target.value })); }} data-testid="f-title" />
                </label>
                <label className={label}>Authors (required). Separate people with a semicolon.
                  <input className={input} value={authorsInput} onChange={(e) => { setAuthorsInput(e.target.value); setQ((x) => ({ ...x, author: parseAuthors(e.target.value)[0] ?? "" })); }} data-testid="f-authors" />
                </label>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className={label}>Type (required)
                <select className={input} value={draft.kind} onChange={(e) => set({ kind: e.target.value as LibraryKind })} data-testid="f-kind">
                  {KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                </select>
              </label>
              <label className={label}>Year
                <input className={input} inputMode="numeric" value={yearInput} onChange={(e) => setYearInput(e.target.value.replace(/\D/g, "").slice(0, 4))} data-testid="f-year" />
              </label>
              <label className={label}>ISBN
                <input className={input} value={draft.isbn} onChange={(e) => { set({ isbn: e.target.value }); setQ((x) => ({ ...x, isbn: e.target.value })); }} data-testid="f-isbn" />
              </label>
              <label className={label}>DOI
                <input className={input} value={draft.doi} onChange={(e) => { set({ doi: e.target.value }); setQ((x) => ({ ...x, doi: e.target.value })); }} data-testid="f-doi" />
              </label>
              <label className={label}>Publisher
                <input className={input} value={draft.publisher} onChange={(e) => set({ publisher: e.target.value })} />
              </label>
              <label className={label}>Journal or series
                <input className={input} value={draft.journal} onChange={(e) => set({ journal: e.target.value })} />
              </label>
              <label className={label}>Edition
                <input className={input} value={draft.edition} onChange={(e) => set({ edition: e.target.value })} />
              </label>
              <label className={label}>Language
                <input className={input} value={draft.language} onChange={(e) => set({ language: e.target.value })} />
              </label>
              <label className={label}>Pages
                <input className={input} inputMode="numeric" value={pagesInput} onChange={(e) => setPagesInput(e.target.value.replace(/\D/g, "").slice(0, 6))} />
              </label>
              <label className={label}>Category
                <select className={input} value={draft.categoryManual ? draft.category : "auto"} onChange={(e) => (e.target.value === "auto" ? set({ categoryManual: false }) : set({ categoryManual: true, category: e.target.value }))} data-testid="f-category">
                  <option value="auto">Automatic: {auto.name}</option>
                  {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  <option value="other">Other</option>
                </select>
              </label>
            </div>
            <label className={label}>Tags (separate with commas)
              <input className={input} value={tagsInput} onChange={(e) => setTagsInput(e.target.value)} />
            </label>
            <label className={label}>Summary
              <textarea className={`${input} min-h-20`} value={draft.abstract} onChange={(e) => set({ abstract: e.target.value })} />
            </label>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="cursor-pointer rounded-lg border border-line px-3 py-1.5 font-bold hover:bg-mist">
                Choose cover from this device
                <input type="file" accept="image/*" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { const url = await coverFromFile(f); if (url) set({ coverUrl: url }); } e.target.value = ""; }} />
              </label>
              {draft.coverUrl && <button type="button" onClick={() => set({ coverUrl: "" })} className="rounded-lg border border-line px-3 py-1.5 font-bold hover:bg-mist">Remove cover</button>}
              {draft.source && <span className="text-muted">Details from {draft.source}</span>}
            </div>
            {problems.length > 0 && <ul className="list-disc space-y-0.5 pl-5 text-xs font-semibold text-rose" data-testid="problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
            {error && <p role="alert" className="text-sm font-semibold text-rose">{error}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={onClose} className="rounded-xl border border-line px-4 py-2 text-sm font-bold">Cancel</button>
              <button type="button" onClick={save} disabled={busy || problems.length > 0} className="rounded-xl bg-slate px-5 py-2 text-sm font-black text-white disabled:opacity-40" data-testid="f-save">{busy ? "Saving…" : "Save details"}</button>
            </div>
          </section>

          {/* Window 2: the online matches, side by side with the details */}
          <section className="space-y-3 rounded-xl border border-line bg-white p-4 dark:bg-dark-card" aria-label="Find details online">
            <h3 className="text-base font-black">Find details and cover online</h3>
            <p className="text-xs text-muted">Searches Open Library, Crossref, Google Books and OpenAlex with only the title, author, ISBN or DOI below. Fill in the title first.</p>
            <div className="grid grid-cols-2 gap-2">
              <label className={`${label} col-span-2`}>Title<input className={input} value={q.title} onChange={(e) => setQ({ ...q, title: e.target.value })} data-testid="q-title" /></label>
              <label className={label}>Author<input className={input} value={q.author} onChange={(e) => setQ({ ...q, author: e.target.value })} /></label>
              <label className={label}>ISBN or DOI<input className={input} value={q.isbn || q.doi} onChange={(e) => (/^10\./.test(e.target.value.trim()) ? setQ({ ...q, doi: e.target.value, isbn: "" }) : setQ({ ...q, isbn: e.target.value, doi: "" }))} /></label>
            </div>
            <button type="button" onClick={search} disabled={!canSearch || searching} className="inline-flex items-center gap-2 rounded-xl bg-slate px-4 py-2 text-sm font-black text-white disabled:opacity-40" data-testid="q-search">
              {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} Search online
            </button>
            {result && result.failed.length > 0 && <p className="text-xs text-muted">Could not reach: {result.failed.join(", ")}. The others answered.</p>}
            {result && result.candidates.length === 0 && <p className="text-sm text-muted" data-testid="no-match">No match found. Check the title or add the ISBN or DOI, or fill in the details yourself.</p>}
            <ul className="max-h-[32rem] space-y-2 overflow-y-auto pr-1" data-testid="candidates">
              {result?.candidates.map((c, i) => (
                <li key={i} className="flex gap-3 rounded-xl border border-line p-2.5" data-testid="candidate">
                  <div className="w-16 shrink-0"><Cover title={c.title} coverUrl={c.coverUrl} kind={c.kind ?? "book"} /></div>
                  <div className="min-w-0 flex-1 text-xs">
                    <p className="text-sm font-black leading-snug">{c.title}</p>
                    <p className="text-muted">{c.authors.slice(0, 4).join("; ") || "Author not listed"}</p>
                    <p className="text-muted">{[c.year, c.publisher ?? c.journal, c.isbn && `ISBN ${c.isbn}`, c.doi && `DOI ${c.doi}`].filter(Boolean).join(" · ")}</p>
                    <p className="mt-0.5 text-[11px] font-semibold text-slate">{c.sources.join(", ")}</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <button type="button" disabled={busy} onClick={() => use(c)} className="rounded-lg bg-slate px-3 py-1 font-black text-white disabled:opacity-40">Use these details</button>
                      {c.coverUrl && <button type="button" disabled={busy} onClick={() => use(c, true)} className="rounded-lg border border-line px-3 py-1 font-bold disabled:opacity-40">Use this cover only</button>}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-muted">Category: {categoryName(draft.categoryManual ? draft.category : auto.id)}{draft.categoryManual ? " (chosen by you)" : " (found automatically)"}</p>
          </section>
        </div>
      </div>
    </div>
  );
}
