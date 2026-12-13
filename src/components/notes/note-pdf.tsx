"use client";

/**
 * A class note as a PDF (A4) for Study Materials, laid out like a chapter of a textbook:
 *  - a chapter opener (Wingfold Edu mark, course, the note's title and outcomes box), serif text, numbered
 *    sections, equations and figures (the figures cut out of the teacher's slides);
 *  - pages broken between blocks, never through a figure, an equation, a table row or a box, and
 *    never right after a heading; a paragraph is split between lines only when moving it whole would
 *    leave much of the page empty;
 *  - a running head from page 2 (course · title), a footer with page numbers, and the Wingfold Edu bird
 *    watermark in the middle of every page.
 * The note is drawn off-screen exactly as students see it, captured, and placed page by page.
 * Libraries are loaded only when a PDF is made.
 */
import { createRoot } from "react-dom/client";
import { ClassNoteView, type SlideResolver } from "./ClassNoteView";
import { cutRow, pageBreaks, type Block } from "@/lib/page-breaks";

export { cutRow, pageBreaks, type Block };

const A4_W = 210;
const A4_H = 297;
const SIDE_MM = 20;
const TOP_MM = 20;
const BOTTOM_MM = 20;
const USABLE_W = A4_W - 2 * SIDE_MM;
const USABLE_H = A4_H - TOP_MM - BOTTOM_MM;
/** Text drawn at its natural size: 1 CSS pixel is 0.2646 mm. */
const PAGE_W_PX = Math.round(USABLE_W / 0.264583);
const SCALE = 2.5;
const BIRD = "/brand/eduloom-bird.png";
const COCOA: [number, number, number] = [114, 62, 49];
const MUTED: [number, number, number] = [137, 94, 83];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wait until diagrams and slide figures have finished drawing (at most `maxMs`). */
async function settled(host: HTMLElement, maxMs = 20000): Promise<void> {
  const busy = () => /Drawing the diagram…|Loading the slide…|Loading slide/i.test(host.textContent ?? "") || host.querySelector("[data-loading='true']") !== null;
  const start = Date.now();
  await sleep(300);
  while (busy() && Date.now() - start < maxMs) await sleep(200);
  await Promise.all(
    Array.from(host.querySelectorAll("img")).map((i) => (i.complete ? Promise.resolve() : new Promise((r) => ((i.onload = r), (i.onerror = r)))))
  );
  await (document as Document & { fonts?: { ready: Promise<unknown> } }).fonts?.ready;
  await sleep(200);
}

const KEEP = "figure, .note-math, .katex-display, tr, pre, img, svg, aside, blockquote, h1, h2, h3, h4, .note-opener";
const BLOCKS = `p, li, ${KEEP}, table, ul, ol, hr`;

/** The blocks of the drawn note, in canvas pixels. */
function measure(host: HTMLElement, scale: number): Block[] {
  const top = host.getBoundingClientRect().top;
  const out: Block[] = [];
  host.querySelectorAll<HTMLElement>(BLOCKS).forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.height <= 0) return;
    // Pieces inside a figure or a box move with it.
    const inKeep = el.parentElement?.closest("figure, aside, .note-math, tr, .note-opener");
    if (inKeep && inKeep !== el) return;
    const tag = el.tagName.toLowerCase();
    out.push({
      top: (r.top - top) * scale,
      bottom: (r.bottom - top) * scale,
      keep: el.matches(KEEP),
      heading: /^h[1-4]$/.test(tag),
    });
  });
  return out.sort((a, b) => a.top - b.top);
}

async function birdDataUrl(): Promise<{ url: string; ratio: number } | null> {
  try {
    const res = await fetch(BIRD);
    if (!res.ok) return null;
    const blob = await res.blob();
    const url = await new Promise<string>((ok, bad) => {
      const fr = new FileReader();
      fr.onload = () => ok(String(fr.result));
      fr.onerror = bad;
      fr.readAsDataURL(blob);
    });
    const ratio = await new Promise<number>((ok) => {
      const i = new Image();
      i.onload = () => ok(i.naturalHeight / Math.max(1, i.naturalWidth));
      i.onerror = () => ok(1);
      i.src = url;
    });
    return { url, ratio };
  } catch {
    return null;
  }
}

export interface NotePdfOptions {
  title: string;
  /** Footer and running head: "EC501 · The Z-transform · 2026-12-08". */
  footer: string;
  /** Shown in the chapter opener: "EC501 · Signals and Systems". */
  course?: string;
  /** "Prepared by" line in the opener (the teacher). */
  author?: string;
  resolveSlide?: SlideResolver;
}

