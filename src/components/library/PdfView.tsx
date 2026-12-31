"use client";

/** Library reader, PDF: one page at a time with selectable text and coloured highlights. */
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { COLOR_FILL, erasePart, rectsToFractions, strokesNear, type Note, type Rect, type Stroke } from "@/lib/library-notes";
import type { ViewerHandle, PendingSelection, Tool, TocEntry } from "./viewer-types";

interface Props {
  blob: Blob;
  page: number;
  zoom: number;
  notes: Note[];
  tool: Tool;
  /** Pen strokes already drawn on this page. */
  strokes: Stroke[];
  onStrokes: (s: Stroke[]) => void;
  onCapture: (dataUrl: string) => void;
  onPage: (n: number) => void;
  onLoaded: (pages: number) => void;
  onToc: (toc: TocEntry[]) => void;
  onSelect: (s: PendingSelection | null) => void;
  onHit: (id: string) => void;
  onError: (m: string) => void;
}

type PdfDoc = import("pdfjs-dist").PDFDocumentProxy;
type Dest = string | unknown[] | null | undefined;

/** The page (1 based) a PDF destination points to. */
async function pageOf(doc: PdfDoc, dest: Dest): Promise<number | undefined> {
  try {
    const d = typeof dest === "string" ? await doc.getDestination(dest) : dest;
    if (!Array.isArray(d) || d[0] === null || d[0] === undefined) return undefined;
    const idx = typeof d[0] === "object" ? await doc.getPageIndex(d[0] as Parameters<PdfDoc["getPageIndex"]>[0]) : Number(d[0]);
    return Number.isFinite(idx) ? idx + 1 : undefined;
  } catch {
    return undefined;
  }
}

/** The book's own contents list (the PDF outline), flattened, each with its page. */
async function outline(doc: PdfDoc): Promise<TocEntry[]> {
  type Item = { title: string; dest: Dest; items?: Item[] };
  const raw = (await doc.getOutline()) as Item[] | null;
  const out: TocEntry[] = [];
  const walk = async (items: Item[], depth: number) => {
    for (const it of items) {
      if (out.length >= 600) return;
      const page = await pageOf(doc, it.dest);
      if (page) out.push({ label: it.title.trim() || `Page ${page}`, href: String(page), depth: Math.min(depth, 5), page });
      if (it.items?.length) await walk(it.items, depth + 1);
    }
  };
  await walk(raw ?? [], 0);
  return out;
}

