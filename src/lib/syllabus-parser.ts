import { DEFAULT_VERB_BANK, type BloomLevel } from "./assessment-framework";
import { sanitizePlainText } from "./sanitize";

export interface ParsedTopicDraft {
  moduleName: string;
  title: string;
  lectureHours: number;
  missingHours: boolean;
}

export interface ParsedCoDraft {
  code: string;
  statement: string;
  proposedBloomLevel: BloomLevel;
}

export interface SyllabusParseResult {
  topics: ParsedTopicDraft[];
  courseOutcomes: ParsedCoDraft[];
  hasMissingHours: boolean;
}

export interface FileExtractionResult {
  text: string;
  fileType: "pdf" | "docx" | "text";
  isScannedWarning: boolean;
  usedOcr: boolean;
  pageCount: number;
  /** PDF only: text could not be read directly and OCR has not been run yet */
  needsOcr?: boolean;
}

export type ExtractionStage = "checking file" | "loading PDF" | "reading text" | "rendering page" | "starting OCR" | "recognising page" | "reading Word file";

/** An extraction failure that says which step failed, for a useful message (instead of "Could not read file"). */
export class SyllabusExtractionError extends Error {
  constructor(public stage: ExtractionStage, detail: string) {
    super(`Failed while ${stage}: ${detail}`);
    this.name = "SyllabusExtractionError";
  }
}

const detailOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

const MAX_FILE_BYTES = 15 * 1024 * 1024; // 15 MB (SEC-27)
/** OCR runs on at most this many pages at once; teachers pick the pages of their course. */
export const MAX_OCR_PAGES = 15;

/**
 * SEC-27: Verify file type from magic bytes, never trust filename extension alone.
 */
async function detectMagicType(file: File): Promise<"pdf" | "docx" | "text" | "unknown"> {
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  // %PDF-
  if (header[0] === 0x25 && header[1] === 0x50 && header[2] === 0x44 && header[3] === 0x46) {
    return "pdf";
  }
  // PK\x03\x04 (ZIP-based .docx)
  if (header[0] === 0x50 && header[1] === 0x4b && header[2] === 0x03 && header[3] === 0x04) {
    return "docx";
  }
  if (file.type.startsWith("text/") || file.name.toLowerCase().endsWith(".txt")) {
    return "text";
  }
  return "unknown";
}

/**
 * Detects garbled PDF text caused by missing ToUnicode CMaps / custom font encodings:
 * replacement or control characters, private-use glyphs, or too few readable characters.
 */
