"use client";

/** The Library reader: the book on the left, bookmarks, highlights and contents on the right. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Bookmark, BookmarkCheck, ChevronLeft, ChevronRight, Highlighter, Maximize2, Minimize2, Minus, PanelRight, Plus, Trash2, X } from "lucide-react";
import { PdfView } from "./PdfView";
import { EpubView } from "./EpubView";
import type { PendingSelection, TocEntry, ViewerHandle } from "./viewer-types";
import { COLORS, COLOR_DOT, getNoteStore, localPosition, noteTitle, type Note, type NoteColor } from "@/lib/library-notes";
import type { LibraryItem } from "@/lib/library";

type Tab = "marks" | "highlights" | "contents";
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
  const [start, setStart] = useState<string | null>(null);
  const saved = useRef<ReturnType<typeof setTimeout> | null>(null);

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
      if (e.key === "ArrowRight" || e.key === "PageDown") viewer.current?.next();
      if (e.key === "ArrowLeft" || e.key === "PageUp") viewer.current?.prev();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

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

  const base = (): Pick<Note, "id" | "itemId" | "createdAt" | "comment" | "label" | "rects" | "quote"> => ({ id: crypto.randomUUID(), itemId: item.id, createdAt: new Date().toISOString(), comment: "", label: "", rects: [], quote: "" });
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
        <button type="button" className={btn} onClick={() => setPanel((p) => !p)} aria-pressed={panel} aria-label="Notes panel"><PanelRight className="h-4 w-4" /></button>
        <button type="button" className={btn} onClick={toggleFull} aria-pressed={full} aria-label={full ? "Leave full screen" : "Full screen"} data-testid="fullscreen">{full ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}</button>
      </div>
      {error && <p role="alert" className="border-b border-line bg-rose/10 px-3 py-2 text-sm font-semibold text-rose">{error}</p>}

      <div className="relative flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          {start !== null && (isPdf
            ? <PdfView ref={viewer} blob={blob} page={page} zoom={zoom} notes={notes} onPage={setPage} onLoaded={setPages} onSelect={setPending} onHit={setEditing} onError={setError} />
            : <EpubView ref={viewer} blob={blob} start={start} zoom={zoom} notes={notes} onLoaded={setToc} onRelocate={(c, l) => { setCfi(c); setChapter(l); remember(c); }} onSelect={setPending} onHit={setEditing} onError={setError} />)}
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
              {([["highlights", `Highlights ${highs.length}`], ["marks", `Bookmarks ${marks.length}`], ...(isPdf ? [] : [["contents", "Contents"]])] as [Tab, string][]).map(([t, l]) => (
                <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`flex-1 px-2 py-2.5 ${tab === t ? "border-b-2 border-slate text-slate dark:border-sky dark:text-sky" : "text-muted"}`}>{l}</button>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {tab === "contents" && (toc.length ? <ul>{toc.map((t, i) => (
                <li key={i}><button type="button" onClick={() => viewer.current?.goto(t.href)} className="block w-full rounded-lg px-2 py-1.5 text-left text-sm hover:bg-mist dark:hover:bg-dark-bg" style={{ paddingLeft: 8 + t.depth * 14 }}>{t.label}</button></li>
              ))}</ul> : <p className="p-2 text-sm text-muted">This book has no contents list.</p>)}
              {tab === "marks" && (marks.length ? <ul className="space-y-1">{marks.map((n) => (
                <li key={n.id} className="flex items-center gap-1 rounded-lg hover:bg-mist dark:hover:bg-dark-bg" data-testid="bookmark-row">
                  <button type="button" onClick={() => go(n)} className="min-w-0 flex-1 truncate px-2 py-2 text-left text-sm">{noteTitle(n)}</button>
                  <button type="button" onClick={() => remove(n.id)} aria-label="Delete bookmark" className="p-2 text-muted hover:text-rose"><Trash2 className="h-4 w-4" /></button>
                </li>
              ))}</ul> : <p className="p-2 text-sm text-muted">No bookmarks yet. Use the bookmark button to mark a place.</p>)}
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
