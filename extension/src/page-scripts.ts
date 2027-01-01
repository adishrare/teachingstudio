/**
 * Small functions the extension runs INSIDE a web page (the browser copies each one into the page).
 * Each must stand alone: no imports and no outside names.
 */
import type { ArticleMeta } from "./shared";

/** Reads the citation tags of an article page. Returns null when the page is not a scholarly article. */
export function readCitationMeta(): ArticleMeta | null {
  const all = (n: string) => Array.from(document.querySelectorAll(`meta[name="${n}" i]`)).map((e) => (e.getAttribute("content") ?? "").trim()).filter(Boolean);
  const one = (n: string) => all(n)[0] ?? "";
  const title = one("citation_title") || one("dc.title");
  const doiRaw = one("citation_doi") || all("dc.identifier").find((v) => /10\.\d{4,9}\//.test(v)) || "";
  const doi = (doiRaw.match(/10\.\d{4,9}\/\S+/)?.[0] ?? "").slice(0, 200);
  let pdfUrl = "";
  try { const p = one("citation_pdf_url"); pdfUrl = p ? new URL(p, location.href).href : ""; } catch { pdfUrl = ""; }
  const authors = (all("citation_author").length ? all("citation_author") : all("dc.creator")).slice(0, 40);
  if (!title || !(doi || pdfUrl || authors.length)) return null;
  const date = one("citation_publication_date") || one("citation_date") || one("citation_online_date") || one("dc.date");
  const year = Number(date.match(/\b(1[5-9]\d\d|20\d\d)\b/)?.[1]) || null;
  const words = [...all("citation_keywords"), ...all("dc.subject")].flatMap((k) => k.split(/[;,]/)).map((k) => k.trim()).filter((k) => k.length > 2 && k.length < 60);
  return {
    title: title.slice(0, 500),
    authors,
    doi,
    pdfUrl,
    journal: (one("citation_journal_title") || one("prism.publicationName") || one("citation_conference_title")).slice(0, 300),
    publisher: one("citation_publisher").slice(0, 200),
    year,
    keywords: Array.from(new Set(words)).slice(0, 20),
    abstract: (one("citation_abstract") || one("dc.description")).replace(/\s+/g, " ").slice(0, 3000),
    isbn: one("citation_isbn").slice(0, 30),
  };
}

/** A small, dismissible prompt in the corner of the page: a free PDF is available. Text only; nothing from the page is run. */
export function showPrompt(title: string): void {
  if (document.getElementById("wingfold-prompt")) return;
  const host = document.createElement("div");
  host.id = "wingfold-prompt";
  host.style.cssText = "all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483647;";
  const root = host.attachShadow({ mode: "closed" });
  const box = document.createElement("div");
  box.style.cssText = "font:14px/1.4 system-ui,Segoe UI,sans-serif;background:#fff;color:#1c2430;border:1px solid #cfd6e0;border-left:4px solid #2563eb;border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.25);padding:12px 14px;max-width:340px;";
  const head = document.createElement("div");
  head.style.cssText = "font-weight:700;margin-bottom:4px;";
  head.textContent = "Free PDF available";
  const what = document.createElement("div");
  what.style.cssText = "color:#5d6878;margin-bottom:10px;max-height:3.5em;overflow:hidden;";
  what.textContent = title;
  const row = document.createElement("div");
  row.style.cssText = "display:flex;gap:8px;";
  const add = document.createElement("button");
  add.textContent = "Add to my library";
  add.style.cssText = "font:inherit;font-weight:700;background:#2563eb;color:#fff;border:0;border-radius:8px;padding:7px 12px;cursor:pointer;";
  const close = document.createElement("button");
  close.textContent = "Not now";
  close.style.cssText = "font:inherit;background:#fff;color:#1c2430;border:1px solid #cfd6e0;border-radius:8px;padding:7px 12px;cursor:pointer;";
  /* eslint-disable @typescript-eslint/no-explicit-any */
  add.onclick = () => { try { ((globalThis as any).browser ?? (globalThis as any).chrome).runtime.sendMessage({ type: "wingfold:add" }); } catch { /* the extension was reloaded */ } host.remove(); };
  close.onclick = () => host.remove();
  row.append(add, close);
  box.append(head, what, row);
  root.append(box);
  document.documentElement.append(host);
}
