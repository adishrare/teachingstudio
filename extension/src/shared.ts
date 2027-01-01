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

/** What the page in a signed-in Wingfold Edu tab lends the extension: a short-lived access token, never the refresh token. */
export interface LentSession { accessToken: string; expiresAt: number; email: string }

/** Reads the sign-in from the page's own storage value. Returns null when there is no usable one. */
export function sessionFromStorage(entries: [string, string | null][], now = Date.now()): LentSession | null {
  for (const [key, raw] of entries) {
    if (!/^sb-[a-z0-9]+-auth-token$/.test(key) || !raw) continue;
    try {
      const v = JSON.parse(raw) as { access_token?: unknown; expires_at?: unknown; user?: { email?: unknown } };
      const token = typeof v.access_token === "string" ? v.access_token : "";
      const exp = typeof v.expires_at === "number" ? v.expires_at * 1000 : 0;
      if (token.split(".").length === 3 && exp > now + 30_000) return { accessToken: token, expiresAt: exp, email: typeof v.user?.email === "string" ? v.user.email : "" };
    } catch { /* not a sign-in */ }
  }
  return null;
}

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
