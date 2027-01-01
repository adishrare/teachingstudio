/**
 * Pieces shared by the extension's parts. Pure and tested (tests/unit/extension-shared.test.ts).
 */

/** The address of Wingfold Edu. Set when the extension is built (EXT_APP_URL); this is the pilot's. */
export const APP_URL = (typeof __APP_URL__ === "string" && __APP_URL__) || "https://teachingstudio.vercel.app";
declare const __APP_URL__: string | undefined;

/** A PDF the browser opened in a tab. */
export interface FoundPdf {
  /** The address of the PDF file itself. */
  url: string;
  /** The page that showed it (a publisher page, a search result), when it is a different page. */
  pageUrl: string;
  title: string;
  at: number;
}

/** Whether a web response is a PDF, from its headers and address. */
export function isPdfResponse(headers: { name: string; value?: string }[] | undefined, url: string): boolean {
  const h = (n: string) => headers?.find((x) => x.name.toLowerCase() === n)?.value?.toLowerCase() ?? "";
  const type = h("content-type");
  if (type.includes("application/pdf") || type.includes("application/x-pdf")) return true;
  const disposition = h("content-disposition");
  if (/filename\*?=.*\.pdf/.test(disposition)) return true;
  if (type.includes("application/octet-stream") || type.includes("binary/octet-stream")) {
    try { return /\.pdf$/i.test(new URL(url).pathname); } catch { return false; }
  }
  return false;
}

/** The storage key that remembers the PDF of a tab. */
export const tabKey = (tabId: number) => `pdf:${tabId}`;

/** A title from the tab: drops the viewer's own words and the address-like names. */
export function cleanTabTitle(title: string, url: string): string {
  const t = title.replace(/\s*[-|–]\s*(PDF\.js|Google Chrome|Microsoft Edge|Mozilla Firefox)\s*$/i, "").replace(/\.pdf$/i, "").trim();
  if (!t || /^https?:\/\//i.test(t) || t === url) return "";
  return t.slice(0, 300);
}

/** A file name from a title, safe for Google Drive and the desktop. */
export function pdfFileName(title: string, fallback = "paper"): string {
  const base = title.replace(/[^\p{L}\p{N} ._-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 100).replace(/[. ]+$/, "");
  return `${base || fallback}.pdf`;
}

/** Whether bytes start like a PDF file. */
export const looksLikePdf = (bytes: Uint8Array): boolean => bytes.length > 8 && String.fromCharCode(...bytes.subarray(0, 1024)).includes("%PDF-");
