/** Library: reading a PDF or EPUB for its own details and a cover, and sending it to Google Drive. Runs in the browser. */
import JSZip from "jszip";
import { driveDownload, driveUploadLibrary } from "./google-drive";
import { findIdentifiers, type LibraryKind } from "./library-metadata";
import type { LibraryFileType } from "./library";

export const MAX_FILE_BYTES = 200 * 1024 * 1024;

export function fileTypeOf(f: { name: string; type?: string }): LibraryFileType | null {
  if (/\.pdf$/i.test(f.name) || f.type === "application/pdf") return "pdf";
  if (/\.epub$/i.test(f.name) || f.type === "application/epub+zip") return "epub";
  return null;
}

export interface FileDetails {
  title?: string;
  authors: string[];
  isbn?: string;
  doi?: string;
  year?: number;
  publisher?: string;
  language?: string;
  subjects: string[];
  pages?: number;
  /** A small JPEG picture of the first page or the book's own cover (a data address). */
  cover?: string;
  kind?: LibraryKind;
}

// ---------------------------------------------------------------------------------------------
// The EPUB's package file (pure, tested)
// ---------------------------------------------------------------------------------------------

const decode = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
function all(xml: string, tag: string): { attrs: string; text: string }[] {
  const re = new RegExp(`<(?:[a-z0-9]+:)?${tag}\\b([^>]*)>([\\s\\S]*?)</(?:[a-z0-9]+:)?${tag}>`, "gi");
  return [...xml.matchAll(re)].map((m) => ({ attrs: m[1] ?? "", text: decode(m[2] ?? "") }));
}
const attr = (attrs: string, name: string) => attrs.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*["']([^"']*)["']`, "i"))?.[1] ?? "";

export interface OpfDetails { title: string; authors: string[]; identifiers: string[]; publisher: string; date: string; language: string; subjects: string[]; coverHref: string }

/** Title, authors and the rest from an EPUB's .opf package file; coverHref is relative to that file. */
export function parseOpf(xml: string): OpfDetails {
  const manifest = [...xml.matchAll(/<item\b([^>]*?)\/?>/gi)].map((m) => ({ id: attr(m[1]!, "id"), href: attr(m[1]!, "href"), props: attr(m[1]!, "properties"), type: attr(m[1]!, "media-type") }));
  const metas = [...xml.matchAll(/<meta\b([^>]*?)\/?>/gi)].map((m) => m[1]!);
  const coverId = metas.map((a) => (attr(a, "name").toLowerCase() === "cover" ? attr(a, "content") : "")).find(Boolean) ?? "";
  const cover =
    manifest.find((i) => /(^|\s)cover-image(\s|$)/.test(i.props)) ??
    manifest.find((i) => coverId && i.id === coverId && /^image\//.test(i.type)) ??
    manifest.find((i) => /^image\//.test(i.type) && /cover/i.test(`${i.id} ${i.href}`));
  return {
    title: all(xml, "title")[0]?.text ?? "",
    authors: all(xml, "creator").map((c) => c.text).filter(Boolean),
    identifiers: all(xml, "identifier").map((c) => c.text).filter(Boolean),
    publisher: all(xml, "publisher")[0]?.text ?? "",
    date: all(xml, "date")[0]?.text ?? "",
    language: all(xml, "language")[0]?.text ?? "",
    subjects: all(xml, "subject").map((c) => c.text).filter(Boolean),
    coverHref: cover?.href ?? "",
  };
}

const joinPath = (dir: string, href: string) => {
  const parts = `${dir}/${href}`.split("/");
  const out: string[] = [];
  for (const p of parts) {
    if (p === "..") out.pop();
    else if (p && p !== ".") out.push(decodeURIComponent(p));
  }
  return out.join("/");
};

// ---------------------------------------------------------------------------------------------
// Pictures
// ---------------------------------------------------------------------------------------------

/** Shrink a picture to a small JPEG data address (about 10 to 40 KB). */
export async function toCoverDataUrl(blob: Blob, width = 240, maxChars = 120000, hardCap = 150000): Promise<string | undefined> {
  try {
    const bmp = await createImageBitmap(blob);
    const w = Math.min(width, bmp.width);
    const h = Math.round((bmp.height * w) / bmp.width);
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    if (!ctx) return undefined;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    let q = 0.78;
    let url = c.toDataURL("image/jpeg", q);
    while (url.length > maxChars && q > 0.35) { q -= 0.1; url = c.toDataURL("image/jpeg", q); }
    return url.length <= hardCap ? url : undefined;
  } catch {
    return undefined;
  }
}

/** A cover the person chose from their device. */
export const coverFromFile = (f: File) => toCoverDataUrl(f, 240);

// ---------------------------------------------------------------------------------------------
// Reading the file
// ---------------------------------------------------------------------------------------------

async function pdfDetails(file: File): Promise<FileDetails> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data, cMapUrl: "/pdfjs/cmaps/", cMapPacked: true, standardFontDataUrl: "/pdfjs/standard_fonts/" } as Parameters<typeof pdfjs.getDocument>[0]).promise;
  const out: FileDetails = { authors: [], subjects: [], pages: doc.numPages };
  try {
    const meta = (await doc.getMetadata()).info as Record<string, unknown>;
    const t = String(meta.Title ?? "").trim();
    if (t && !/^(untitled|microsoft word)/i.test(t) && t.length > 2) out.title = t;
    const a = String(meta.Author ?? "").trim();
    if (a) out.authors = a.split(/[;,&]|\band\b/i).map((x) => x.trim()).filter(Boolean).slice(0, 20);
    const sub = String(meta.Keywords ?? "").trim();
    if (sub) out.subjects = sub.split(/[;,]/).map((x) => x.trim()).filter(Boolean).slice(0, 10);
    const y = String(meta.CreationDate ?? "").match(/D:(\d{4})/);
    if (y) out.year = Number(y[1]);
  } catch {
    /* the file has no details of its own */
  }
  // ISBN and DOI usually sit on the first pages (title page, copyright page) or the last.
  let text = "";
  const pages = Array.from(new Set([1, 2, 3, 4, Math.max(1, doc.numPages - 1), doc.numPages].filter((n) => n >= 1 && n <= doc.numPages)));
  for (const n of pages) {
    try {
      const tc = await (await doc.getPage(n)).getTextContent();
      text += ` ${tc.items.map((i) => ("str" in i ? i.str : "")).join(" ")}`;
    } catch {
      /* skip the page */
    }
  }
  const ids = findIdentifiers(text);
  if (ids.isbn) out.isbn = ids.isbn;
  if (ids.doi) out.doi = ids.doi;
  if (ids.doi && !ids.isbn) out.kind = "paper";
  if (doc.numPages <= 40 && !ids.isbn) out.kind = out.kind ?? "paper";
  try {
    const page = await doc.getPage(1);
    const vp0 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: 360 / vp0.width });
    const c = document.createElement("canvas");
    c.width = Math.round(vp.width);
    c.height = Math.round(vp.height);
    await page.render({ canvasContext: c.getContext("2d")!, viewport: vp, canvas: c } as Parameters<typeof page.render>[0]).promise;
    const blob: Blob | null = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.8));
    if (blob) out.cover = await toCoverDataUrl(blob, 240);
  } catch {
    /* no cover from the first page */
  }
  void (doc as unknown as { cleanup?: () => unknown }).cleanup?.();
  return out;
}

async function epubDetails(file: File): Promise<FileDetails> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const container = await zip.file("META-INF/container.xml")?.async("string");
  const opfPath = container?.match(/full-path\s*=\s*["']([^"']+)["']/i)?.[1];
  const out: FileDetails = { authors: [], subjects: [] };
  if (!opfPath) return out;
  const opfFile = zip.file(opfPath);
  if (!opfFile) return out;
  const opf = parseOpf(await opfFile.async("string"));
  if (opf.title) out.title = opf.title;
  out.authors = opf.authors.slice(0, 20);
  out.publisher = opf.publisher || undefined;
  out.language = opf.language || undefined;
  out.subjects = opf.subjects.slice(0, 12);
  const y = opf.date.match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
  if (y) out.year = Number(y[1]);
  const ids = findIdentifiers(opf.identifiers.join(" "));
  if (ids.isbn) out.isbn = ids.isbn;
  if (ids.doi) out.doi = ids.doi;
  if (opf.coverHref) {
    const dir = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/")) : "";
    const img = zip.file(joinPath(dir, opf.coverHref));
    if (img) out.cover = await toCoverDataUrl(new Blob([await img.async("arraybuffer")], { type: /\.png$/i.test(opf.coverHref) ? "image/png" : "image/jpeg" }), 240);
  }
  return out;
}

/** The details a file carries: title, authors, ISBN or DOI found inside, and a cover. Never throws; a broken file gives an empty answer. */
export async function readFileDetails(file: File): Promise<FileDetails> {
  const type = fileTypeOf(file);
  try {
    if (type === "pdf") return await pdfDetails(file);
    if (type === "epub") return await epubDetails(file);
  } catch {
    /* fall through */
  }
  return { authors: [], subjects: [] };
}

// ---------------------------------------------------------------------------------------------
// Storage in Google Drive (or this browser, when there is no online account)
// ---------------------------------------------------------------------------------------------

const localFiles = new Map<string, Blob>();
const KEEP = "ts_library_file_";
const toB64 = (buf: ArrayBuffer) => { let s = ""; const b = new Uint8Array(buf); for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };

export async function storeLibraryFile(file: File, local: boolean, onProgress?: (f: number) => void): Promise<string> {
  if (local) {
    const path = `local:${crypto.randomUUID()}`;
    localFiles.set(path, file);
    // Small files also survive a page reload (browser-only mode, used for trying the Library out).
    if (file.size <= 3 * 1024 * 1024) { try { sessionStorage.setItem(KEEP + path, `${file.type}|${toB64(await file.arrayBuffer())}`); } catch { /* too big for the browser's store */ } }
    onProgress?.(1);
    return path;
  }
  return driveUploadLibrary(file, onProgress);
}

export async function libraryFileBlob(path: string): Promise<Blob> {
  if (path.startsWith("local:")) {
    let b = localFiles.get(path);
    if (!b) {
      try {
        const kept = sessionStorage.getItem(KEEP + path);
        if (kept) { const [type, data] = [kept.slice(0, kept.indexOf("|")), kept.slice(kept.indexOf("|") + 1)]; b = new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type }); }
      } catch { /* none kept */ }
    }
    if (!b) throw new Error("This file was only kept for this visit and is no longer here.");
    return b;
  }
  return driveDownload(path);
}

/** A picture for a note: up to 900 px wide, kept under about 450 KB. */
export const figureFromBlob = (b: Blob) => toCoverDataUrl(b, 900, 450000, 600000);
