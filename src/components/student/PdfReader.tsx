"use client";

/**
 * The student's reader for study files. Everything is drawn into the page (pdf.js), so there is no
 * browser PDF toolbar to print or save from; Ctrl+P and Ctrl+S are turned off, a printout shows only a
 * notice, and every page carries a faint line with the teacher's name and the date the material was uploaded or published. Animations made with the
 * LaTeX animate package play on their page, as they do in the teacher's presenter.
 *
 * No web page can stop a screenshot or a photo of the screen; the watermark is what makes those traceable.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Maximize2, Minimize2, Minus, Pause, Play, Plus, X } from "lucide-react";
import { AnimLayer } from "@/components/present/AnimLayer";
import { Watermark } from "@/components/student/Watermark";
import { useFullscreen } from "@/components/student/useFullscreen";
import { scanAnimations, type PdfAnimation } from "@/lib/pdf-animations";

type Doc = import("pdfjs-dist").PDFDocumentProxy;
type PageProxy = import("pdfjs-dist").PDFPageProxy;

export interface ReaderFile {
  title: string;
  fileName: string;
  mimeType: string;
  blob: Blob;
}

const LabelContext = createContext("Wingfold Edu");
const useLabel = () => useContext(LabelContext);

const NOTICE = "Printing and saving are turned off for study material. Read it here in Wingfold Edu.";

/** Turns off Ctrl/Cmd+P and Ctrl/Cmd+S while something protected is open. */
export function useBlockPrinting(active: boolean, onBlocked?: () => void) {
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && ["p", "s"].includes(e.key.toLowerCase())) {
        e.preventDefault();
        onBlocked?.();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [active, onBlocked]);
}

function PageView({
  doc,
  n,
  width,
  anims,
  frames,
  cache,
  onVisible,
}: {
  doc: Doc;
  n: number;
  width: number;
  anims: PdfAnimation[];
  frames: Doc | null;
  cache: Map<string, ImageBitmap[]>;
  onVisible: (n: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [page, setPage] = useState<PageProxy | null>(null);
  const [near, setNear] = useState(false);
  const [play, setPlay] = useState(true);
  const mine = anims.filter((a) => a.page === n);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          setNear(e.isIntersecting);
          if (e.isIntersecting && e.intersectionRatio > 0.3) onVisible(n);
        }
      },
      { rootMargin: "900px 0px", threshold: [0, 0.3] },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [n, onVisible]);

  useEffect(() => {
    if (!near || page) return;
    let live = true;
    void doc.getPage(n).then((p) => live && setPage(p));
    return () => {
      live = false;
    };
  }, [near, page, doc, n]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !page) return;
    if (!near) {
      c.width = 1;
      c.height = 1;
      return;
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const vp = page.getViewport({ scale: (width * dpr) / (page.view[2]! - page.view[0]!) });
    c.width = Math.floor(vp.width);
    c.height = Math.floor(vp.height);
    const task = page.render({ canvas: c, canvasContext: c.getContext("2d")!, viewport: vp });
    task.promise.catch(() => undefined);
    return () => task.cancel();
  }, [page, near, width]);

  const ratio = page ? (page.view[2]! - page.view[0]!) / (page.view[3]! - page.view[1]!) : 4 / 3;
  return (
    <div ref={box} data-page={n} className="relative mx-auto mb-4 overflow-hidden rounded-md bg-white shadow-sm" style={{ width, aspectRatio: String(ratio) }}>
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" aria-label={`Page ${n}`} />
      {page && frames && mine.map((a) => <AnimLayer key={a.id} anim={a} view={page.view} frames={frames} cache={cache} play={play} />)}
      <Watermark label={useLabel()} />
      {mine.length > 0 && (
        <button
          type="button"
          onClick={() => setPlay((p) => !p)}
          aria-pressed={play}
          className="absolute right-2 top-2 z-20 inline-flex items-center gap-1.5 rounded-full bg-ink/80 px-3 py-1 text-xs font-bold text-white"
        >
          {play ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />} Animation
        </button>
      )}
    </div>
  );
}

