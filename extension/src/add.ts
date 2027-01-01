/**
 * The "Add to my library" window. It reads the PDF the browser opened, finds the details inside it and online,
 * shows them for a quick check, then saves the file to the person's own Google Drive and the details to their
 * library, the same way the Library page does (the very same code is used).
 * Everything from the web (page titles, the PDF, online records) is treated as data and shown as plain text.
 */
import { APP_URL, cleanTabTitle, looksLikePdf, pdfFileName } from "./shared";
import { useSession } from "./supabase-shim";
import { MAJOR_LABEL, allCategories, categoryFor, categoryName, isTopicId, majorOf, paperTerms, rememberTopic, setCategoryPrefs, termFrequency, topicId, type Major } from "@/lib/library-categories";
import { getCategoryNameStore } from "@/lib/library-category-names";
import { applyCandidate } from "@/lib/library-apply";
import { driveStatus } from "@/lib/google-drive";
import { KIND_LABEL, authorsText, emptyItem, findDuplicate, getLibraryStore, libraryProblems, normaliseItem, parseAuthors, type LibraryItem, type LibraryKind } from "@/lib/library";
import { MAX_FILE_BYTES, readFileDetails, storeLibraryFile } from "@/lib/library-files";
import { findIdentifiers, isConfident, lookupMetadata } from "@/lib/library-metadata";

/* eslint-disable @typescript-eslint/no-explicit-any */
const api: any = (globalThis as any).browser ?? (globalThis as any).chrome;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const statusEl = $("status");
const app = $("app");
const say = (text: string, kind: "" | "error" | "ok" = "") => { statusEl.textContent = text; statusEl.className = kind; };

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) e.append(k);
  return e;
}
const openApp = (path: string) => api.tabs.create({ url: `${APP_URL}${path}` });

// ---------------------------------------------------------------------------
// 1. The sign-in lent by an open Wingfold Edu tab (or one opened quietly for a moment)
// ---------------------------------------------------------------------------
interface Lent { accessToken: string; expiresAt: number; email: string }

async function askTab(tabId: number): Promise<Lent | null> {
  try {
    const r = await api.tabs.sendMessage(tabId, { type: "wingfold:session" });
    return r?.session ?? null;
  } catch { return null; }
}

async function lentSession(): Promise<Lent | null> {
  for (const tab of await api.tabs.query({ url: `${APP_URL}/*` })) {
    const s = await askTab(tab.id);
    if (s) return s;
  }
  // No tab is open: open the site in the background for a moment so it can renew the sign-in, then close it.
  const tab = await api.tabs.create({ url: `${APP_URL}/library/`, active: false });
  try {
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const s = await askTab(tab.id);
      if (s) return s;
    }
    return null;
  } finally {
    try { await api.tabs.remove(tab.id); } catch { /* already closed */ }
  }
}

// ---------------------------------------------------------------------------
// 2. The PDF
// ---------------------------------------------------------------------------
async function fetchPdf(url: string): Promise<File> {
  const res = await fetch(url, { credentials: "include", redirect: "follow" });
  if (!res.ok) throw new Error(`The website did not give the file (${res.status}).`);
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > MAX_FILE_BYTES) throw new Error("This PDF is larger than 200 MB, which the library does not take.");
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length > MAX_FILE_BYTES) throw new Error("This PDF is larger than 200 MB, which the library does not take.");
  if (!looksLikePdf(buf)) throw new Error("That address did not give a PDF file. It may need you to sign in on that website first.");
  let name = "paper.pdf";
  try { name = decodeURIComponent(new URL(url).pathname.split("/").pop() || name); } catch { /* keep */ }
  if (!/\.pdf$/i.test(name)) name += ".pdf";
  return new File([buf], name, { type: "application/pdf" });
}

// ---------------------------------------------------------------------------
// 3. The form
// ---------------------------------------------------------------------------
const GROUP_KINDS: Record<Major, LibraryKind[]> = { books: ["book", "standard", "other"], journals: ["paper", "journal", "thesis"] };

