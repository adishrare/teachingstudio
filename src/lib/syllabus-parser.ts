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
}

const MAX_FILE_BYTES = 15 * 1024 * 1024; // 15 MB (SEC-27)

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
 * Detects garbled PDF text caused by missing ToUnicode CMaps / custom font encodings.
 */
export function isGarbledText(text: string): boolean {
  const nonWs = text.replace(/\s+/g, "");
  if (nonWs.length === 0) return true;
  if (/[\uFFFD\x00-\x08\x0B\x0C\x0E-\x1F]/.test(nonWs)) return true;
  const readableCount = (nonWs.match(/[A-Za-z0-9.,:;()\-/&%+'"]/g) ?? []).length;
  return readableCount / nonWs.length < 0.65;
}

/**
 * Browser-side extraction for PDF (pdfjs-dist + Tesseract.js OCR fallback),
 * Word (.docx via mammoth), or plain text. Runs 100% in the browser at zero server cost (5.1).
 */
export async function extractSyllabusFile(
  file: File,
  onProgress?: (status: string) => void
): Promise<FileExtractionResult> {
  if (file.size > MAX_FILE_BYTES) {
    throw new Error("File exceeds the 15 MB limit.");
  }

  const kind = await detectMagicType(file);
  if (kind === "unknown") {
    throw new Error("Unsupported or invalid file content. Upload a valid PDF, Word (.docx), or .txt file.");
  }

  if (kind === "text") {
    const text = sanitizePlainText(await file.text());
    return { text, fileType: "text", isScannedWarning: false, usedOcr: false, pageCount: 1 };
  }

  if (kind === "docx") {
    onProgress?.("Extracting Word document...");
    const mammoth = await import("mammoth");
    const arrayBuffer = await file.arrayBuffer();
    const res = await mammoth.extractRawText({ arrayBuffer });
    const text = sanitizePlainText(res.value ?? "");
    return { text, fileType: "docx", isScannedWarning: text.length < 30, usedOcr: false, pageCount: 1 };
  }

  // PDF extraction using pdfjs-dist (worker served locally from public/ to comply with strict CSP SEC-25)
  onProgress?.("Reading PDF pages...");
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data }).promise;
  const pages: string[] = [];

  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const pageText = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    pages.push(pageText);
  }

  const combined = sanitizePlainText(pages.join("\n"));
  const avgCharsPerPage = doc.numPages > 0 ? combined.length / doc.numPages : 0;
  const needsOcr = avgCharsPerPage < 40 || isGarbledText(combined);

  if (!needsOcr) {
    return {
      text: combined,
      fileType: "pdf",
      isScannedWarning: false,
      usedOcr: false,
      pageCount: doc.numPages,
    };
  }

  // 3.10.1 & 5.1: Scanned or garbled-font PDF -> run browser-side Tesseract.js OCR
  onProgress?.("Scanned or custom-encoded PDF detected — starting browser OCR...");
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, {
    workerPath: "/tesseract/worker.min.js",
    corePath: "/tesseract/",
    workerBlobURL: false,
  });
  const ocrPages: string[] = [];
  const maxOcrPages = Math.min(doc.numPages, 15);

  try {
    for (let p = 1; p <= maxOcrPages; p++) {
      onProgress?.(`Running browser OCR on page ${p} of ${maxOcrPages}...`);
      const page = await doc.getPage(p);
      const viewport = page.getViewport({ scale: 2.0 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;

      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      const result = await worker.recognize(canvas);
      ocrPages.push(result.data.text);
    }
  } finally {
    await worker.terminate();
  }

  const ocrCombined = sanitizePlainText(ocrPages.join("\n"));
  return {
    text: ocrCombined,
    fileType: "pdf",
    isScannedWarning: true,
    usedOcr: true,
    pageCount: doc.numPages,
  };
}

/**
 * 3.10.3: Propose Bloom's level from CO action verb using Section 3.13.3 verb bank.
 */
export function proposeBloomLevelFromText(statement: string): BloomLevel {
  const lower = statement.toLowerCase();
  for (const level of [6, 5, 4, 3, 2, 1] as BloomLevel[]) {
    const verbs = DEFAULT_VERB_BANK[level];
    for (const verb of verbs) {
      if (new RegExp(`\\b${verb}\\b`, "i").test(lower)) {
        return level;
      }
    }
  }
  return 2;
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
