/**
 * Reading an uploaded calendar: which way to read it is chosen from the quality of the document.
 *   text layer / Word / plain text with plenty of dates    -> "text": the text goes to the AI to structure
 *   scanned and OCR reads it with good confidence          -> "ocr_ai": browser OCR first, then the AI structures the text
 *   photo, low resolution or a crowded table OCR cannot read -> "ai_vision": the page images go straight to the AI
 * Everything here that does not touch the browser is pure and tested.
 */
import { extractSyllabusFile, openPdf } from "./syllabus-parser";

const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DATE_RES = [
  /\b\d{1,2}[./-]\d{1,2}[./-](?:\d{4}|\d{2})\b/g,
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s*(?:of\\s+)?${MONTH}\\b`, "gi"),
  new RegExp(`\\b${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`, "gi"),
];
/** How many date-looking strings the text has: a calendar worth reading has plenty. */
export function dateHits(text: string): number {
  return DATE_RES.reduce((n, re) => n + (text.match(re)?.length ?? 0), 0);
}

export type ReadRoute = "text" | "ocr_ai" | "ai_vision";
export interface RouteInput { kind: "text" | "docx" | "pdf" | "image"; text?: string; hasTextLayer?: boolean; ocrConfidence?: number; ocrText?: string }
export const MIN_DATES = 6;
export const MIN_OCR_CONFIDENCE = 70;

/** `need_ocr` means: read the pages with OCR and ask again with the result. */
export function chooseRoute(i: RouteInput): { route: ReadRoute | "need_ocr"; why: string } {
  if ((i.kind === "text" || i.kind === "docx" || (i.kind === "pdf" && i.hasTextLayer)) && dateHits(i.text ?? "") >= MIN_DATES) {
    return { route: "text", why: "The file has a clean text layer with plenty of dates, so its own text is used." };
  }
  if (i.ocrConfidence === undefined) {
    return i.kind === "text" || i.kind === "docx"
      ? { route: "text", why: "The text has few recognisable dates; the AI will still try, so check the result carefully." }
      : { route: "need_ocr", why: "The pages are read with OCR first to see how clear they are." };
  }
  if (i.ocrConfidence >= MIN_OCR_CONFIDENCE && dateHits(i.ocrText ?? "") >= MIN_DATES) {
    return { route: "ocr_ai", why: `OCR read the pages clearly (${Math.round(i.ocrConfidence)}% confidence), so the AI structures the OCR text.` };
  }
  return { route: "ai_vision", why: `OCR could not read the pages well (${Math.round(i.ocrConfidence)}% confidence or too few dates), so the AI looks at the page images itself.` };
}

export interface CalendarRead { route: ReadRoute; why: string; text: string; images: string[]; pages: number }

const MAX_PAGES = 5;
async function canvasOf(source: ImageBitmap | HTMLImageElement, maxSide: number): Promise<HTMLCanvasElement> {
  const w = "naturalWidth" in source ? source.naturalWidth : source.width, h = "naturalHeight" in source ? source.naturalHeight : source.height;
  const k = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  c.getContext("2d")!.drawImage(source, 0, 0, c.width, c.height);
  return c;
}
async function ocrCanvases(canvases: HTMLCanvasElement[], onProgress?: (s: string) => void): Promise<{ text: string; confidence: number }> {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, { workerPath: "/tesseract/worker.min.js", corePath: "/tesseract/", langPath: "/tesseract/lang", gzip: true, workerBlobURL: false });
  try {
    const texts: string[] = []; let sum = 0, n = 0;
    for (const [i, c] of canvases.entries()) {
      onProgress?.(`Reading page ${i + 1} of ${canvases.length} with OCR…`);
      const r = await worker.recognize(c);
      texts.push(r.data.text); sum += r.data.confidence * Math.max(1, r.data.text.length); n += Math.max(1, r.data.text.length);
    }
    return { text: texts.join("\n"), confidence: n ? sum / n : 0 };
  } finally { await worker.terminate(); }
}
const jpeg = (c: HTMLCanvasElement) => c.toDataURL("image/jpeg", 0.78).replace(/^data:image\/jpeg;base64,/, "");

/** Opens the file, picks the reading route from its quality, and returns what to send to the AI. Nothing is sent from here. */
export async function readCalendarFile(file: File, onProgress?: (status: string) => void): Promise<CalendarRead> {
  const isImage = /^image\/(png|jpe?g|webp)$/i.test(file.type);
  let canvases: HTMLCanvasElement[] = [];
  let pages = 1;
  if (isImage) {
    const bmp = await createImageBitmap(file);
    canvases = [await canvasOf(bmp, 2000)];
  } else {
    const ex = await extractSyllabusFile(file, onProgress);
    pages = ex.pageCount;
    const first = chooseRoute({ kind: ex.fileType === "pdf" ? "pdf" : ex.fileType === "docx" ? "docx" : "text", text: ex.text, hasTextLayer: !ex.needsOcr });
    if (first.route === "text") return { route: "text", why: first.why, text: ex.text, images: [], pages };
    if (ex.fileType !== "pdf") return { route: "text", why: first.why, text: ex.text, images: [], pages };
    onProgress?.("Opening the pages…");
    const doc = await openPdf(file);
    try {
      for (let p = 1; p <= Math.min(doc.numPages, MAX_PAGES); p++) {
        const page = await doc.getPage(p);
        const viewport = page.getViewport({ scale: 2 });
        const c = document.createElement("canvas");
        c.width = Math.floor(viewport.width); c.height = Math.floor(viewport.height);
        await page.render({ canvasContext: c.getContext("2d")!, viewport, canvas: c } as Parameters<typeof page.render>[0]).promise;
        canvases.push(c);
      }
    } finally { await doc.close(); }
  }
  const ocr = await ocrCanvases(canvases, onProgress);
  const picked = chooseRoute({ kind: isImage ? "image" : "pdf", ocrConfidence: ocr.confidence, ocrText: ocr.text });
  const route: ReadRoute = picked.route === "ocr_ai" ? "ocr_ai" : "ai_vision";
  const images = route === "ai_vision" ? await Promise.all(canvases.map(async (c) => jpeg(await canvasOf(c as unknown as HTMLImageElement, 1500) ))) : [];
  return { route, why: picked.why, text: route === "ocr_ai" ? ocr.text : "", images, pages };
}
