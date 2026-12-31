"use client";

/** Library: add one file or many. Choose or drop PDF and EPUB files, check the details, find them online, then import. */
import { useRef, useState } from "react";
import { CheckCircle2, FileText, Loader2, Search, Upload, X } from "lucide-react";
import { applyCandidate } from "./ItemEditor";
import { authorsText, emptyItem, findDuplicate, libraryProblems, normaliseItem, parseAuthors, KINDS, KIND_LABEL, type LibraryItem, type LibraryKind, type LibraryStore } from "@/lib/library";
import { fileTypeOf, MAX_FILE_BYTES, readFileDetails, storeLibraryFile } from "@/lib/library-files";
import { isConfident, lookupMetadata } from "@/lib/library-metadata";
import { Cover } from "./Cover";

type State = "reading" | "ready" | "searching" | "uploading" | "done" | "failed";
interface Row { key: string; file: File; item: LibraryItem; state: State; note: string; progress: number; found: boolean; /** The person chose to add it although it looks like a copy. */ keep: boolean }

const small = "rounded-lg border border-line bg-white px-2 py-1.5 text-sm dark:bg-dark-bg";

export function ImportDialog({ store, existing, onClose, onAdded }: { store: LibraryStore; existing: LibraryItem[]; onClose: () => void; onAdded: (items: LibraryItem[]) => void }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // Rows change while slow work runs, so each update is made on the latest list.
  const patch = (key: string, p: Partial<Row> | ((r: Row) => Partial<Row>)) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...(typeof p === "function" ? p(r) : p) } : r)));

  async function add(files: File[]) {
    setMessage("");
    const accepted: File[] = [];
    const skipped: string[] = [];
    for (const f of files) {
      if (!fileTypeOf(f)) skipped.push(`${f.name} (only PDF and EPUB)`);
      else if (f.size > MAX_FILE_BYTES) skipped.push(`${f.name} (over 200 MB)`);
      else accepted.push(f);
    }
    if (skipped.length) setMessage(`Not added: ${skipped.join(", ")}.`);
    const fresh: Row[] = accepted.map((file) => {
      const type = fileTypeOf(file)!;
      return { key: crypto.randomUUID(), file, item: emptyItem({ name: file.name, size: file.size, type, path: "" }), state: "reading", note: "Reading the file…", progress: 0, found: false, keep: false };
    });
    setRows((rs) => [...rs, ...fresh]);
    // Read one at a time so a big batch does not freeze the page.
    for (const r of fresh) {
      const d = await readFileDetails(r.file);
      patch(r.key, (cur) => ({
        state: "ready",
        note: d.title || d.authors.length || d.isbn || d.doi ? "Details found inside the file." : "No details inside the file. Fill them in.",
        item: {
          ...cur.item,
          title: d.title || cur.item.title,
          authors: d.authors.length ? d.authors : cur.item.authors,
          isbn: d.isbn ?? "",
          doi: d.doi ?? "",
          year: d.year ?? null,
          publisher: d.publisher ?? "",
          language: d.language ?? "",
          pages: d.pages ?? null,
          subjects: d.subjects,
          coverUrl: d.cover ?? "",
          kind: d.kind ?? cur.item.kind,
        },
      }));
    }
  }

  const edit = (key: string, p: Partial<LibraryItem>) => patch(key, (r) => ({ item: { ...r.item, ...p } }));

  async function findAll() {
    setBusy(true);
    const todo = rows.filter((r) => r.state === "ready" || r.state === "failed");
    for (const r of todo) {
      patch(r.key, { state: "searching", note: "Searching online…" });
      try {
        const res = await lookupMetadata({ title: r.item.title, authors: r.item.authors.slice(0, 1), isbn: r.item.isbn, doi: r.item.doi });
        const best = res.candidates[0];
        if (best && isConfident(best)) {
          const next = applyCandidate(r.item, best);
          patch(r.key, { state: "ready", item: { ...next, coverUrl: r.item.coverUrl && !best.coverUrl ? r.item.coverUrl : next.coverUrl }, found: true, note: `Matched on ${best.sources.join(", ")}.` });
        } else {
          patch(r.key, { state: "ready", note: best ? "Only a weak match. Check this one by hand." : "No match online. Fill in the details." });
        }
      } catch {
        patch(r.key, { state: "ready", note: "Could not search online just now." });
      }
    }
    setBusy(false);
  }

  async function importAll() {
    setBusy(true);
    const added: LibraryItem[] = [];
    for (const r of rows) {
      if (r.state === "done" || libraryProblems(r.item).length || (dupOf(r) && !r.keep)) continue;
      patch(r.key, { state: "uploading", note: "Saving to your Google Drive…", progress: 0 });
      try {
        const path = await storeLibraryFile(r.file, store.local, (f) => patch(r.key, { progress: f }));
        const saved = await store.create(normaliseItem({ ...r.item, filePath: path }));
        added.push(saved);
        patch(r.key, { state: "done", note: "Added to your library.", progress: 1 });
      } catch (e) {
        patch(r.key, { state: "failed", note: e instanceof Error ? e.message : "Could not add this file." });
      }
    }
    setBusy(false);
    if (added.length) onAdded(added);
  }

  // A copy of something on the shelf, or of an earlier row in this batch.
  function dupOf(r: Row): LibraryItem | undefined {
    const earlier = rows.slice(0, rows.indexOf(r)).filter((x) => x.state !== "done").map((x) => x.item);
    return findDuplicate([...existing, ...earlier], r.item);
  }
  const waiting = rows.filter((r) => r.state !== "done");
  const skipped = waiting.filter((r) => dupOf(r) && !r.keep).length;
  const incomplete = waiting.filter((r) => libraryProblems(r.item).length > 0 && !(dupOf(r) && !r.keep)).length;
  const ready = waiting.length - incomplete - skipped;
  const doneCount = rows.filter((r) => r.state === "done").length;
  const failedCount = rows.filter((r) => r.state === "failed").length;
  const canImport = !busy && ready > 0 && rows.every((r) => r.state !== "reading");
  const setAllKinds = (kind: LibraryKind) => setRows((rs) => rs.map((r) => (r.state === "done" ? r : { ...r, item: { ...r.item, kind } })));

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label="Add to library" data-testid="import-dialog">
      <div className="w-full max-w-4xl rounded-2xl bg-mist p-4 shadow-xl dark:bg-dark-bg sm:p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-black">Add books and papers</h2>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="rounded-lg p-2 hover:bg-white disabled:opacity-40 dark:hover:bg-dark-card"><X className="h-5 w-5" /></button>
        </div>
        <div
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); void add(Array.from(e.dataTransfer.files)); }}
          className={`flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed p-6 text-center ${over ? "border-slate bg-white" : "border-line bg-white/60 dark:bg-dark-card"}`}
        >
          <Upload className="h-7 w-7 text-slate dark:text-sky" aria-hidden />
          <p className="text-sm font-bold">Drop PDF or EPUB files here. One file or a whole folder's worth.</p>
          <button type="button" onClick={() => input.current?.click()} className="rounded-xl bg-slate px-4 py-2 text-sm font-black text-white" data-testid="choose-files">Choose files</button>
          <input ref={input} type="file" multiple accept=".pdf,.epub,application/pdf,application/epub+zip" className="sr-only" data-testid="file-input" onChange={(e) => { void add(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
        </div>
        {message && <p role="status" className="mt-2 text-sm font-semibold text-rose">{message}</p>}

        {rows.length > 0 && (
          <>
            <ul className="mt-4 space-y-3" data-testid="import-rows">
              {rows.map((r) => {
                const problems = libraryProblems(r.item);
                const locked = r.state === "done" || r.state === "uploading";
                return (
                  <li key={r.key} className="flex gap-3 rounded-xl border border-line bg-white p-3 dark:bg-dark-card" data-testid="import-row">
                    <div className="w-14 shrink-0"><Cover title={r.item.title || r.file.name} coverUrl={r.item.coverUrl} kind={r.item.kind} /></div>
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex items-center gap-2 text-xs text-muted">
                        <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden /><span className="truncate">{r.file.name}</span>
                        <span className="shrink-0">{(r.file.size / 1048576).toFixed(1)} MB</span>
                      </div>
                      <div className="grid gap-2 sm:grid-cols-[1fr_1fr]">
                        <input aria-label="Title" placeholder="Title" disabled={locked} className={small} value={r.item.title} onChange={(e) => edit(r.key, { title: e.target.value })} data-testid="row-title" />
                        <input aria-label="Authors" placeholder="Authors, separated by semicolons" disabled={locked} className={small} defaultValue={authorsText(r.item.authors)} key={`${r.key}-${authorsText(r.item.authors)}`} onBlur={(e) => edit(r.key, { authors: parseAuthors(e.target.value) })} data-testid="row-authors" />
                        <input aria-label="ISBN" placeholder="ISBN" disabled={locked} className={small} value={r.item.isbn} onChange={(e) => edit(r.key, { isbn: e.target.value })} />
                        <input aria-label="DOI" placeholder="DOI" disabled={locked} className={small} value={r.item.doi} onChange={(e) => edit(r.key, { doi: e.target.value })} />
                        <select aria-label="Type" disabled={locked} className={small} value={r.item.kind} onChange={(e) => edit(r.key, { kind: e.target.value as LibraryKind })}>
                          {KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                        </select>
                      </div>
                      <p className="flex items-center gap-1.5 text-xs" role="status">
                        {(r.state === "reading" || r.state === "searching" || r.state === "uploading") && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
                        {r.state === "done" && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden />}
                        <span className={r.state === "failed" ? "font-semibold text-rose" : "text-muted"}>{r.note}{r.state === "uploading" ? ` ${Math.round(r.progress * 100)}%` : ""}</span>
                      </p>
                      {r.state === "ready" && problems.length > 0 && <p className="text-xs font-semibold text-rose">{problems[0]}</p>}
                      {r.state !== "done" && dupOf(r) && (
                        <p className="flex flex-wrap items-center gap-2 text-xs font-semibold text-amber-800" data-testid="dup-note">
                          Looks like “{dupOf(r)!.title}”, which is already in your library{r.keep ? "" : " and will be skipped"}.
                          <label className="inline-flex items-center gap-1 font-bold"><input type="checkbox" checked={r.keep} onChange={(e) => patch(r.key, { keep: e.target.checked })} /> Add it anyway</label>
                        </p>
                      )}
                    </div>
                    {!locked && <button type="button" aria-label={`Remove ${r.file.name}`} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} className="h-8 rounded-lg p-1.5 hover:bg-mist"><X className="h-4 w-4" /></button>}
                  </li>
                );
              })}
            </ul>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted" data-testid="import-summary">
                {doneCount > 0 && `${doneCount} added. `}{failedCount > 0 && `${failedCount} failed, press the add button to try again. `}{skipped > 0 && `${skipped} skipped as copies. `}
                {incomplete > 0 ? `${incomplete} still need a title or an author.` : ready > 0 ? "All details are filled in." : ""} The online search sends only titles, authors, ISBNs and DOIs.
              </p>
              <div className="flex gap-2">
                <select aria-label="Set the type of every file" value="" onChange={(e) => e.target.value && setAllKinds(e.target.value as LibraryKind)} disabled={busy} className="rounded-xl border border-line bg-white px-3 py-2 text-sm font-bold dark:bg-dark-card">
                  <option value="">Set type for all…</option>
                  {KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                </select>
                <button type="button" onClick={findAll} disabled={busy || rows.every((r) => r.state === "done" || r.state === "reading")} className="inline-flex items-center gap-2 rounded-xl border border-line bg-white px-4 py-2 text-sm font-bold disabled:opacity-40 dark:bg-dark-card" data-testid="find-all">
                  <Search className="h-4 w-4" aria-hidden /> Find details online for all
                </button>
                <button type="button" onClick={importAll} disabled={!canImport} className="rounded-xl bg-slate px-5 py-2 text-sm font-black text-white disabled:opacity-40" data-testid="import-all">
                  {busy ? "Working…" : failedCount > 0 && ready === failedCount ? `Try ${ready} again` : `Add ${ready} to library`}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