async function main() {
  const q = new URLSearchParams(location.search);
  const pdfUrl = q.get("url") ?? "";
  const pageUrl = q.get("page") ?? "";
  const tabTitle = cleanTabTitle(q.get("title") ?? "", pdfUrl);

  say("Checking your Wingfold Edu sign-in…");
  const session = await lentSession();
  if (!session) {
    say("Sign in to Wingfold Edu first, then try again.", "error");
    app.append(h("div", { class: "actions" }, (() => { const b = h("button", { class: "primary" }, "Open Wingfold Edu"); b.onclick = () => void openApp("/login/"); return b; })(), (() => { const b = h("button", {}, "Try again"); b.onclick = () => location.reload(); return b; })()));
    return;
  }
  let cfg: { supabaseUrl?: string; anonKey?: string };
  try { cfg = await (await fetch(`${APP_URL}/extension-config.json`)).json(); } catch { cfg = {}; }
  if (!cfg.supabaseUrl || !cfg.anonKey) { say("Wingfold Edu's online system is not set up, so papers cannot be saved.", "error"); return; }
  useSession(cfg.supabaseUrl, cfg.anonKey, session.accessToken);

  say("Checking your Google Drive…");
  const drive = await driveStatus(true);
  if (!drive.connected) {
    say(drive.configured ? "Connect your Google Drive on the My library page first. Your files are saved there." : "Google Drive is not set up for Wingfold Edu yet. Ask the administrator.", "error");
    app.append(h("div", { class: "actions" }, (() => { const b = h("button", { class: "primary" }, "Open My library"); b.onclick = () => void openApp("/library/"); return b; })()));
    return;
  }

  say("Loading your library…");
  const store = getLibraryStore();
  const nameStore = getCategoryNameStore();
  setCategoryPrefs(await nameStore.load().catch(() => ({ names: {}, hidden: [], custom: [] })));
  const existing = await store.list().catch(() => [] as LibraryItem[]);
  const papers = existing.filter((i) => majorOf(i.kind) === "journals");
  for (const i of papers) if (isTopicId(i.category)) { const t = paperTerms(i).find((x) => topicId(x) === i.category); if (t) rememberTopic(t); }
  const freq = termFrequency(papers);

  let file: File | null = null;
  if (pdfUrl) {
    say("Getting the PDF…");
    try { file = await fetchPdf(pdfUrl); } catch (e) { say(e instanceof Error ? e.message : "Could not get the PDF.", "error"); }
  }
  if (!file) { choosePdf((f) => void prepare(f)); return; }
  await prepare(file);

  function choosePdf(done: (f: File) => void) {
    const pick = h("input", { type: "file", accept: "application/pdf,.pdf", id: "pick" });
    pick.onchange = () => { const f = pick.files?.[0]; if (f) done(f); };
    app.replaceChildren(h("div", { class: "card" }, h("p", { class: "hint" }, "No PDF was found in this tab. Choose a PDF from this computer instead."), h("label", {}, "PDF file", pick)));
  }

  async function prepare(f: File) {
    say("Reading the PDF…");
    const d = await readFileDetails(f);
    let item = emptyItem({ name: f.name, size: f.size, type: "pdf", path: "" });
    const fromUrl = findIdentifiers(`${pageUrl} ${pdfUrl}`);
    item = {
      ...item,
      title: d.title || tabTitle || item.title,
      authors: d.authors,
      isbn: d.isbn ?? "",
      doi: d.doi ?? fromUrl.doi ?? "",
      year: d.year ?? null,
      publisher: d.publisher ?? "",
      language: d.language ?? "",
      pages: d.pages ?? null,
      subjects: d.subjects,
      coverUrl: "",
      kind: d.isbn ? "book" : "paper",
    };
    say("Searching online for the details…");
    let note = "";
    try {
      const res = await lookupMetadata({ title: item.title, authors: item.authors.slice(0, 1), isbn: item.isbn, doi: item.doi });
      const best = res.candidates[0];
      if (best && isConfident(best)) { item = applyCandidate(item, best); note = `Details matched on ${best.sources.join(", ")}.`; }
      else note = best ? "Only a weak match online. Please check the details." : "No match online. Please fill in the details.";
    } catch { note = "Could not search online just now. Please check the details."; }
    render(f, item, note);
  }

  function render(f: File, start: LibraryItem, note: string) {
    let item = start;
    let manualCategory = false;
    let category = categoryFor(item, freq).id;
    let group: Major = majorOf(item.kind);
    let confirmedDuplicate = false;

    const title = h("input", { id: "f-title", value: item.title, maxlength: "500" });
    const authors = h("textarea", { id: "f-authors" }); authors.value = authorsText(item.authors);
    const year = h("input", { id: "f-year", inputmode: "numeric", value: item.year ? String(item.year) : "", maxlength: "4" });
    const doi = h("input", { id: "f-doi", value: item.doi });
    const venue = h("input", { id: "f-venue", value: item.journal || item.publisher });
    const isbn = h("input", { id: "f-isbn", value: item.isbn });
    const groupSel = h("select", { id: "f-group" }, ...(["books", "journals"] as Major[]).map((m) => h("option", { value: m }, MAJOR_LABEL[m])));
    const kindSel = h("select", { id: "f-kind" });
    const catSel = h("select", { id: "f-category" });
    const venueLabel = h("span", {}, "Journal");
    const isbnWrap = h("label", {}, "ISBN", isbn);
    const kw = h("div", { class: "keywords", id: "f-keywords" });
    const msg = h("p", { class: "hint", id: "f-note" }, note);
    const bar = h("progress", { max: "1", value: "0", hidden: "" });
    const add = h("button", { class: "primary", id: "f-add", type: "submit" }, "Add to my library");

    const read = (): LibraryItem => ({
      ...item,
      title: title.value,
      authors: parseAuthors(authors.value),
      year: /^\d{4}$/.test(year.value.trim()) ? Number(year.value.trim()) : null,
      doi: doi.value,
      isbn: group === "books" ? isbn.value : "",
      journal: group === "journals" ? venue.value : item.journal,
      publisher: group === "books" ? venue.value : item.publisher,
      kind: kindSel.value as LibraryKind,
    });
    function fillKinds() {
      kindSel.replaceChildren(...GROUP_KINDS[group].map((k) => h("option", { value: k }, KIND_LABEL[k])));
      kindSel.value = GROUP_KINDS[group].includes(item.kind) ? item.kind : GROUP_KINDS[group][0]!;
    }
    function fillCategories() {
      const ids = allCategories().map((c) => c.id).filter((id) => (group === "journals" ? isTopicId(id) : !isTopicId(id)) || id === "other" || id === category);
      const list = Array.from(new Set([...ids, category]));
      catSel.replaceChildren(...list.map((id) => h("option", { value: id }, categoryName(id))));
      catSel.value = category;
    }
    function shape() {
      venueLabel.textContent = group === "journals" ? "Journal" : "Publisher";
      isbnWrap.hidden = group !== "books";
      kw.replaceChildren(...paperTerms(item).slice(0, 8).map((t) => h("span", {}, t)));
    }
    groupSel.value = group;
    fillKinds(); fillCategories(); shape();
    groupSel.onchange = () => {
      item = read(); group = groupSel.value as Major;
      item = { ...item, kind: GROUP_KINDS[group][0]! };
      fillKinds();
      if (!manualCategory) category = categoryFor({ ...item, kind: kindSel.value }, freq).id;
      else if (!allCategories().some((c) => c.id === category)) { category = "other"; manualCategory = false; }
      fillCategories(); shape();
    };
    kindSel.onchange = () => { item = read(); if (!manualCategory) { category = categoryFor(item, freq).id; fillCategories(); } };
    catSel.onchange = () => { category = catSel.value; manualCategory = true; };

    const form = h("form", { novalidate: "" },
      h("label", {}, "Title", title),
      h("label", {}, "Authors (separate with commas)", authors),
      h("div", { class: "row" }, h("label", {}, "Year", year), h("label", {}, "DOI", doi)),
      h("label", {}, venueLabel, venue),
      isbnWrap,
      h("div", { class: "row" }, h("label", {}, "Group", groupSel), h("label", {}, "Type", kindSel)),
      h("label", {}, "Category", catSel),
      h("p", { class: "hint" }, "Keywords found"), kw, msg, bar,
      h("div", { class: "actions" }, add),
    );
    app.replaceChildren(form);
    say(`${f.name}: ${(f.size / 1024 / 1024).toFixed(1)} MB. Check the details, then add it.`);

    form.onsubmit = async (e) => {
      e.preventDefault();
      item = read();
      const problems = libraryProblems(item);
      if (problems.length) { say(problems[0]!, "error"); return; }
      const named = { ...item, fileName: pdfFileName(item.title), fileSize: f.size };
      const dup = findDuplicate(existing, named);
      if (dup && !confirmedDuplicate) {
        confirmedDuplicate = true;
        say(`This looks like “${dup.title}”, which is already in your library. Press the button again to add it anyway.`, "error");
        add.textContent = "Add it anyway";
        return;
      }
      add.disabled = true; bar.hidden = false;
      try {
        say("Saving the PDF to your Google Drive…");
        const renamed = new File([f], named.fileName, { type: "application/pdf" });
        const path = await storeLibraryFile(renamed, false, (p) => { bar.value = p; });
        say("Adding it to your library…");
        const entry = manualCategory ? { ...named, filePath: path, category, categoryManual: true } : { ...named, filePath: path, category, categoryManual: false };
        const saved = await store.create(normaliseItem(entry));
        const where = `${MAJOR_LABEL[majorOf(saved.kind)]} › ${categoryName(saved.category)}`;
        say(`Added to ${where}.`, "ok");
        form.replaceChildren(h("div", { class: "actions" }, (() => { const b = h("button", { class: "primary" }, "Open My library"); b.onclick = () => void openApp("/library/"); return b; })(), (() => { const b = h("button", {}, "Close"); b.onclick = () => window.close(); return b; })()));
      } catch (err) {
        add.disabled = false; bar.hidden = true;
        say(err instanceof Error ? err.message : "Could not add this paper.", "error");
      }
    };
  }
}

main().catch((e) => say(e instanceof Error ? e.message : "Something went wrong.", "error"));