export const PdfView = forwardRef<ViewerHandle, Props>(function PdfView({ blob, page, zoom, notes, tool, strokes, onStrokes, onCapture, onPage, onLoaded, onToc, onSelect, onHit, onError }, ref) {
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [width, setWidth] = useState(800);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const wrap = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const ink = useRef<HTMLCanvasElement>(null);
  const live = useRef<Stroke | null>(null);
  /** Strokes while the eraser is being dragged; saved once when the pointer is lifted. */
  const erasing = useRef<Stroke[] | null>(null);
  const [links, setLinks] = useState<{ x: number; y: number; w: number; h: number; page?: number; url?: string }[]>([]);
  const [frame, setFrame] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  useImperativeHandle(ref, () => ({
    next: () => doc && onPage(Math.min(doc.numPages, page + 1)),
    prev: () => onPage(Math.max(1, page - 1)),
    scrollBy: (dy) => wrap.current?.scrollBy({ top: dy, behavior: "smooth" }),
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
        void outline(d).then((t) => live && onToc(t)).catch(() => undefined);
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

  // A new page starts at its top.
  useEffect(() => { wrap.current?.scrollTo({ top: 0 }); }, [page]);

  useEffect(() => {
    if (!doc) return;
    let live = true;
    setLinks([]);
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
      // Links inside the page (a printed contents page, "see page 12") work like in any PDF reader.
      try {
        const anns = (await p.getAnnotations()) as { subtype: string; rect: number[]; dest?: Dest; url?: string; unsafeUrl?: string }[];
        const found: typeof links = [];
        for (const a of anns) {
          if (a.subtype !== "Link" || !a.rect) continue;
          const [m0, m1, m2, m3, m4, m5] = vp.transform as number[];
          const pt = (x: number, y: number) => [m0! * x + m2! * y + m4!, m1! * x + m3! * y + m5!] as const;
          const [[x1, y1], [x2, y2]] = [pt(a.rect[0]!, a.rect[1]!), pt(a.rect[2]!, a.rect[3]!)];
          const box = { x: Math.min(x1, x2) / vp.width, y: Math.min(y1, y2) / vp.height, w: Math.abs(x2 - x1) / vp.width, h: Math.abs(y2 - y1) / vp.height };
          const page = a.dest ? await pageOf(doc, a.dest) : undefined;
          const url = a.url ?? a.unsafeUrl;
          if (page) found.push({ ...box, page });
          else if (url && /^https?:\/\//i.test(url)) found.push({ ...box, url });
        }
        if (live) setLinks(found);
      } catch { if (live) setLinks([]); }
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

  // Draw the strokes (and the one being drawn) on the ink canvas.
  const paint = (extra?: Stroke | null) => {
    const c = ink.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const st of extra ? [...(erasing.current ?? strokes), extra] : erasing.current ?? strokes) {
      ctx.strokeStyle = st.c;
      ctx.lineWidth = Math.max(1, (st.w / 1000) * c.width);
      ctx.beginPath();
      st.p.forEach(([x, y], i) => (i ? ctx.lineTo(x * c.width, y * c.height) : ctx.moveTo(x * c.width, y * c.height)));
      if (st.p.length === 1) ctx.lineTo(st.p[0]![0] * c.width + 0.01, st.p[0]![1] * c.height);
      ctx.stroke();
    }
  };
  useEffect(() => { paint(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strokes, size]);

  const at = (e: React.PointerEvent): [number, number] => {
    const r = box.current!.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };
  /** Rub at a point: a whole stroke goes, or only the part under the eraser. The result is saved when the pointer is lifted. */
  const erase = (x: number, y: number) => {
    const base = erasing.current ?? strokes;
    let next = base;
    if (tool.kind === "eraser") { const hit = strokesNear(base, x, y, 0.012); if (hit.length) next = base.filter((_, i) => !hit.includes(i)); }
    else next = erasePart(base, x, y, tool.width / 1000);
    if (next !== base && (next.length !== base.length || next.some((st, i) => st !== base[i]))) { erasing.current = next; paint(); }
  };
  function down(e: React.PointerEvent) {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const [x, y] = at(e);
    if (tool.kind === "pen") { live.current = { c: tool.color, w: tool.width, p: [[x, y]] }; paint(live.current); }
    else if (tool.kind === "eraser" || tool.kind === "rub") erase(x, y);
    else if (tool.kind === "capture") setFrame({ x, y, w: 0, h: 0 });
  }
  function move(e: React.PointerEvent) {
    if (e.buttons === 0) return;
    const [x, y] = at(e);
    if (tool.kind === "pen" && live.current) { live.current.p.push([x, y]); paint(live.current); }
    else if (tool.kind === "eraser" || tool.kind === "rub") erase(x, y);
    else if (tool.kind === "capture" && frame) setFrame({ ...frame, w: x - frame.x, h: y - frame.y });
  }
  function up() {
    if (erasing.current) { const next = erasing.current; erasing.current = null; onStrokes(next); }
    if (tool.kind === "pen" && live.current) { const st = live.current; live.current = null; onStrokes([...strokes, st]); }
    if (tool.kind === "capture" && frame) {
      const f = { x: Math.min(frame.x, frame.x + frame.w), y: Math.min(frame.y, frame.y + frame.h), w: Math.abs(frame.w), h: Math.abs(frame.h) };
      setFrame(null);
      const c = canvas.current;
      if (c && f.w > 0.02 && f.h > 0.02) {
        const sx = f.x * c.width, sy = f.y * c.height, sw = f.w * c.width, sh = f.h * c.height;
        const k = Math.min(1, 900 / sw);
        const out = document.createElement("canvas");
        out.width = Math.max(1, Math.round(sw * k));
        out.height = Math.max(1, Math.round(sh * k));
        const ctx = out.getContext("2d");
        if (ctx) {
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, out.width, out.height);
          ctx.drawImage(c, sx, sy, sw, sh, 0, 0, out.width, out.height);
          // the pen marks on that part of the page come along
          if (ink.current) ctx.drawImage(ink.current, f.x * ink.current.width, f.y * ink.current.height, f.w * ink.current.width, f.h * ink.current.height, 0, 0, out.width, out.height);
          let q = 0.85, url = out.toDataURL("image/jpeg", q);
          while (url.length > 450000 && q > 0.4) { q -= 0.1; url = out.toDataURL("image/jpeg", q); }
          onCapture(url);
        }
      }
    }
  }

  const marks = notes.filter((n) => n.kind === "highlight" && n.page === page);
  return (
    <div ref={wrap} className="flex h-full justify-center overflow-auto bg-mist/60 p-3 dark:bg-dark-bg" data-testid="pdf-view">
      {!doc && <p role="status" className="p-6 text-sm text-muted">Opening…</p>}
      <div ref={box} onPointerUp={tool.kind === "none" ? released : undefined} className="relative mx-auto h-fit bg-white shadow-md" style={{ width: size.w || undefined, height: size.h || undefined, display: doc ? "block" : "none" }} data-testid="pdf-page">
        <canvas ref={canvas} className="block" />
        <div className="pointer-events-none absolute inset-0" aria-hidden>
          {marks.flatMap((n) => n.rects.map((r: Rect, i) => (
            <div key={`${n.id}-${i}`} className="absolute" data-testid="pdf-highlight" style={{ left: `${r[0] * 100}%`, top: `${r[1] * 100}%`, width: `${r[2] * 100}%`, height: `${r[3] * 100}%`, background: COLOR_FILL[n.color], mixBlendMode: "multiply", borderBottom: n.comment ? "2px solid rgba(0,0,0,0.45)" : undefined }} />
          )))}
        </div>
        <div ref={text} className="lib-text" />
        {tool.kind === "none" && links.map((l, i) => (
          <div key={i} role="link" tabIndex={0} title={l.page ? `Go to page ${l.page}` : "Open link"} data-testid="pdf-link" className="absolute cursor-pointer hover:bg-slate/10"
            style={{ left: `${l.x * 100}%`, top: `${l.y * 100}%`, width: `${l.w * 100}%`, height: `${l.h * 100}%` }}
            onClick={() => (l.page ? onPage(l.page) : l.url && window.open(l.url, "_blank", "noopener,noreferrer"))}
            onKeyDown={(e) => { if (e.key === "Enter") (l.page ? onPage(l.page) : l.url && window.open(l.url, "_blank", "noopener,noreferrer")); }} />
        ))}
        <canvas ref={ink} width={size.w || 1} height={size.h || 1} className="absolute inset-0" data-testid="ink"
          style={{ width: size.w || undefined, height: size.h || undefined, pointerEvents: tool.kind === "none" ? "none" : "auto", touchAction: "none", cursor: tool.kind === "pen" || tool.kind === "capture" ? "crosshair" : tool.kind === "eraser" || tool.kind === "rub" ? "cell" : "default" }}
          onPointerDown={tool.kind === "none" ? undefined : down} onPointerMove={tool.kind === "none" ? undefined : move} onPointerUp={tool.kind === "none" ? undefined : up} onPointerCancel={tool.kind === "none" ? undefined : up} />
        {frame && <div className="pointer-events-none absolute border-2 border-dashed border-slate bg-slate/10" style={{ left: `${Math.min(frame.x, frame.x + frame.w) * 100}%`, top: `${Math.min(frame.y, frame.y + frame.h) * 100}%`, width: `${Math.abs(frame.w) * 100}%`, height: `${Math.abs(frame.h) * 100}%` }} />}
      </div>
    </div>
  );
});
