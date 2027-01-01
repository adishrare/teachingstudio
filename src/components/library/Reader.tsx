"use client";

/** The Library reader: the book on the left, bookmarks, highlights and contents on the right. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Bookmark, BookmarkCheck, ChevronLeft, ChevronRight, Crop, Eraser, Highlighter, ImagePlus, Maximize2, Minimize2, Minus, PanelRight, Pencil, Plus, Redo2, Scissors, StickyNote, Trash2, Undo2, X } from "lucide-react";
import { PdfView } from "./PdfView";
import { EpubView } from "./EpubView";
import type { PendingSelection, TocEntry, Tool, ViewerHandle } from "./viewer-types";
import { figureFromBlob } from "@/lib/library-files";
import { COLORS, COLOR_DOT, PEN_COLORS, getNoteStore, localPosition, noteTitle, type Note, type NoteColor, type Stroke } from "@/lib/library-notes";
import type { LibraryItem } from "@/lib/library";

type Tab = "marks" | "highlights" | "notes" | "contents";
const btn = "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-2.5 text-sm font-bold hover:bg-mist disabled:opacity-40 dark:hover:bg-dark-bg";

export function Reader({ item, blob }: { item: LibraryItem; blob: Blob }) {
  const store = useMemo(() => getNoteStore(), []);
  const viewer = useRef<ViewerHandle>(null);
  const shell = useRef<HTMLDivElement>(null);
  const isPdf = item.fileType === "pdf";
  const [notes, setNotes] = useState<Note[]>([]);
  const [error, setError] = useState("");
  const [panel, setPanel] = useState(true);
  const [tab, setTab] = useState<Tab>("highlights");
  const [full, setFull] = useState(false);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(0);
  const [zoom, setZoom] = useState(isPdf ? 1 : 100);
  const [toc, setToc] = useState<TocEntry[]>([]);
  const [cfi, setCfi] = useState("");
  const [chapter, setChapter] = useState("");
  const [pending, setPending] = useState<PendingSelection | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Note | null>(null);
  const [tool, setTool] = useState<Tool>({ kind: "none", color: PEN_COLORS[1]!, width: 3 });
  const [start, setStart] = useState<string | null>(null);
  const saved = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tabChosen = useRef(false);
  const hist = useRef(new Map<number, { past: Stroke[][]; future: Stroke[][] }>());
  const [, setHistTick] = useState(0);
  const chooseTab = (t: Tab) => { tabChosen.current = true; setTab(t); };
  /** The book's own contents list arrived: show it first, as other readers do, unless a tab was already picked. */
  const gotToc = (t: TocEntry[]) => { setToc(t); if (t.length && !tabChosen.current) { setTab("contents"); setPanel(true); } };

  // Where reading stopped last time, and the notes so far.
  useEffect(() => {
    void (async () => {
      try { setNotes(await store.list(item.id)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
      const last = item.lastLocation || localPosition(item.id);
      if (isPdf) setPage(Math.max(1, Number(last) || 1));
      setStart(last);
    })();
  }, [store, item, isPdf]);

  const remember = useCallback((location: string) => {
    if (saved.current) clearTimeout(saved.current);
    saved.current = setTimeout(() => void store.position(item.id, location).catch(() => undefined), 1200);
  }, [store, item.id]);
  useEffect(() => { if (isPdf && pages) remember(String(page)); }, [isPdf, page, pages, remember]);
  useEffect(() => () => { if (saved.current) clearTimeout(saved.current); }, []);

  useEffect(() => {
    const on = () => setFull(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  async function toggleFull() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await shell.current?.requestFullscreen();
    } catch { setError("Full screen is not available in this browser."); }
  }

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if ((e.ctrlKey || e.metaKey) && undoRef.current.active && /^[zy]$/i.test(e.key)) {
        e.preventDefault();
        if (e.key.toLowerCase() === "y" || e.shiftKey) undoRef.current.redo(); else undoRef.current.undo();
        return;
      }
      // Up and down arrows scroll the page; Page Up and Page Down turn it; left and right arrows turn it too.
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (viewer.current?.scrollBy) viewer.current.scrollBy(e.key === "ArrowDown" ? 90 : -90);
        else if (e.key === "ArrowDown") viewer.current?.next(); else viewer.current?.prev();
      }
      if (e.key === "ArrowRight" || e.key === "PageDown") { e.preventDefault(); viewer.current?.next(); }
      if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); viewer.current?.prev(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  /** Full screen, no drawing tool: left click goes to the next page, right click to the previous one. Words, links and buttons keep their own clicks. */
  function turnByClick(e: React.MouseEvent) {
    if (!full || tool.kind !== "none") return;
    if (e.target instanceof Element && e.target.closest("a,button,input,textarea,select,[role=link],[role=toolbar]")) return;
    if (e.type === "contextmenu") { e.preventDefault(); viewer.current?.prev(); return; }
    if (e.button !== 0 || !window.getSelection()?.isCollapsed) return;
    viewer.current?.next();
  }

  const here = () => (isPdf ? { location: String(page), page, label: "" } : { location: cfi, page: null, label: chapter });
  const bookmarkHere = notes.find((n) => n.kind === "bookmark" && n.location === here().location);

  async function saveNew(n: Note) {
    setNotes((l) => [...l, n]);
    try { await store.add(n); } catch (e) { setNotes((l) => l.filter((x) => x.id !== n.id)); setError(e instanceof Error ? e.message : String(e)); }
  }
  async function patch(n: Note) {
    const before = notes;
    setNotes((l) => l.map((x) => (x.id === n.id ? n : x)));
    try { await store.update(n); } catch (e) { setNotes(before); setError(e instanceof Error ? e.message : String(e)); }
  }
  async function remove(id: string) {
    const before = notes;
    setNotes((l) => l.filter((x) => x.id !== id));
    setEditing(null);
    try { await store.remove(id); } catch (e) { setNotes(before); setError(e instanceof Error ? e.message : String(e)); }
  }

  const base = (): Pick<Note, "id" | "itemId" | "createdAt" | "comment" | "label" | "rects" | "quote" | "image" | "strokes"> => ({ id: crypto.randomUUID(), itemId: item.id, createdAt: new Date().toISOString(), comment: "", label: "", rects: [], quote: "", image: "", strokes: [] });
  async function toggleBookmark() {
    if (bookmarkHere) return remove(bookmarkHere.id);
    const h = here();
    if (!h.location) return;
    await saveNew({ ...base(), kind: "bookmark", location: h.location, page: h.page, color: "yellow", label: h.label || (h.page ? `Page ${h.page}` : "Bookmark") });
  }
  async function highlight(color: NoteColor) {
    if (!pending) return;
    const n: Note = { ...base(), kind: "highlight", location: pending.location, page: pending.kind === "pdf" ? pending.page : null, color, quote: pending.quote, rects: pending.kind === "pdf" ? pending.rects : [], label: pending.kind === "epub" ? chapter : "" };
    setPending(null);
    window.getSelection()?.removeAllRanges();
    await saveNew(n);
    setEditing(n.id);
    setTab("highlights");
    setPanel(true);
  }
  const sideNotes = notes.filter((n) => n.kind === "note");
  const pageDrawing = notes.find((n) => n.kind === "drawing" && n.page === page);
  function newNote(image = "") {
    const h = here();
    setDraft({ ...base(), kind: "note", location: h.location || "1", page: h.page, color: "yellow", label: "", image });
  }
  /** A change made with the pen or eraser: remembered so it can be undone. */
  function strokesChanged(strokes: Stroke[]) {
    const h = hist.current.get(page) ?? { past: [], future: [] };
    h.past.push(pageDrawing?.strokes ?? []);
    if (h.past.length > 100) h.past.shift();
    h.future = [];
    hist.current.set(page, h);
    setHistTick((t) => t + 1);
    return applyStrokes(strokes);
  }
  function undo() {
    const h = hist.current.get(page);
    if (!h?.past.length) return;
    h.future.push(pageDrawing?.strokes ?? []);
    const prev = h.past.pop()!;
    setHistTick((t) => t + 1);
    void applyStrokes(prev);
  }
  function redo() {
    const h = hist.current.get(page);
    if (!h?.future.length) return;
    h.past.push(pageDrawing?.strokes ?? []);
    const next = h.future.pop()!;
    setHistTick((t) => t + 1);
    void applyStrokes(next);
  }
  const undoRef = useRef({ undo, redo, active: false });
  undoRef.current = { undo, redo, active: tool.kind !== "none" };
  async function applyStrokes(strokes: Stroke[]) {
    if (pageDrawing) return strokes.length ? patch({ ...pageDrawing, strokes }) : remove(pageDrawing.id);
    if (strokes.length) await saveNew({ ...base(), kind: "drawing", location: String(page), page, color: "yellow", strokes });
  }
  const pick = (k: Tool["kind"]) => setTool((t) => (t.kind === k ? { ...t, kind: "none" } : { ...t, kind: k, width: k === "rub" ? 12 : k === "pen" ? 3 : t.width }));
  const go = (n: Note) => { viewer.current?.goto(n.location); setPending(null); };

  const editingNote = notes.find((n) => n.id === editing) ?? null;
  const marks = notes.filter((n) => n.kind === "bookmark");
  const highs = notes.filter((n) => n.kind === "highlight");

  return (
    <div ref={shell} className="flex h-[calc(100vh-5rem)] min-h-[32rem] flex-col rounded-2xl border border-line bg-white dark:bg-dark-card" data-testid="reader">
      <div className="flex flex-wrap items-center gap-1 border-b border-line px-2 py-1.5">
        <Link href="/library/" className={btn} aria-label="Back to library"><ArrowLeft className="h-4 w-4" /><span className="hidden sm:inline">Library</span></Link>
        <p className="mx-1 min-w-0 flex-1 truncate text-sm font-black" title={item.title}>{item.title}</p>
        <button type="button" className={btn} onClick={() => viewer.current?.prev()} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></button>
        {isPdf ? (
          <label className="flex items-center gap-1 text-sm tabular-nums">
            <input aria-label="Page number" inputMode="numeric" className="w-12 rounded-lg border border-line bg-white px-1.5 py-1 text-center dark:bg-dark-bg" value={page} onChange={(e) => { const n = Number(e.target.value.replace(/\D/g, "")); if (n >= 1 && (!pages || n <= pages)) setPage(n); }} data-testid="page-input" />
            <span className="text-muted">of {pages || "…"}</span>
          </label>
        ) : <span className="max-w-40 truncate text-xs text-muted" data-testid="chapter">{chapter}</span>}
        <button type="button" className={btn} onClick={() => viewer.current?.next()} aria-label="Next page" data-testid="next"><ChevronRight className="h-4 w-4" /></button>
        <button type="button" className={btn} onClick={() => setZoom((z) => (isPdf ? Math.max(0.6, +(z - 0.2).toFixed(1)) : Math.max(70, z - 10)))} aria-label={isPdf ? "Zoom out" : "Smaller text"}><Minus className="h-4 w-4" /></button>
        <button type="button" className={btn} onClick={() => setZoom((z) => (isPdf ? Math.min(3, +(z + 0.2).toFixed(1)) : Math.min(200, z + 10)))} aria-label={isPdf ? "Zoom in" : "Larger text"}><Plus className="h-4 w-4" /></button>
        <button type="button" className={btn} onClick={toggleBookmark} aria-pressed={Boolean(bookmarkHere)} aria-label={bookmarkHere ? "Remove bookmark" : "Bookmark this place"} data-testid="bookmark">{bookmarkHere ? <BookmarkCheck className="h-4 w-4 text-slate dark:text-sky" /> : <Bookmark className="h-4 w-4" />}</button>
        {isPdf && (
          <>
            <button type="button" className={btn} onClick={() => pick("pen")} aria-pressed={tool.kind === "pen"} aria-label="Draw with a pen" data-testid="tool-pen"><Pencil className={`h-4 w-4 ${tool.kind === "pen" ? "text-slate dark:text-sky" : ""}`} /></button>
            <button type="button" className={btn} onClick={() => pick("eraser")} aria-pressed={tool.kind === "eraser"} aria-label="Erase a whole pen stroke" title="Erase a whole stroke" data-testid="tool-eraser"><Eraser className={`h-4 w-4 ${tool.kind === "eraser" ? "text-slate dark:text-sky" : ""}`} /></button>
            <button type="button" className={btn} onClick={() => pick("rub")} aria-pressed={tool.kind === "rub"} aria-label="Erase part of a pen stroke" title="Erase part of a stroke" data-testid="tool-rub"><Scissors className={`h-4 w-4 ${tool.kind === "rub" ? "text-slate dark:text-sky" : ""}`} /></button>
            <button type="button" className={btn} onClick={() => pick("capture")} aria-pressed={tool.kind === "capture"} aria-label="Capture a figure" data-testid="tool-capture"><Crop className={`h-4 w-4 ${tool.kind === "capture" ? "text-slate dark:text-sky" : ""}`} /></button>
          </>
        )}
        <button type="button" className={btn} onClick={() => setPanel((p) => !p)} aria-pressed={panel} aria-label="Notes panel"><PanelRight className="h-4 w-4" /></button>
        <button type="button" className={btn} onClick={toggleFull} aria-pressed={full} aria-label={full ? "Leave full screen" : "Full screen"} data-testid="fullscreen">{full ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}</button>
      </div>
      {error && <p role="alert" className="border-b border-line bg-rose/10 px-3 py-2 text-sm font-semibold text-rose">{error}</p>}

      {tool.kind !== "none" && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-mist/50 px-3 py-1.5 text-xs font-bold dark:bg-dark-bg" data-testid="tool-bar">
          {tool.kind === "pen" && <>
            <span>Pen</span>
            {PEN_COLORS.map((c) => <button key={c} type="button" aria-label={`Pen colour ${c}`} aria-pressed={tool.color === c} onClick={() => setTool({ ...tool, color: c })} className={`h-5 w-5 rounded-full border ${tool.color === c ? "ring-2 ring-slate" : "border-black/10"}`} style={{ background: c }} />)}
            {[2, 5].map((w) => <button key={w} type="button" aria-pressed={tool.width === w} onClick={() => setTool({ ...tool, width: w })} className={`rounded-lg border px-2 py-0.5 ${tool.width === w ? "border-slate bg-white" : "border-line"}`}>{w === 2 ? "Fine" : "Thick"}</button>)}
          </>}
          {tool.kind === "eraser" && <span>Touch a pen mark to remove the whole stroke.</span>}
          {tool.kind === "rub" && <>
            <span>Rub out part of a stroke. Eraser size</span>
            {[[6, "Small"], [12, "Medium"], [24, "Large"]].map(([w, l]) => <button key={w} type="button" aria-pressed={tool.width === w} onClick={() => setTool({ ...tool, width: w as number })} className={`rounded-lg border px-2 py-0.5 ${tool.width === w ? "border-slate bg-white" : "border-line"}`}>{l}</button>)}
          </>}
          {tool.kind !== "capture" && (
            <span className="ml-auto flex items-center gap-1">
              <button type="button" onClick={undo} disabled={!hist.current.get(page)?.past.length} aria-label="Undo" title="Undo (Ctrl+Z)" className="inline-flex items-center gap-1 rounded-lg border border-line px-2 py-0.5 disabled:opacity-40" data-testid="undo"><Undo2 className="h-3.5 w-3.5" /> Undo</button>
              <button type="button" onClick={redo} disabled={!hist.current.get(page)?.future.length} aria-label="Redo" title="Redo (Ctrl+Y)" className="inline-flex items-center gap-1 rounded-lg border border-line px-2 py-0.5 disabled:opacity-40" data-testid="redo"><Redo2 className="h-3.5 w-3.5" /> Redo</button>
            </span>
          )}
          {tool.kind === "capture" && <span>Drag a box around the figure. It goes into a new side note.</span>}
          {tool.kind !== "capture" && pageDrawing && <button type="button" onClick={() => void strokesChanged([])} className="rounded-lg border border-line px-2 py-0.5 text-rose" data-testid="clear-page">Clear this page</button>}
          <button type="button" onClick={() => setTool({ ...tool, kind: "none" })} className={`${tool.kind === "capture" ? "ml-auto " : ""}rounded-lg border border-line px-2 py-0.5`}>Done</button>
        </div>
      )}
      <div className="relative flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1" onClick={turnByClick} onContextMenu={turnByClick} data-testid="page-area">
          {start !== null && (isPdf
            ? <PdfView ref={viewer} blob={blob} page={page} zoom={zoom} notes={notes} tool={tool} strokes={pageDrawing?.strokes ?? []} onStrokes={(st) => void strokesChanged(st)} onCapture={(img) => { setTool({ ...tool, kind: "none" }); newNote(img); }} onPage={setPage} onLoaded={setPages} onToc={gotToc} onSelect={setPending} onHit={setEditing} onError={setError} />
            : <EpubView ref={viewer} blob={blob} start={start} zoom={zoom} notes={notes} onLoaded={gotToc} onRelocate={(c, l) => { setCfi(c); setChapter(l); remember(c); }} onSelect={setPending} onHit={setEditing} onError={setError} clickTurns={full} />)}
          {pending && (
            <div role="toolbar" aria-label="Highlight the selected words" className="absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-2 rounded-xl border border-line bg-white px-3 py-2 shadow-lg dark:bg-dark-card" data-testid="selection-bar">
              <Highlighter className="h-4 w-4 text-muted" aria-hidden />
              {COLORS.map((c) => <button key={c} type="button" onClick={() => highlight(c)} aria-label={`Highlight in ${c}`} className="h-6 w-6 rounded-full border border-black/10" style={{ background: COLOR_DOT[c] }} data-testid={`hl-${c}`} />)}
              <button type="button" onClick={() => { setPending(null); window.getSelection()?.removeAllRanges(); }} aria-label="Cancel" className="rounded-lg p-1 hover:bg-mist"><X className="h-4 w-4" /></button>
            </div>
          )}
        </div>

        {panel && (
          <aside aria-label="Notes" className="flex w-72 shrink-0 flex-col border-l border-line sm:w-80" data-testid="notes-panel">
            <div className="flex border-b border-line text-xs font-black" role="tablist">
              {([["highlights", `Highlights ${highs.length}`], ["notes", `Notes ${sideNotes.length}`], ["marks", `Bookmarks ${marks.length}`], ...(toc.length ? [["contents", "Contents"]] : [])] as [Tab, string][]).map(([t, l]) => (
                <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => chooseTab(t)} className={`flex-1 px-2 py-2.5 ${tab === t ? "border-b-2 border-slate text-slate dark:border-sky dark:text-sky" : "text-muted"}`}>{l}</button>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {tab === "contents" && (toc.length ? <ul data-testid="contents">{toc.map((t, i) => {
                const active = isPdf ? t.page !== undefined && t.page <= page && !toc.some((o) => o.page !== undefined && o.page > t.page! && o.page <= page) : Boolean(chapter) && t.label === chapter;
                return <li key={i}><button type="button" onClick={() => viewer.current?.goto(t.href)} aria-current={active ? "true" : undefined} className={`flex w-full items-baseline justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-mist dark:hover:bg-dark-bg ${active ? "bg-mist font-black dark:bg-dark-bg" : ""}`} style={{ paddingLeft: 8 + t.depth * 14 }}><span>{t.label}</span>{t.page !== undefined && <span className="shrink-0 text-xs text-muted">{t.page}</span>}</button></li>;
              })}</ul> : <p className="p-2 text-sm text-muted">This book has no contents list.</p>)}
              {tab === "marks" && (marks.length ? <ul className="space-y-1">{marks.map((n) => (
                <li key={n.id} className="flex items-center gap-1 rounded-lg hover:bg-mist dark:hover:bg-dark-bg" data-testid="bookmark-row">
                  <button type="button" onClick={() => go(n)} className="min-w-0 flex-1 truncate px-2 py-2 text-left text-sm">{noteTitle(n)}</button>
                  <button type="button" onClick={() => remove(n.id)} aria-label="Delete bookmark" className="p-2 text-muted hover:text-rose"><Trash2 className="h-4 w-4" /></button>
                </li>
              ))}</ul> : <p className="p-2 text-sm text-muted">No bookmarks yet. Use the bookmark button to mark a place.</p>)}
              {tab === "notes" && (
                <div className="space-y-2">
                  <button type="button" onClick={() => newNote()} className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-line px-3 py-2 text-sm font-bold hover:bg-mist dark:hover:bg-dark-bg" data-testid="add-note"><StickyNote className="h-4 w-4" /> Add a note here</button>
                  {sideNotes.length ? <ul className="space-y-2">{sideNotes.map((n) => (
                    <li key={n.id} className="rounded-xl border border-line p-2 text-sm" data-testid="note-row">
                      <button type="button" onClick={() => go(n)} className="block w-full text-left">
                        {n.label && <span className="block font-black">{n.label}</span>}
                        {n.image && /* eslint-disable-next-line @next/next/no-img-element */ <img src={n.image} alt={n.label || "Captured figure"} className="mt-1 max-h-40 w-full rounded-lg border border-line object-contain" />}
                        {n.comment && <span className="mt-1 block whitespace-pre-wrap text-xs">{n.comment}</span>}
                        <span className="mt-0.5 block text-[11px] text-muted">{n.page ? `Page ${n.page}` : "In the text"}</span>
                      </button>
                      <button type="button" onClick={() => setDraft(n)} className="mt-1 text-xs font-bold text-slate underline dark:text-sky">Edit</button>
                    </li>
                  ))}</ul> : <p className="p-2 text-sm text-muted">Notes stay with this book. Add text, a picture, or capture a figure from a PDF page.</p>}
                </div>
              )}
              {tab === "highlights" && (highs.length ? <ul className="space-y-2">{highs.map((n) => (
                <li key={n.id} className="rounded-xl border border-line p-2 text-sm" data-testid="highlight-row">
                  <button type="button" onClick={() => go(n)} className="block w-full text-left">
                    <span className="rounded px-1" style={{ background: COLOR_DOT[n.color] + "66" }}>{n.quote.length > 160 ? `${n.quote.slice(0, 160)}…` : n.quote}</span>
                    <span className="mt-0.5 block text-[11px] text-muted">{n.page ? `Page ${n.page}` : n.label}</span>
                  </button>
                  {n.comment && <p className="mt-1 whitespace-pre-wrap border-l-2 border-line pl-2 text-xs">{n.comment}</p>}
                  <button type="button" onClick={() => setEditing(n.id)} className="mt-1 text-xs font-bold text-slate underline dark:text-sky">{n.comment ? "Edit comment" : "Add a comment"}</button>
                </li>
              ))}</ul> : <p className="p-2 text-sm text-muted">Select words in the book to highlight them and add a comment.</p>)}
            </div>
          </aside>
        )}
      </div>

      {draft && <NoteEditor key={draft.id} note={draft} isNew={!notes.some((n) => n.id === draft.id)} onClose={() => setDraft(null)} onDelete={() => { void remove(draft.id); setDraft(null); }}
        onSave={(n) => { setDraft(null); setTab("notes"); setPanel(true); void (notes.some((x) => x.id === n.id) ? patch(n) : saveNew(n)); }} />}
      {editingNote && <CommentEditor key={editingNote.id} note={editingNote} onSave={(n) => { void patch(n); setEditing(null); }} onDelete={() => remove(editingNote.id)} onClose={() => setEditing(null)} />}
    </div>
  );
}

function CommentEditor({ note, onSave, onDelete, onClose }: { note: Note; onSave: (n: Note) => void; onDelete: () => void; onClose: () => void }) {
  const [comment, setComment] = useState(note.comment);
  const [color, setColor] = useState<NoteColor>(note.color);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="absolute inset-0 z-30 flex items-end justify-center bg-black/30 p-3 sm:items-center" role="dialog" aria-modal="true" aria-label="Comment on highlight" data-testid="comment-editor">
      <div className="w-full max-w-md space-y-3 rounded-2xl bg-white p-4 shadow-xl dark:bg-dark-card">
        <p className="rounded-lg px-2 py-1 text-sm" style={{ background: COLOR_DOT[color] + "55" }}>{note.quote.length > 240 ? `${note.quote.slice(0, 240)}…` : note.quote}</p>
        <label className="block text-xs font-bold text-muted">Your comment
          <textarea autoFocus value={comment} maxLength={3000} onChange={(e) => setComment(e.target.value)} className="mt-1 min-h-24 w-full rounded-lg border border-line bg-white p-2 text-sm text-ink dark:bg-dark-bg dark:text-dark-text" data-testid="comment-text" />
        </label>
        <div className="flex items-center gap-2">
          {COLORS.map((c) => <button key={c} type="button" onClick={() => setColor(c)} aria-label={c} aria-pressed={color === c} className={`h-6 w-6 rounded-full border ${color === c ? "ring-2 ring-slate" : "border-black/10"}`} style={{ background: COLOR_DOT[c] }} />)}
          <button type="button" onClick={onDelete} className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm font-bold text-rose hover:bg-mist"><Trash2 className="h-4 w-4" /> Delete</button>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl border border-line px-4 py-2 text-sm font-bold">Cancel</button>
          <button type="button" onClick={() => onSave({ ...note, comment: comment.trim(), color })} className="rounded-xl bg-slate px-4 py-2 text-sm font-black text-white" data-testid="comment-save">Save</button>
        </div>
      </div>
    </div>
  );
}

function NoteEditor({ note, isNew, onSave, onDelete, onClose }: { note: Note; isNew: boolean; onSave: (n: Note) => void; onDelete: () => void; onClose: () => void }) {
  const [label, setLabel] = useState(note.label);
  const [text, setText] = useState(note.comment);
  const [image, setImage] = useState(note.image);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  const empty = !label.trim() && !text.trim() && !image;
  return (
    <div className="absolute inset-0 z-30 flex items-end justify-center overflow-y-auto bg-black/30 p-3 sm:items-center" role="dialog" aria-modal="true" aria-label="Side note" data-testid="note-editor">
      <div className="w-full max-w-md space-y-3 rounded-2xl bg-white p-4 shadow-xl dark:bg-dark-card">
        <h2 className="text-base font-black">{isNew ? "New note" : "Edit note"}{note.page ? ` · page ${note.page}` : ""}</h2>
        <input aria-label="Note title" placeholder="Title (optional)" maxLength={200} value={label} onChange={(e) => setLabel(e.target.value)} className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink dark:bg-dark-bg dark:text-dark-text" data-testid="note-title" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {image && <img src={image} alt="Captured figure" className="max-h-56 w-full rounded-lg border border-line object-contain" data-testid="note-image" />}
        <textarea autoFocus aria-label="Note text" placeholder="Write your note…" maxLength={3000} value={text} onChange={(e) => setText(e.target.value)} className="min-h-24 w-full rounded-lg border border-line bg-white p-2 text-sm text-ink dark:bg-dark-bg dark:text-dark-text" data-testid="note-text" />
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 font-bold hover:bg-mist">
            <ImagePlus className="h-4 w-4" /> {image ? "Change picture" : "Add a picture"}
            <input type="file" accept="image/*" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; const u = await figureFromBlob(f); if (u) { setImage(u); setProblem(""); } else setProblem("That picture is too big. Try a smaller one."); }} />
          </label>
          {image && <button type="button" onClick={() => setImage("")} className="rounded-lg border border-line px-3 py-1.5 font-bold">Remove picture</button>}
          {!isNew && <button type="button" onClick={onDelete} className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1.5 font-bold text-rose hover:bg-mist"><Trash2 className="h-4 w-4" /> Delete</button>}
        </div>
        {problem && <p role="alert" className="text-xs font-semibold text-rose">{problem}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl border border-line px-4 py-2 text-sm font-bold">Cancel</button>
          <button type="button" disabled={empty} onClick={() => onSave({ ...note, label: label.trim(), comment: text.trim(), image })} className="rounded-xl bg-slate px-4 py-2 text-sm font-black text-white disabled:opacity-40" data-testid="note-save">Save note</button>
        </div>
      </div>
    </div>
  );
}