export function StudentViewer({ file, label, onClose }: { file: ReaderFile; label: string; onClose: () => void }) {
  const isPdf = file.mimeType === "application/pdf" || file.fileName.toLowerCase().endsWith(".pdf");
  const isImage = file.mimeType.startsWith("image/");
  const [doc, setDoc] = useState<Doc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [frames, setFrames] = useState<Doc | null>(null);
  const [anims, setAnims] = useState<PdfAnimation[]>([]);
  const [zoom, setZoom] = useState(1);
  const [current, setCurrent] = useState(1);
  const [boxWidth, setBoxWidth] = useState(800);
  const [note, setNote] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const { full, toggle: toggleFull } = useFullscreen(dialog);
  const cache = useRef(new Map<string, ImageBitmap[]>());
  const [imgUrl, setImgUrl] = useState<string | null>(null);

  const blocked = useCallback(() => {
    setNote(true);
    window.setTimeout(() => setNote(false), 3500);
  }, []);
  useBlockPrinting(true, blocked);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (!isImage) return;
    const u = URL.createObjectURL(file.blob);
    setImgUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file, isImage]);

  useEffect(() => {
    if (!isPdf) return;
    let live = true;
    let task: { destroy: () => Promise<void> } | null = null;
    void (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
        const bytes = new Uint8Array(await file.blob.arrayBuffer());
        const opts = { cMapUrl: "/pdfjs/cmaps/", cMapPacked: true, standardFontDataUrl: "/pdfjs/standard_fonts/" };
        const loading = pdfjs.getDocument({ data: bytes.slice(), ...opts } as Parameters<typeof pdfjs.getDocument>[0]);
        task = loading;
        const d = await loading.promise;
        if (!live) return;
        setDoc(d);
        void scanAnimations(bytes).then(async (scan) => {
          if (!live || !scan.frameFile || !scan.animations.length) return;
          const f = await pdfjs.getDocument({ data: scan.frameFile, ...opts } as Parameters<typeof pdfjs.getDocument>[0]).promise;
          if (!live) return;
          setFrames(f);
          setAnims(scan.animations);
        });
      } catch {
        if (live) setError("This PDF could not be shown. Ask your teacher to upload it again.");
      }
    })();
    return () => {
      live = false;
      void task?.destroy().catch(() => undefined);
    };
  }, [file, isPdf]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    // Full screen works like a presentation: a whole slide fits the screen.
    const ro = new ResizeObserver(() => {
      const byWidth = el.clientWidth - 32;
      const byHeight = full ? Math.floor((el.clientHeight - 32) * (16 / 9)) : Infinity;
      setBoxWidth(Math.max(280, Math.min(full ? 2400 : 1000, byWidth, byHeight)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [full]);

  const width = Math.round(boxWidth * zoom);
  return (
    <LabelContext.Provider value={label}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-label={file.title} className={`student-protected fixed inset-0 z-50 flex flex-col bg-ink/70 dark:bg-black/70 ${full ? "p-0" : "p-2 sm:p-6"}`}>
        <div className={`mx-auto flex h-full w-full flex-col ${full ? "max-w-none rounded-none" : "max-w-6xl rounded-xl"} overflow-hidden bg-white shadow-xl dark:bg-dark-card`}>
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
            <p className="min-w-0 truncate font-semibold">{file.title}</p>
            <div className="flex shrink-0 items-center gap-2 text-sm">
              {doc && (
                <span className="tabular-nums text-muted" aria-live="polite">
                  Page {current} of {doc.numPages}
                </span>
              )}
              {isPdf && (
                <>
                  <button type="button" aria-label="Smaller" onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.2).toFixed(1)))} className="rounded-lg p-2 text-muted hover:bg-mist">
                    <Minus className="h-4 w-4" />
                  </button>
                  <button type="button" aria-label="Larger" onClick={() => setZoom((z) => Math.min(2, +(z + 0.2).toFixed(1)))} className="rounded-lg p-2 text-muted hover:bg-mist">
                    <Plus className="h-4 w-4" />
                  </button>
                </>
              )}
              <button type="button" onClick={toggleFull} aria-pressed={full} aria-label={full ? "Leave full screen" : "Full screen"} className="rounded-lg p-2 text-muted hover:bg-mist">
                {full ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
              <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-2 text-muted hover:bg-mist hover:text-ink">
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>
          <div ref={scroller} className="relative min-h-0 flex-1 select-none overflow-auto bg-mist/40 p-4" onContextMenu={(e) => e.preventDefault()}>
            {isPdf && !error && !doc && <p role="status" className="p-6 text-center text-sm text-muted">Opening…</p>}
            {error && <p role="alert" className="rounded-xl bg-peach-tint px-4 py-3 text-sm text-rose">{error}</p>}
            {doc && Array.from({ length: doc.numPages }, (_, i) => i + 1).map((n) => <PageView key={n} doc={doc} n={n} width={width} anims={anims} frames={frames} cache={cache.current} onVisible={setCurrent} />)}
            {isImage && imgUrl && (
              <div className="relative mx-auto w-fit">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={imgUrl} alt={file.title} draggable={false} className="mx-auto max-h-[80vh] w-auto object-contain" />
                <Watermark label={label} />
              </div>
            )}
            {!isPdf && !isImage && (
              <div className="flex h-full items-center justify-center p-8 text-center text-sm text-muted">
                This file type cannot be read inside Wingfold Edu. Ask your teacher for a PDF version.
              </div>
            )}
          </div>
          {note && (
            <p role="status" className="border-t border-line bg-butter-tint px-4 py-2 text-center text-sm">
              {NOTICE}
            </p>
          )}
        </div>
      </div>
    </LabelContext.Provider>
  );
}
