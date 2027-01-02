"use client";

/** The Library: shelf of covers or a list, with search, filters and a details window beside it. */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { BookOpen, Check, Download, LayoutGrid, List, Loader2, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { Cover } from "./Cover";
import { ItemEditor } from "./ItemEditor";
import { ImportDialog } from "./ImportDialog";
import { CategoryNamesDialog } from "./CategoryNamesDialog";
import { MAJOR_LABEL, allCategories, categoryFor, categoryName, isCategoryInUse, isTopicId, majorOf, paperTerms, rememberTopic, setCategoryPrefs, termFrequency, topicId, type CategoryPrefs, type Major } from "@/lib/library-categories";
import { getCategoryNameStore } from "@/lib/library-category-names";
import { KINDS, KIND_LABEL, filterItems, getLibraryStore, normaliseItem, type LibraryItem, type LibraryKind, type LibrarySort } from "@/lib/library";
import { EXPORT_FORMATS, exportFileName, exportItems, type ExportFormat } from "@/lib/library-export";
import { libraryFileBlob } from "@/lib/library-files";
import { connectDrive, driveStatus, driveTrash, type DriveStatus } from "@/lib/google-drive";

const sel = "rounded-lg border border-line bg-white px-3 py-2 text-sm font-semibold dark:bg-dark-card";

export function LibraryApp({ email }: { email: string }) {
  const store = useMemo(() => getLibraryStore(), []);
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<LibraryKind | "all">("all");
  const [category, setCategory] = useState("all");
  const [major, setMajor] = useState<Major | "all">("all");
  const [sort, setSort] = useState<LibrarySort>("added");
  const [view, setView] = useState<"covers" | "list">("covers");
  const [selected, setSelected] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [format, setFormat] = useState<ExportFormat>("bibtex");
  const [editing, setEditing] = useState<LibraryItem | null>(null);
  const [importing, setImporting] = useState(false);
  const [removing, setRemoving] = useState<LibraryItem | null>(null);
  const [drive, setDrive] = useState<DriveStatus | null>(null);
  const [opening, setOpening] = useState(false);
  const [note, setNote] = useState("");
  const nameStore = useMemo(() => getCategoryNameStore(), []);
  const [renaming, setRenaming] = useState(false);
  const [, setNamesVersion] = useState(0);

  const reload = useCallback(async () => {
    try {
      setItems(await store.list());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setItems([]);
    }
  }, [store]);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => { void nameStore.load().then(async (p) => { setCategoryPrefs(p); setNamesVersion((v) => v + 1); await sortAgain(); }).catch(() => undefined); }, [nameStore]);
  useEffect(() => { if (!store.local) void driveStatus().then(setDrive).catch(() => undefined); }, [store]);

  /** After the categories change, sort the books again: those that were placed by hand in a category that is gone, and those sorted automatically, which may now belong elsewhere (a restored category, new words). Books put in a category by hand stay. */
  const sortAgain = useCallback(async () => {
    const list = await store.list().catch(() => null);
    if (!list) return;
    // Journals and papers take their category from their keywords: remember the names, then use the keywords most papers share.
    const papers = list.filter((i) => majorOf(i.kind) === "journals");
    for (const i of papers) if (isTopicId(i.category)) { const t = paperTerms(i).find((x) => topicId(x) === i.category); if (t) rememberTopic(t); }
    const freq = termFrequency(papers);
    const target = (i: LibraryItem) => (i.categoryManual ? (isCategoryInUse(i.category) ? i.category : categoryFor(i, freq).id) : categoryFor(i, freq).id);
    const changed = list.filter((i) => target(i) !== i.category);
    for (const i of changed) await store.update({ ...normaliseItem({ ...i, categoryManual: true }), category: target(i), categoryManual: false }).catch(() => undefined);
    setItems(changed.length ? await store.list() : list);
  }, [store]);

  const shown = useMemo(() => filterItems((items ?? []).filter((i) => major === "all" || majorOf(i.kind) === major), { query, kind, category, sort }), [items, query, kind, category, sort, major]);
  const toExport = useMemo(() => (picked.size ? (items ?? []).filter((i) => picked.has(i.id)) : shown), [picked, items, shown]);
  function download() {
    const f = EXPORT_FORMATS.find((x) => x.id === format)!;
    const blob = new Blob([exportItems(format, toExport, categoryName)], { type: `${f.mime};charset=utf-8` });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = exportFileName(format); a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  const choose = (id: string) => (picking ? setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; }) : setSelected(id));
  const current = items?.find((i) => i.id === selected) ?? null;
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of items ?? []) { const k = `${majorOf(i.kind)}:${i.category}`; m.set(k, (m.get(k) ?? 0) + 1); m.set(majorOf(i.kind), (m.get(majorOf(i.kind)) ?? 0) + 1); }
    return m;
  }, [items]);

  /** Books in each category, across both groups (for the edit window). */
  const idCounts = useMemo(() => { const m = new Map<string, number>(); for (const i of items ?? []) m.set(i.category, (m.get(i.category) ?? 0) + 1); return m; }, [items]);

  async function open(i: LibraryItem) {
    setOpening(true);
    setNote("");
    try {
      const blob = await libraryFileBlob(i.filePath);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = i.fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Could not open this file.");
    } finally {
      setOpening(false);
    }
  }

  async function remove(i: LibraryItem) {
    try {
      await store.remove([i.id]);
      if (i.filePath.startsWith("gdrive:")) await driveTrash([i.filePath]).catch(() => undefined);
      setSelected(null);
      await reload();
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Could not remove this item.");
    }
    setRemoving(null);
  }

  const needsDrive = !store.local && drive && (!drive.connected);

  return (
    <div className="space-y-4" data-testid="library">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <input type="search" aria-label="Search your library" placeholder="Search title, author, ISBN, DOI, subject…" value={query} onChange={(e) => setQuery(e.target.value)} className="w-full rounded-xl border border-line bg-white py-2.5 pl-9 pr-3 text-sm dark:bg-dark-card" data-testid="lib-search" />
        </div>
        <select aria-label="Type" className={sel} value={kind} onChange={(e) => setKind(e.target.value as LibraryKind | "all")}>
          <option value="all">All types</option>
          {KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
        </select>
        <select aria-label="Sort" className={sel} value={sort} onChange={(e) => setSort(e.target.value as LibrarySort)}>
          <option value="added">Newest first</option><option value="title">Title</option><option value="author">Author</option><option value="year">Year</option>
        </select>
        <div className="flex overflow-hidden rounded-lg border border-line" role="group" aria-label="View">
          <button type="button" aria-pressed={view === "covers"} onClick={() => setView("covers")} className={`p-2 ${view === "covers" ? "bg-slate text-white" : "bg-white dark:bg-dark-card"}`} aria-label="Covers"><LayoutGrid className="h-4 w-4" /></button>
          <button type="button" aria-pressed={view === "list"} onClick={() => setView("list")} className={`p-2 ${view === "list" ? "bg-slate text-white" : "bg-white dark:bg-dark-card"}`} aria-label="List"><List className="h-4 w-4" /></button>
        </div>
        <button type="button" onClick={() => { setPicking((v) => !v); setPicked(new Set()); }} aria-pressed={picking} className={`inline-flex items-center gap-2 rounded-xl border border-line px-4 py-2.5 text-sm font-black ${picking ? "bg-slate text-white" : "bg-white dark:bg-dark-card"}`} data-testid="export-mode"><Download className="h-4 w-4" aria-hidden /> Export references</button>
        <button type="button" onClick={() => setImporting(true)} className="inline-flex items-center gap-2 rounded-xl bg-slate px-4 py-2.5 text-sm font-black text-white" data-testid="add-books"><Plus className="h-4 w-4" aria-hidden /> Add books</button>
      </div>

      {picking && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-white p-3 text-sm dark:bg-dark-card" data-testid="export-bar">
          <span className="font-bold" role="status">{picked.size ? `${picked.size} selected` : `Nothing ticked: all ${shown.length} shown will be exported`}</span>
          <button type="button" onClick={() => setPicked(new Set(shown.map((i) => i.id)))} className="rounded-lg border border-line px-3 py-1.5 font-bold">Tick all shown</button>
          <button type="button" onClick={() => setPicked(new Set())} className="rounded-lg border border-line px-3 py-1.5 font-bold">Clear</button>
          <select aria-label="Export format" className={sel} value={format} onChange={(e) => setFormat(e.target.value as ExportFormat)} data-testid="export-format">
            {EXPORT_FORMATS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
          <button type="button" disabled={!toExport.length} onClick={download} className="inline-flex items-center gap-2 rounded-lg bg-slate px-4 py-1.5 font-black text-white disabled:opacity-50" data-testid="export-go"><Download className="h-4 w-4" aria-hidden /> Download</button>
          <span className="basis-full text-xs text-muted">{EXPORT_FORMATS.find((f) => f.id === format)?.hint}. Your files and Drive links are never included.</span>
        </div>
      )}
      {store.local && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">You are not signed in online, so books stay in this browser only and are lost when you clear it.</p>}
      {needsDrive && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-white p-3 text-sm dark:bg-dark-card" data-testid="drive-banner">
          <span>{drive?.configured ? "Connect your Google Drive. Your files are saved there, in a Wingfold Edu / Library folder that only you can open." : "Google Drive is not set up for this app yet, so files cannot be saved. Ask the administrator."}</span>
          {drive?.configured && <button type="button" onClick={async () => { try { setDrive(await connectDrive(email)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } }} className="rounded-lg bg-slate px-3 py-1.5 font-bold text-white">Connect Google Drive</button>}
        </div>
      )}
      {error && <p role="alert" className="rounded-xl bg-rose/10 p-3 text-sm font-semibold text-rose">{error}</p>}
      {note && <p role="status" className="text-sm font-semibold text-rose">{note}</p>}

      <div className="grid gap-4 lg:grid-cols-[13rem_1fr_20rem]">
        <nav aria-label="Categories" className="flex flex-wrap gap-1.5 lg:flex-col lg:gap-0.5">
          <button type="button" onClick={() => { setMajor("all"); setCategory("all"); }} aria-pressed={major === "all" && category === "all"} className={`flex items-center justify-between rounded-lg px-3 py-2 text-left text-sm font-bold ${major === "all" && category === "all" ? "bg-slate text-white" : "hover:bg-white dark:hover:bg-dark-card"}`}>All <span className="text-xs opacity-70">{items?.length ?? 0}</span></button>
          {(["books", "journals"] as Major[]).filter((m) => counts.get(m)).map((m) => (
            <div key={m} className="flex flex-col gap-0.5 lg:mt-2" role="group" aria-label={MAJOR_LABEL[m]}>
              <button type="button" onClick={() => { setMajor(m); setCategory("all"); }} aria-pressed={major === m && category === "all"} data-testid={`major-${m}`} className={`flex items-center justify-between rounded-lg px-3 py-2 text-left text-sm font-black ${major === m && category === "all" ? "bg-slate text-white" : "hover:bg-white dark:hover:bg-dark-card"}`}>
                {MAJOR_LABEL[m]} <span className="text-xs opacity-70">{counts.get(m)}</span>
              </button>
              {allCategories().map((c) => c.id).filter((id) => counts.get(`${m}:${id}`)).map((id) => (
                <button key={id} type="button" onClick={() => { setMajor(m); setCategory(id); }} aria-pressed={major === m && category === id} className={`flex items-center justify-between rounded-lg py-1.5 pl-6 pr-3 text-left text-sm font-bold ${major === m && category === id ? "bg-slate text-white" : "hover:bg-white dark:hover:bg-dark-card"}`}>
                  {categoryName(id)} <span className="text-xs opacity-70">{counts.get(`${m}:${id}`)}</span>
                </button>
              ))}
            </div>
          ))}
          {(items?.length ?? 0) > 0 && <button type="button" onClick={() => setRenaming(true)} className="rounded-lg px-3 py-2 text-left text-xs font-bold text-slate underline hover:bg-white dark:text-sky dark:hover:bg-dark-card" data-testid="rename-categories">Edit categories</button>}
        </nav>

        <section aria-label="Your books">
          {items === null ? <p className="flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
            : items.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-line bg-white p-10 text-center dark:bg-dark-card" data-testid="empty">
                <BookOpen className="mx-auto h-8 w-8 text-slate dark:text-sky" aria-hidden />
                <p className="mt-2 font-black">Your library is empty</p>
                <p className="text-sm text-muted">Add PDF or EPUB files. Details and covers are found for you.</p>
              </div>
            ) : shown.length === 0 ? <p className="text-sm text-muted">Nothing matches. Try other words or clear the filters.</p>
            : view === "covers" ? (
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4" data-testid="shelf">
                {shown.map((i) => (
                  <li key={i.id}>
                    <button type="button" onClick={() => choose(i.id)} aria-pressed={picking ? picked.has(i.id) : selected === i.id} className={`relative w-full rounded-xl p-1.5 text-left hover:bg-white dark:hover:bg-dark-card ${(picking ? picked.has(i.id) : selected === i.id) ? "bg-white ring-2 ring-slate dark:bg-dark-card" : ""}`} data-testid="shelf-item">
                      {picking && <span className={`absolute left-2.5 top-2.5 z-10 flex h-5 w-5 items-center justify-center rounded border-2 ${picked.has(i.id) ? "border-slate bg-slate text-white" : "border-slate bg-white"}`} aria-hidden>{picked.has(i.id) && <Check className="h-3.5 w-3.5" />}</span>}
                      <Cover title={i.title} coverUrl={i.coverUrl} kind={i.kind} />
                      <p className="mt-1.5 line-clamp-2 text-sm font-black leading-tight">{i.title}</p>
                      <p className="line-clamp-1 text-xs text-muted">{i.authors.join("; ")}</p>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <ul className="divide-y divide-line rounded-xl border border-line bg-white dark:bg-dark-card" data-testid="shelf">
                {shown.map((i) => (
                  <li key={i.id}>
                    <button type="button" onClick={() => choose(i.id)} aria-pressed={picking ? picked.has(i.id) : undefined} className={`flex w-full items-center gap-3 p-2.5 text-left hover:bg-mist dark:hover:bg-dark-bg ${(picking ? picked.has(i.id) : selected === i.id) ? "bg-mist dark:bg-dark-bg" : ""}`} data-testid="shelf-item">
                      {picking && <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border-2 ${picked.has(i.id) ? "border-slate bg-slate text-white" : "border-slate bg-white"}`} aria-hidden>{picked.has(i.id) && <Check className="h-3.5 w-3.5" />}</span>}
                      <div className="w-9 shrink-0"><Cover title={i.title} coverUrl={i.coverUrl} kind={i.kind} /></div>
                      <span className="min-w-0 flex-1"><span className="block truncate text-sm font-black">{i.title}</span><span className="block truncate text-xs text-muted">{i.authors.join("; ")}{i.year ? ` · ${i.year}` : ""}</span></span>
                      <span className="hidden text-xs font-semibold text-muted sm:block">{KIND_LABEL[i.kind]} · {categoryName(i.category)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
        </section>

        <aside aria-label="Details" className="lg:sticky lg:top-20 lg:self-start">
          {current ? (
            <div className="space-y-3 rounded-2xl border border-line bg-white p-4 dark:bg-dark-card" data-testid="details">
              <div className="mx-auto w-32"><Cover title={current.title} coverUrl={current.coverUrl} kind={current.kind} /></div>
              <h3 className="text-base font-black leading-snug">{current.title}</h3>
              <p className="text-sm">{current.authors.join("; ")}</p>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                {([["Type", KIND_LABEL[current.kind]], ["Category", categoryName(current.category)], ["Year", current.year], ["Publisher", current.publisher], ["Journal", current.journal], ["ISBN", current.isbn], ["DOI", current.doi], ["Pages", current.pages], ["Edition", current.edition], ["Language", current.language], ["File", `${current.fileName} (${(current.fileSize / 1048576).toFixed(1)} MB)`]] as [string, string | number | null][])
                  .filter(([, v]) => v !== null && v !== "" && v !== undefined)
                  .map(([k, v]) => <div key={k} className="contents"><dt className="font-bold text-muted">{k}</dt><dd className="break-words">{v}</dd></div>)}
              </dl>
              {current.abstract && <p className="line-clamp-6 text-xs text-muted">{current.abstract}</p>}
              <div className="flex flex-wrap gap-2">
                <Link href={`/library/read/?id=${encodeURIComponent(current.id)}`} className="inline-flex items-center gap-1.5 rounded-lg bg-slate px-3 py-2 text-sm font-black text-white" data-testid="open-item"><BookOpen className="h-4 w-4" /> Read</Link>
                <button type="button" onClick={() => open(current)} disabled={opening} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-2 text-sm font-bold disabled:opacity-50">
                  {opening ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Download
                </button>
                <button type="button" onClick={() => setEditing(current)} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-2 text-sm font-bold" data-testid="edit-item"><Pencil className="h-4 w-4" /> Edit details</button>
                <button type="button" onClick={() => setRemoving(current)} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-2 text-sm font-bold text-rose"><Trash2 className="h-4 w-4" /> Remove</button>
              </div>
            </div>
          ) : <p className="rounded-2xl border border-dashed border-line p-4 text-sm text-muted">Choose a book to see its details here.</p>}
        </aside>
      </div>

      {renaming && <CategoryNamesDialog counts={idCounts} onClose={() => setRenaming(false)} onSave={async (p: CategoryPrefs) => {
        await nameStore.save(p);
        setCategoryPrefs(p);
        setNamesVersion((v) => v + 1);
        if (category !== "all" && !isCategoryInUse(category)) setCategory("all");
        await sortAgain();
        setRenaming(false);
      }} />}
      {importing && <ImportDialog store={store} existing={items ?? []} onClose={() => setImporting(false)} onAdded={() => { void reload(); }} />}
      {editing && <ItemEditor item={editing} onClose={() => setEditing(null)} onSave={async (i) => { await store.update(i); setEditing(null); await reload(); }} />}
      {removing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Remove from library">
          <div className="w-full max-w-sm space-y-3 rounded-2xl bg-white p-5 shadow-xl dark:bg-dark-card">
            <h2 className="text-base font-black">Remove “{removing.title}”?</h2>
            <p className="text-sm text-muted">The book leaves your library and its file goes to the trash in your Google Drive.</p>
            <div className="flex justify-end gap-2">
              <button type="button" autoFocus onClick={() => setRemoving(null)} className="rounded-xl border border-line px-4 py-2 text-sm font-bold">Cancel</button>
              <button type="button" onClick={() => remove(removing)} className="rounded-xl bg-rose px-4 py-2 text-sm font-black text-white" data-testid="confirm-remove">Remove</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