export function isGarbledText(text: string): boolean {
  const nonWs = text.replace(/\s+/g, "");
  if (nonWs.length === 0) return true;
  if (/[\uFFFD\x00-\x08\x0B\x0C\x0E-\x1F\uE000-\uF8FF\u25A0-\u25AF]/.test(nonWs)) {
    const bad = (nonWs.match(/[\uFFFD\x00-\x08\x0B\x0C\x0E-\x1F\uE000-\uF8FF\u25A0-\u25AF]/g) ?? []).length;
    if (bad / nonWs.length > 0.02) return true;
  }
  const readableCount = (nonWs.match(/[A-Za-z0-9.,:;()\-/&%+'"]/g) ?? []).length;
  return readableCount / nonWs.length < 0.65;
}

/** pdf.js with every resource served from this site (SEC-25): worker, CMaps, fonts, decoders. */
async function openPdf(file: File) {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({
    data,
    cMapUrl: "/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    wasmUrl: "/pdfjs/wasm/",
    iccUrl: "/pdfjs/iccs/",
    isEvalSupported: false,
  } as Parameters<typeof pdfjs.getDocument>[0]);
  const doc = await task.promise;
  return Object.assign(doc, { close: () => task.destroy() });
}

async function readPages(doc: Awaited<ReturnType<typeof openPdf>>, onProgress?: (status: string) => void): Promise<string[]> {
  const pages: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    onProgress?.(`Reading text, page ${p} of ${doc.numPages}…`);
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    let line = "";
    const lines: string[] = [];
    for (const item of content.items) {
      if (!("str" in item)) continue;
      line += item.str;
      if (item.hasEOL) {
        lines.push(line);
        line = "";
      } else {
        line += " ";
      }
    }
    if (line.trim()) lines.push(line);
    pages.push(lines.map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n"));
  }
  return pages;
}

/** Raw text of every page of a PDF (study materials, SM-7). The caller cleans it. */
export async function readPdfPages(file: File, onProgress?: (status: string) => void): Promise<string[]> {
  const doc = await openPdf(file);
  try {
    return await readPages(doc, onProgress);
  } finally {
    await doc.close();
  }
}

/**
 * Browser-side extraction for PDF (pdf.js), Word (.docx via mammoth) or plain text, at zero
 * server cost (5.1). If a PDF has no readable text (scanned, or fonts without a Unicode map),
 * the result has needsOcr = true and the caller asks the teacher which pages to OCR
 * (ocrSyllabusPdf), so a long University syllabus is not OCR-ed page by page in full.
 */
export async function extractSyllabusFile(
  file: File,
  onProgress?: (status: string) => void
): Promise<FileExtractionResult> {
  if (file.size > MAX_FILE_BYTES) {
    throw new SyllabusExtractionError("checking file", "the file is larger than 15 MB.");
  }

  const kind = await detectMagicType(file);
  if (kind === "unknown") {
    throw new SyllabusExtractionError("checking file", "this is not a PDF, Word (.docx) or text file.");
  }

  if (kind === "text") {
    const text = sanitizePlainText(await file.text());
    return { text, fileType: "text", isScannedWarning: false, usedOcr: false, pageCount: 1 };
  }

  if (kind === "docx") {
    onProgress?.("Reading Word document…");
    try {
      const mammoth = await import("mammoth");
      const res = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
      const text = sanitizePlainText(res.value ?? "");
      return { text, fileType: "docx", isScannedWarning: text.length < 30, usedOcr: false, pageCount: 1 };
    } catch (e) {
      throw new SyllabusExtractionError("reading Word file", detailOf(e));
    }
  }

  onProgress?.("Opening PDF…");
  let doc: Awaited<ReturnType<typeof openPdf>>;
  try {
    doc = await openPdf(file);
  } catch (e) {
    throw new SyllabusExtractionError("loading PDF", detailOf(e));
  }

  let pages: string[];
  try {
    pages = await readPages(doc, onProgress);
  } catch (e) {
    await doc.close();
    throw new SyllabusExtractionError("reading text", detailOf(e));
  }
  await doc.close();

  const combined = sanitizePlainText(pages.join("\n"));
  const avgCharsPerPage = doc.numPages > 0 ? combined.length / doc.numPages : 0;
  const needsOcr = avgCharsPerPage < 40 || isGarbledText(combined);
  return {
    text: needsOcr ? "" : combined,
    fileType: "pdf",
    isScannedWarning: needsOcr,
    usedOcr: false,
    pageCount: doc.numPages,
    needsOcr,
  };
}

/**
 * OCR selected pages of a PDF in the browser with Tesseract.js (every file served locally).
 * Pages are 1-based and inclusive; at most MAX_OCR_PAGES at a time. Cancel with signal.
 */
export async function ocrSyllabusPdf(
  file: File,
  fromPage: number,
  toPage: number,
  onProgress?: (status: string, fraction: number) => void,
  signal?: AbortSignal
): Promise<string> {
  let doc: Awaited<ReturnType<typeof openPdf>>;
  try {
    doc = await openPdf(file);
  } catch (e) {
    throw new SyllabusExtractionError("loading PDF", detailOf(e));
  }
  const first = Math.max(1, Math.min(fromPage, doc.numPages));
  const last = Math.min(doc.numPages, Math.max(first, toPage), first + MAX_OCR_PAGES - 1);
  const total = last - first + 1;

  onProgress?.("Starting OCR…", 0);
  let worker: Awaited<ReturnType<(typeof import("tesseract.js"))["createWorker"]>>;
  try {
    const { createWorker } = await import("tesseract.js");
    worker = await createWorker("eng", 1, {
      workerPath: "/tesseract/worker.min.js",
      corePath: "/tesseract/",
      langPath: "/tesseract/lang",
      gzip: true,
      workerBlobURL: false,
    });
  } catch (e) {
    await doc.close();
    throw new SyllabusExtractionError("starting OCR", detailOf(e));
  }

  const out: string[] = [];
  try {
    for (let p = first; p <= last; p++) {
      if (signal?.aborted) throw new SyllabusExtractionError("recognising page", "cancelled.");
      const done = p - first;
      onProgress?.(`Rendering page ${p} (${done + 1} of ${total})…`, done / total);
      const canvas = document.createElement("canvas");
      try {
        const page = await doc.getPage(p);
        const viewport = page.getViewport({ scale: 2.0 }); // about 150–200 dpi for A4
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("canvas is not available in this browser.");
        await page.render({ canvasContext: ctx, viewport, canvas } as Parameters<typeof page.render>[0]).promise;
      } catch (e) {
        throw new SyllabusExtractionError("rendering page", `page ${p}: ${detailOf(e)}`);
      }
      onProgress?.(`Recognising text on page ${p} (${done + 1} of ${total})…`, (done + 0.5) / total);
      try {
        const result = await worker.recognize(canvas);
        out.push(result.data.text);
      } catch (e) {
        throw new SyllabusExtractionError("recognising page", `page ${p}: ${detailOf(e)}`);
      }
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    await worker.terminate();
    await doc.close();
  }
  onProgress?.("OCR finished.", 1);
  return sanitizePlainText(out.join("\n"));
}

/**
 * 3.10.3: Propose Bloom's level from CO action verb using Section 3.13.3 verb bank.
 */
export function proposeBloomLevelFromText(statement: string): BloomLevel {
  // A CO's level comes from its leading action verb ("Apply … to analyse …" is Apply, BL3),
  // so take the verb that appears first; on a tie, the higher level.
  const lower = statement.toLowerCase();
  let best: { index: number; level: BloomLevel } | null = null;
  for (const level of [6, 5, 4, 3, 2, 1] as BloomLevel[]) {
    for (const verb of DEFAULT_VERB_BANK[level]) {
      const m = new RegExp(`\\b${verb}\\b`, "i").exec(lower);
      if (m && (!best || m.index < best.index)) best = { index: m.index, level };
    }
  }
  return best?.level ?? 2;
}

/**
 * 3.10.2 & 3.10.3: Parse raw syllabus text into structured Modules/Topics (with lecture hours)
 * and Course Outcomes (CO1, CO2, ...).
 */
export function parseSyllabusText(rawText: string): SyllabusParseResult {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => sanitizePlainText(l))
    .filter((l) => l.length > 0);

  const topics: ParsedTopicDraft[] = [];
  const courseOutcomes: ParsedCoDraft[] = [];

  let currentModule = "Module 1";
  let currentHours: number | null = null;

  for (const line of lines) {
    // Match CO lines e.g. "CO1: Apply..." or "CO 2 - Design..."
    const coMatch = line.match(/^(CO\s*\d+)\s*[:\-–.]\s*(.+)$/i);
    if (coMatch) {
      const code = coMatch[1]!.replace(/\s+/g, "").toUpperCase();
      const statement = coMatch[2]!.trim();
      courseOutcomes.push({
        code,
        statement,
        proposedBloomLevel: proposeBloomLevelFromText(statement),
      });
      continue;
    }

    // Match Module / Unit headings e.g. "Module 1: Discrete-Time Signals (8 hours)" or "Unit II - Filters [6L]"
    const modMatch = line.match(/^(Module|Unit)\s*([IVX\d]+)\s*[:\-–.]?\s*(.*)$/i);
    if (modMatch) {
      const rest = modMatch[3] ?? "";
      const hoursMatch = rest.match(/(\d+)\s*(?:hours?|hrs?|L)\b/i);
      currentHours = hoursMatch ? Number(hoursMatch[1]) : null;
      const cleanTitle = rest.replace(/[\(\[]?\s*\d+\s*(?:hours?|hrs?|L)\s*[\)\]]?/gi, "").trim();
      currentModule = `${modMatch[1]} ${modMatch[2]}${cleanTitle ? `: ${cleanTitle}` : ""}`;
      continue;
    }

    // Topic lines (split on semicolons or bullet points)
    const parts = line
      .replace(/^[\-•*]\s*/, "")
      .split(/[;•]/)
      .map((p) => p.trim())
      .filter((p) => p.length >= 4);

    for (const part of parts) {
      const itemHoursMatch = part.match(/(\d+)\s*(?:hours?|hrs?|L)\b/i);
      const hrs = itemHoursMatch ? Number(itemHoursMatch[1]) : currentHours;
      topics.push({
        moduleName: currentModule,
        title: part.replace(/[\(\[]?\s*\d+\s*(?:hours?|hrs?|L)\s*[\)\]]?/gi, "").trim(),
        lectureHours: hrs ?? 2,
        missingHours: hrs === null,
      });
    }
  }

  return {
    topics,
    courseOutcomes,
    hasMissingHours: topics.some((t) => t.missingHours),
  };
}