export async function classNotePdf(md: string, opts: NotePdfOptions): Promise<{ blob: Blob; pages: number }> {
  const [{ default: html2canvas }, { jsPDF, GState }, bird] = await Promise.all([import("html2canvas-pro"), import("jspdf"), birdDataUrl()]);

  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  Object.assign(host.style, {
    position: "fixed",
    left: "-20000px",
    top: "0",
    width: `${PAGE_W_PX}px`,
    padding: "0",
    background: "#ffffff",
    pointerEvents: "none",
  });
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    root.render(
      <div className="note-pdf">
        <div className="note-opener">
          <div className="note-opener-brand">
            {bird && <img src={bird.url} alt="" className="note-opener-bird" />}
            <span className="note-opener-name">
              <span className="print-edu">Wingfold</span>
              <span className="print-loom"> Edu</span>
            </span>
            <span className="note-opener-kind">Class note</span>
          </div>
          {opts.course && <p className="note-opener-course">{opts.course}</p>}
        </div>
        <ClassNoteView md={md} resolveSlide={opts.resolveSlide} className="note-light note-print" />
        {opts.author && <p className="note-pdf-author">Prepared by {opts.author}</p>}
      </div>
    );
    await settled(host);
    const blocks = measure(host, SCALE);

    const canvas = await html2canvas(host, { scale: SCALE, backgroundColor: "#ffffff", useCORS: true, logging: false });
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait", compress: true });
    const pxPerMm = canvas.width / USABLE_W;
    const pagePx = Math.floor(USABLE_H * pxPerMm);

    const isBlank = (row: number) => {
      if (row < 0 || row >= canvas.height) return true;
      const d = ctx.getImageData(0, row, canvas.width, 1).data;
      for (let i = 0; i < d.length; i += 12) if (d[i]! < 246 || d[i + 1]! < 246 || d[i + 2]! < 246) return false;
      return true;
    };
    const cuts = pageBreaks(canvas.height, pagePx, blocks, (limit) => cutRow(isBlank, limit, Math.floor(pagePx * 0.4)));
    const starts = [0, ...cuts];
    const ends = [...cuts, canvas.height];

    let page = 0;
    for (let k = 0; k < starts.length; k++) {
      let y = Math.floor(starts[k]!);
      const end = Math.ceil(ends[k]!);
      // A page does not start with the white space left over from the page before.
      if (k > 0) for (let n = 0; n < 40 * SCALE && y < end - 1 && isBlank(y); n++) y++;
      if (end - y < 4) continue;
      const slice = document.createElement("canvas");
      slice.width = canvas.width;
      slice.height = end - y;
      slice.getContext("2d")!.drawImage(canvas, 0, y, canvas.width, end - y, 0, 0, canvas.width, end - y);
      if (page > 0) pdf.addPage();
      pdf.addImage(slice.toDataURL("image/jpeg", 0.92), "JPEG", SIDE_MM, TOP_MM, USABLE_W, (end - y) / pxPerMm, undefined, "FAST");
      page++;
    }

    for (let p = 1; p <= page; p++) {
      pdf.setPage(p);
      // Watermark: the Wingfold Edu bird, faint, in the middle of the page.
      if (bird) {
        const w = 105;
        const h = w * bird.ratio;
        pdf.saveGraphicsState();
        pdf.setGState(new GState({ opacity: 0.06 }));
        pdf.addImage(bird.url, "PNG", (A4_W - w) / 2, (A4_H - h) / 2, w, h, "eduloom-bird", "FAST");
        pdf.restoreGraphicsState();
      }
      pdf.setFont("helvetica", "normal");
      pdf.setDrawColor(227, 221, 216);
      pdf.setLineWidth(0.25);
      // Running head from page 2.
      if (p > 1) {
        pdf.setFontSize(8);
        pdf.setTextColor(...MUTED);
        pdf.text(opts.footer.slice(0, 95), SIDE_MM, 12);
        pdf.setTextColor(...COCOA);
        pdf.setFont("helvetica", "bold");
        pdf.text("Wingfold Edu", A4_W - SIDE_MM, 12, { align: "right" });
        pdf.setFont("helvetica", "normal");
        pdf.line(SIDE_MM, 14.2, A4_W - SIDE_MM, 14.2);
      }
      // Footer.
      pdf.line(SIDE_MM, A4_H - 13.5, A4_W - SIDE_MM, A4_H - 13.5);
      pdf.setFontSize(7.5);
      pdf.setTextColor(...MUTED);
      pdf.text("Wingfold Edu · Where teaching takes flight", SIDE_MM, A4_H - 9);
      pdf.setFontSize(8.5);
      pdf.setTextColor(...COCOA);
      pdf.text(`${p} / ${page}`, A4_W - SIDE_MM, A4_H - 9, { align: "right" });
    }
    pdf.setProperties({ title: opts.title, subject: opts.course ?? "", author: opts.author ?? "", creator: "Wingfold Edu" });
    return { blob: pdf.output("blob"), pages: page };
  } finally {
    root.unmount();
    host.remove();
  }
}
