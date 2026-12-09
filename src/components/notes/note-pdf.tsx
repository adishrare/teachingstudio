"use client";

/**
 * A class note as a PDF (A4) for Study Materials: the note is drawn off-screen exactly as students see
 * it (equations, diagrams, slide pages), captured, and cut into pages at blank lines so no line of
 * text is split. Libraries are loaded only when a PDF is made.
 */
import { createRoot } from "react-dom/client";
import { ClassNoteView, type SlideSource } from "./ClassNoteView";

const PAGE_W_PX = 794; // 210 mm at 96 dpi
const MARGIN_MM = 12;
const SCALE = 2;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wait until diagrams and slide pages have finished drawing (at most `maxMs`). */
async function settled(host: HTMLElement, maxMs = 15000): Promise<void> {
  const busy = () => /Drawing the diagram…|Loading the slide…|Loading slide/i.test(host.textContent ?? "") || host.querySelector("[data-loading='true']") !== null;
  const start = Date.now();
  await sleep(300);
  while (busy() && Date.now() - start < maxMs) await sleep(200);
  await (document as Document & { fonts?: { ready: Promise<unknown> } }).fonts?.ready;
  await sleep(200);
}

/** The row (in canvas pixels) to cut at: the lowest near-white row at or above `y`, searching up to `range`. */
export function cutRow(isBlank: (row: number) => boolean, y: number, range: number): number {
  for (let r = y; r > y - range && r > 0; r--) if (isBlank(r)) return r;
  return y;
}

export async function classNotePdf(
  md: string,
  opts: { title: string; footer: string; resolveSlide?: (pageId: string) => Promise<SlideSource> }
): Promise<{ blob: Blob; pages: number }> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas-pro"), import("jspdf")]);

  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  Object.assign(host.style, {
    position: "fixed",
    left: "-20000px",
    top: "0",
    width: `${PAGE_W_PX}px`,
    padding: "8px 0",
    background: "#ffffff",
    pointerEvents: "none",
  });
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    root.render(<ClassNoteView md={md} resolveSlide={opts.resolveSlide} className="note-light" />);
    await settled(host);

    const canvas = await html2canvas(host, { scale: SCALE, backgroundColor: "#ffffff", useCORS: true, logging: false });
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const usableW = pageW - 2 * MARGIN_MM;
    const usableH = pageH - 2 * MARGIN_MM - 6; // room for the footer
    const pxPerMm = canvas.width / usableW;
    const pagePx = Math.floor(usableH * pxPerMm);

    const isBlank = (row: number) => {
      const d = ctx.getImageData(0, row, canvas.width, 1).data;
      for (let i = 0; i < d.length; i += 16) if (d[i]! < 245 || d[i + 1]! < 245 || d[i + 2]! < 245) return false;
      return true;
    };

    let y = 0;
    let page = 0;
    while (y < canvas.height - 2) {
      let end = Math.min(canvas.height, y + pagePx);
      if (end < canvas.height) end = cutRow(isBlank, end, Math.floor(pagePx * 0.25));
      const slice = document.createElement("canvas");
      slice.width = canvas.width;
      slice.height = end - y;
      slice.getContext("2d")!.drawImage(canvas, 0, y, canvas.width, end - y, 0, 0, canvas.width, end - y);
      if (page > 0) pdf.addPage();
      pdf.addImage(slice.toDataURL("image/jpeg", 0.88), "JPEG", MARGIN_MM, MARGIN_MM, usableW, (end - y) / pxPerMm);
      page++;
      y = end;
    }
    for (let p = 1; p <= page; p++) {
      pdf.setPage(p);
      pdf.setFontSize(8);
      pdf.setTextColor(137, 94, 83);
      pdf.text(opts.footer.slice(0, 110), MARGIN_MM, pageH - 7);
      pdf.text(`Page ${p} of ${page}`, pageW - MARGIN_MM, pageH - 7, { align: "right" });
    }
    pdf.setProperties({ title: opts.title, creator: "EduLoom" });
    return { blob: pdf.output("blob"), pages: page };
  } finally {
    root.unmount();
    host.remove();
  }
}
