"use client";

/** Library reader, EPUB: reflowable pages (epubjs), with selectable text and coloured highlights. */
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { COLOR_FILL, type Note } from "@/lib/library-notes";
import type { PendingSelection, TocEntry, ViewerHandle } from "./viewer-types";

interface Props {
  blob: Blob;
  /** Where to start (a CFI), or empty for the beginning. */
  start: string;
  /** Text size in percent. */
  zoom: number;
  notes: Note[];
  onLoaded: (toc: TocEntry[]) => void;
  onRelocate: (cfi: string, label: string) => void;
  onSelect: (s: PendingSelection | null) => void;
  onHit: (id: string) => void;
  onError: (m: string) => void;
  /** In full screen: a left click turns to the next page and a right click to the previous one. */
  clickTurns?: boolean;
}

type Rendition = import("epubjs").Rendition;
type Book = import("epubjs").Book;
type NavItem = { label: string; href: string; subitems?: NavItem[] };

const flat = (items: NavItem[], depth = 0): TocEntry[] => items.flatMap((i) => [{ label: i.label.trim(), href: i.href, depth }, ...flat(i.subitems ?? [], depth + 1)]);

export const EpubView = forwardRef<ViewerHandle, Props>(function EpubView({ blob, start, zoom, notes, onLoaded, onRelocate, onSelect, onHit, onError, clickTurns }, ref) {
  const [ready, setReady] = useState(0);
  const host = useRef<HTMLDivElement>(null);
  const rendition = useRef<Rendition | null>(null);
  const toc = useRef<TocEntry[]>([]);
  const here = useRef({ location: "", label: "" });
  const applied = useRef(new Map<string, string>());
  const cb = useRef({ onSelect, onHit, onRelocate, clickTurns: false });
  cb.current = { onSelect, onHit, onRelocate, clickTurns: Boolean(clickTurns) };

  useImperativeHandle(ref, () => ({
    next: () => void rendition.current?.next(),
    prev: () => void rendition.current?.prev(),
    goto: (t) => void rendition.current?.display(t),
    here: () => ({ location: here.current.location, page: null, label: here.current.label }),
  }), []);

  useEffect(() => {
    let live = true;
    let book: Book | null = null;
    applied.current = new Map();
    void (async () => {
      try {
        const ePub = (await import("epubjs")).default;
        const buf = await blob.arrayBuffer();
        if (!live || !host.current) return;
        book = ePub(buf);
        const r = book.renderTo(host.current, { width: "100%", height: "100%", flow: "paginated", spread: "none" });
        rendition.current = r;
        r.themes.default({ body: { "line-height": "1.55 !important" }, "::selection": { background: "rgba(37,99,235,0.35)" } });
        r.on("relocated", (loc: { start: { cfi: string; href: string } }) => {
          const file = loc.start.href.split("#")[0]!;
          const entry = toc.current.find((t) => t.href.split("#")[0] === file);
          here.current = { location: loc.start.cfi, label: entry?.label ?? "" };
          cb.current.onRelocate(loc.start.cfi, here.current.label);
        });
        r.on("selected", (cfiRange: string, contents: { window: Window }) => {
          const sel = contents.window.getSelection();
          const quote = sel?.toString().replace(/\s+/g, " ").trim() ?? "";
          if (quote) cb.current.onSelect({ kind: "epub", quote, location: cfiRange });
        });
        r.on("click", (e: MouseEvent) => {
          cb.current.onSelect(null);
          const onLink = e.target instanceof Element && Boolean(e.target.closest("a"));
          const selecting = Boolean(e.view?.getSelection()?.toString());
          if (cb.current.clickTurns && e.button === 0 && !onLink && !selecting) void r.next();
        });
        r.hooks.content.register((contents: { document: Document }) => {
          contents.document.addEventListener("contextmenu", (e) => {
            if (!cb.current.clickTurns) return;
            e.preventDefault();
            void r.prev();
          });
        });
        // Pages here are columns, so every direction key moves by a page.
        r.on("keyup", (e: KeyboardEvent) => { if (["ArrowRight", "ArrowDown", "PageDown"].includes(e.key)) void r.next(); if (["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key)) void r.prev(); });
        await r.display(start || undefined);
        const nav = await book.loaded.navigation;
        if (!live) return;
        toc.current = flat(nav.toc as unknown as NavItem[]);
        onLoaded(toc.current);
        setReady((n) => n + 1);
      } catch {
        if (live) onError("This EPUB could not be opened. It may be damaged or protected.");
      }
    })();
    return () => {
      live = false;
      try { rendition.current?.destroy(); book?.destroy(); } catch { /* already gone */ }
      rendition.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blob]);

  useEffect(() => { rendition.current?.themes.fontSize(`${zoom}%`); }, [zoom]);

  // Keep the drawn highlights in step with the notes.
  useEffect(() => {
    const r = rendition.current;
    if (!r) return;
    const want = new Map(notes.filter((n) => n.kind === "highlight").map((n) => [n.id, n]));
    for (const [id, cfi] of applied.current) {
      const n = want.get(id);
      if (!n || n.location !== cfi) { try { r.annotations.remove(cfi, "highlight"); } catch { /* not drawn */ } applied.current.delete(id); }
    }
    for (const n of want.values()) {
      const drawn = applied.current.get(n.id) === n.location;
      if (drawn) continue;
      try {
        r.annotations.highlight(n.location, { id: n.id }, () => cb.current.onHit(n.id), "lib-hl", { fill: COLOR_FILL[n.color].replace(/rgba\((\d+),(\d+),(\d+),[^)]+\)/, "rgb($1,$2,$3)"), "fill-opacity": "0.4", "mix-blend-mode": "multiply" });
        applied.current.set(n.id, n.location);
      } catch { /* the place is not in a loaded chapter yet */ }
    }
  }, [notes, blob, ready]);

  return <div ref={host} className="h-full w-full bg-white" data-testid="epub-view" />;
});
