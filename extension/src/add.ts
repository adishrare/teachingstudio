/**
 * The "Add to my library" window. It reads the PDF the browser opened, finds the details inside it and online,
 * shows them for a quick check, then saves the file to the person's own Google Drive and the details to their
 * library, the same way the Library page does (the very same code is used).
 * Everything from the web (page titles, the PDF, online records) is treated as data and shown as plain text.
 */
import { APP_URL, cleanTabTitle, findOpenPdf, looksLikePdf, pdfFileName, tabKey, type FoundPdf } from "./shared";
import { initClient } from "./supabase-shim";
import { friendlyAuthError } from "@/lib/auth-errors";
import { needsCode } from "@/lib/teacher-auth";
import { otpEmailSchema } from "@/lib/validation";
import type { SupabaseClient } from "@supabase/supabase-js";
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
// 1. The extension's own sign-in (email code or password, then the authenticator code if the account has one)
// ---------------------------------------------------------------------------
function field(id: string, label: string, attrs: Record<string, string> = {}) {
  const input = h("input", { id, ...attrs });
  return { input, label: h("label", {}, label, input) };
}

/** Shows the sign-in form until the person is fully signed in. Nothing typed here is kept; only the session Supabase returns is stored. */
function signInForm(sb: SupabaseClient, captcha: boolean): Promise<void> {
  return new Promise((done) => {
    let mode: "code" | "password" = "code";
    let sent = false;
    const email = field("s-email", "Institute email", { type: "email", autocomplete: "username", maxlength: "200" });
    const secret = field("s-secret", "Password", { type: "password", autocomplete: "current-password", maxlength: "200" });
    const token = field("s-code", "Code from your email", { inputmode: "numeric", autocomplete: "one-time-code", maxlength: "10" });
    const consent = h("input", { id: "s-consent", type: "checkbox" });
    const consentLabel = h("label", { class: "check" }, consent, h("span", {}, "I accept the "), (() => { const a = h("a", { href: `${APP_URL}/privacy/`, target: "_blank", rel: "noopener noreferrer" }, "Privacy Notice"); return a; })());
    const go = h("button", { class: "primary", id: "s-go", type: "submit" }, "Send me a code");
    const modeBtn = h("button", { type: "button", id: "s-mode" }, "Use my password instead");
    const form = h("form", { novalidate: "", id: "signin" });
    const paint = () => {
      secret.label.hidden = mode !== "password";
      token.label.hidden = !(mode === "code" && sent);
      go.textContent = mode === "password" ? "Sign in" : sent ? "Sign in with the code" : "Send me a code";
      modeBtn.textContent = mode === "code" ? "Use my password instead" : "Use an email code instead";
    };
    form.append(h("p", { class: "hint" }, "Sign in to Wingfold Edu here. This is separate from the website, so signing out of one does not sign you out of the other."), email.label, secret.label, token.label, consentLabel, h("div", { class: "actions" }, go, modeBtn));
    paint();
    modeBtn.onclick = () => { mode = mode === "code" ? "password" : "code"; sent = false; paint(); };

    async function afterSignIn() {
      const { data } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
      if (needsCode(data)) return codeStep();
      done();
    }
    function codeStep() {
      const code = field("s-totp", "Code from your authenticator app", { inputmode: "numeric", autocomplete: "one-time-code", maxlength: "6" });
      const verify = h("button", { class: "primary", type: "submit", id: "s-verify" }, "Verify");
      const f2 = h("form", { novalidate: "", id: "mfa" }, h("p", { class: "hint" }, "Your account asks for a second step."), code.label, h("div", { class: "actions" }, verify));
      app.replaceChildren(f2);
      say("Enter the 6-digit code from your authenticator app.");
      f2.onsubmit = async (e) => {
        e.preventDefault();
        verify.disabled = true;
        const { data: list } = await sb.auth.mfa.listFactors();
        const factor = list?.totp?.find((x) => x.status === "verified") ?? list?.totp?.[0];
        const { error } = factor ? await sb.auth.mfa.challengeAndVerify({ factorId: factor.id, code: code.input.value.trim() }) : { error: new Error("No authenticator is set up.") };
        if (error) { verify.disabled = false; say("That code was not right. Try the newest code.", "error"); return; }
        done();
      };
    }

    form.onsubmit = async (e) => {
      e.preventDefault();
      if (captcha) { say("The website asks for a security check at sign-in, which this extension cannot show yet. Ask the administrator.", "error"); return; }
      if (!consent.checked) { say("Please accept the Privacy Notice before signing in.", "error"); return; }
      const parsed = otpEmailSchema.safeParse({ email: email.input.value.trim() });
      if (!parsed.success) { say(parsed.error.issues[0]?.message ?? "Enter a valid email address.", "error"); return; }
      go.disabled = true;
      try {
        if (mode === "password") {
          const { error } = await sb.auth.signInWithPassword({ email: parsed.data.email, password: secret.input.value });
          secret.input.value = "";
          if (error) throw new Error("Invalid email or password.");
          await afterSignIn();
        } else if (!sent) {
          const { error } = await sb.auth.signInWithOtp({ email: parsed.data.email, options: { shouldCreateUser: false } });
          if (error && error.status === 429) throw new Error("Too many code requests. Please wait a few minutes and try again.");
          sent = true; paint();
          say("If this email is registered, a code has been sent (valid for 10 minutes).", "ok");
        } else {
          let { error } = await sb.auth.verifyOtp({ email: parsed.data.email, token: token.input.value.trim(), type: "email" });
          if (error) error = (await sb.auth.verifyOtp({ email: parsed.data.email, token: token.input.value.trim(), type: "signup" })).error;
          if (error) throw new Error("Invalid or expired code. Please try again.");
          await afterSignIn();
        }
      } catch (err) {
        say(err instanceof Error ? friendlyMessage(err.message) : "Could not sign in.", "error");
      }
      go.disabled = false;
    };
    const friendlyMessage = (m: string) => (/^(Invalid|Too many)/.test(m) ? m : friendlyAuthError(m));
    app.replaceChildren(form);
    say("Sign in to add papers to your library.");
  });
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
  let pdfUrl = q.get("url") ?? "";
  const pageUrl = q.get("page") ?? "";
  const tabTitle = cleanTabTitle(q.get("title") ?? "", pdfUrl);
  // What the extension noted about this tab: an article page's own details and the free PDF it found.
  const tabId = q.get("tab");
  const noted = tabId ? ((await (api.storage.session ?? api.storage.local).get(tabKey(Number(tabId))))[tabKey(Number(tabId))] as FoundPdf | undefined) : undefined;
  const meta = noted?.meta;
  if (!pdfUrl && noted?.url) pdfUrl = noted.url;

  let cfg: { supabaseUrl?: string; anonKey?: string; captcha?: boolean };
  try { cfg = await (await fetch(`${APP_URL}/extension-config.json`)).json(); } catch { cfg = {}; }
  if (!cfg.supabaseUrl || !cfg.anonKey) { say("Wingfold Edu's online system is not set up, so papers cannot be saved.", "error"); return; }
  const sb = initClient(cfg.supabaseUrl, cfg.anonKey);

  say("Checking your sign-in…");
  const stored = (await sb.auth.getSession()).data.session;
  // A stored session may have been ended elsewhere (signed out everywhere, password changed): ask the server.
  const valid = stored ? !(await sb.auth.getUser()).error : false;
  const aal = valid ? (await sb.auth.mfa.getAuthenticatorAssuranceLevel()).data : null;
  if (!valid || needsCode(aal)) {
    if (stored && !valid) await sb.auth.signOut({ scope: "local" }).catch(() => undefined);
    await signInForm(sb, Boolean(cfg.captcha));
  }
  const me = (await sb.auth.getSession()).data.session?.user.email ?? "";
  const bye = h("button", { id: "signout", type: "button", class: "link" }, `Sign out ${me}`.trim());
  bye.onclick = async () => { await sb.auth.signOut({ scope: "local" }); location.reload(); };
  $("who").replaceChildren(bye);
  app.replaceChildren();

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
  let why = "";
  if (!pdfUrl && meta?.doi) { say("Looking for a free PDF of this paper…"); pdfUrl = (await findOpenPdf(meta.doi)) ?? ""; }
  if (pdfUrl) {
    say("Getting the PDF…");
    try { file = await fetchPdf(pdfUrl); } catch (e) { why = e instanceof Error ? e.message : "Could not get the PDF."; }
  } else why = meta ? "No free PDF was found for this paper. It may be behind a subscription." : "No PDF was found in this tab.";
  if (!file) { choosePdf(why, (f) => void prepare(f)); return; }
  await prepare(file);

  function choosePdf(reason: string, done: (f: File) => void) {
    const pick = h("input", { type: "file", accept: "application/pdf,.pdf", id: "pick", hidden: "" });
    pick.onchange = () => { const f = pick.files?.[0]; if (f) done(f); };
    const own = h("button", { type: "button", class: "link", id: "pick-own" }, "I already have this PDF on my computer");
    own.onclick = () => pick.click();
    say(reason, "error");
    app.replaceChildren(h("div", { class: "card" },
      h("p", { class: "hint" }, meta ? `“${meta.title}”` : "Open a paper's PDF (or an article page with a free PDF), then click the extension button there."),
      h("p", { class: "hint" }, "If you can open the PDF in a browser tab, open it there and click the extension button on that tab."),
      own, pick));
  }

  async function prepare(f: File) {
    say("Reading the PDF…");
    const d = await readFileDetails(f);
    let item = emptyItem({ name: f.name, size: f.size, type: "pdf", path: "" });
    const fromUrl = findIdentifiers(`${pageUrl} ${pdfUrl}`);
    item = {
      ...item,
      // The article page's own tags are the most reliable, then what is inside the PDF, then the tab's title.
      title: meta?.title || d.title || tabTitle || item.title,
      authors: meta?.authors.length ? meta.authors : d.authors,
      isbn: meta?.isbn || d.isbn || "",
      doi: meta?.doi || d.doi || fromUrl.doi || "",
      year: meta?.year ?? d.year ?? null,
      publisher: meta?.publisher || d.publisher || "",
      journal: meta?.journal || "",
      abstract: meta?.abstract || "",
      language: d.language ?? "",
      pages: d.pages ?? null,
      subjects: Array.from(new Set([...(meta?.keywords ?? []), ...d.subjects])).slice(0, 20),
      coverUrl: "",
      kind: (meta?.isbn || d.isbn) ? "book" : "paper",
    };
    say("Searching online for the details…");
    let note = "";
    try {
      const res = await lookupMetadata({ title: item.title, authors: item.authors.slice(0, 1), isbn: item.isbn, doi: item.doi });
      const best = res.candidates[0];
      if (best && isConfident(best)) { item = applyCandidate(item, best); if (meta?.journal) item = { ...item, journal: meta.journal }; note = `Details matched on ${best.sources.join(", ")}.`; }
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
