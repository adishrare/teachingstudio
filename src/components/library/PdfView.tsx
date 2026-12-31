"use client";

/** Library reader, PDF: one page at a time with selectable text and coloured highlights. */
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { COLOR_FILL, rectsToFractions, type Note, type Rect } from "@/lib/library-notes";
import type { ViewerHandle, PendingSelection } from "./viewer-types";

interface Props {
  blob: Blob;
  page: number;
  zoom: number;
  notes: Note[];
  onPage: (n: number) => void;
  onLoaded: (pages: number) => void;
  onSelect: (s: PendingSelection | null) => void;
  onHit: (id: string) => void;
  onError: (m: string) => void;
}

type PdfDoc = import("pdfjs-dist").PDFDocumentProxy;

export const PdfView = forwardRef<ViewerHandle, Props>(function PdfView({ blob, page, zoom, notes, onPage, onLoaded, onSelect, onHit, onError }, ref) {
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [width, setWidth] = useState(800);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const wrap = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLDivElement>(null);

  useImperativeHandle(ref, () => ({
    next: () => doc && onPage(Math.min(doc.numPages, page + 1)),
    prev: () => onPage(Math.max(1, page - 1)),
    goto: (t) => { const n = Number(t); if (Number.isFinite(n) && n >= 1) onPage(Math.floor(n)); },
  }), [doc, page, onPage]);

  useEffect(() => {
    let live = true;
    let task: { destroy: () => Promise<void> } | null = null;
    void (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const loading = pdfjs.getDocument({ data: bytes, cMapUrl: "/pdfjs/cmaps/", cMapPacked: true, standardFontDataUrl: "/pdfjs/standard_fonts/" } as Parameters<typeof pdfjs.getDocument>[0]);
        task = loading;
        const d = await loading.promise;
        if (!live) return;
        setDoc(d);
        onLoaded(d.numPages);
      } catch {
        if (live) onError("This PDF could not be opened. It may be damaged or locked with a password.");
      }
    })();
    return () => { live = false; void task?.destroy().catch(() => undefined); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blob]);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(260, el.clientWidth - 24)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!doc) return;
    let live = true;
    let render: { cancel: () => void } | null = null;
    let layer: { cancel: () => void } | null = null;
    void (async () => {
      const pdfjs = await import("pdfjs-dist");
      const p = await doc.getPage(Math.min(Math.max(1, page), doc.numPages));
      if (!live) return;
      const base = p.getViewport({ scale: 1 });
      const scale = (width / base.width) * zoom;
      const vp = p.getViewport({ scale });
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const c = canvas.current;
      const t = text.current;
      if (!c || !t) return;
      c.width = Math.floor(vp.width * dpr);
      c.height = Math.floor(vp.height * dpr);
      c.style.width = `${Math.floor(vp.width)}px`;
      c.style.height = `${Math.floor(vp.height)}px`;
      setSize({ w: Math.floor(vp.width), h: Math.floor(vp.height) });
      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const r = p.render({ canvasContext: ctx, viewport: vp, canvas: c } as Parameters<typeof p.render>[0]);
      render = r;
      t.replaceChildren();
      t.style.setProperty("--total-scale-factor", String(vp.scale));
      const tl = new pdfjs.TextLayer({ textContentSource: p.streamTextContent(), container: t, viewport: vp });
      layer = tl;
      try { await Promise.all([r.promise, tl.render()]); } catch { /* a newer page replaced this one */ }
    })();
    return () => { live = false; render?.cancel(); layer?.cancel(); };
  }, [doc, page, width, zoom]);

  /** A selection ended inside the page: offer to highlight it. A plain click on a highlight opens it. */
  function released(e: React.PointerEvent) {
    const b = box.current;
    if (!b) return;
    const sel = window.getSelection();
    const pb = b.getBoundingClientRect();
    if (sel && !sel.isCollapsed && sel.rangeCount && text.current?.contains(sel.anchorNode)) {
      const boxes = Array.from(sel.getRangeAt(0).getClientRects()).map((r) => ({ left: r.left, top: r.top, width: r.width, height: r.height }));
      const rects = rectsToFractions(boxes, { left: pb.left, top: pb.top, width: pb.width, height: pb.height });
      const quote = sel.toString().replace(/\s+/g, " ").trim();
      if (rects.length && quote) return onSelect({ kind: "pdf", page, rects, quote, location: String(page) });
    }
    const fx = (e.clientX - pb.left) / pb.width;
    const fy = (e.clientY - pb.top) / pb.height;
    const hit = notes.find((n) => n.kind === "highlight" && n.page === page && n.rects.some(([x, y, w, h]) => fx >= x && fx <= x + w && fy >= y && fy <= y + h));
    if (hit) onHit(hit.id);
    else onSelect(null);
  }

  const marks = notes.filter((n) => n.kind === "highlight" && n.page === page);
  return (
    <div ref={wrap} className="flex h-full justify-center overflow-auto bg-mist/60 p-3 dark:bg-dark-bg" data-testid="pdf-view">
      {!doc && <p role="status" className="p-6 text-sm text-muted">Opening…</p>}
      <div ref={box} onPointerUp={released} className="relative mx-auto h-fit bg-white shadow-md" style={{ width: size.w || undefined, height: size.h || undefined, display: doc ? "block" : "none" }} data-testid="pdf-page">
        <canvas ref={canvas} className="block" />
        <div className="pointer-events-none absolute inset-0" aria-hidden>
          {marks.flatMap((n) => n.rects.map((r: Rect, i) => (
            <div key={`${n.id}-${i}`} className="absolute" data-testid="pdf-highlight" style={{ left: `${r[0] * 100}%`, top: `${r[1] * 100}%`, width: `${r[2] * 100}%`, height: `${r[3] * 100}%`, background: COLOR_FILL[n.color], mixBlendMode: "multiply", borderBottom: n.comment ? "2px solid rgba(0,0,0,0.45)" : undefined }} />
          )))}
        </div>
        <div ref={text} className="lib-text" />
      </div>
    </div>
  );
});
