/**
 * The real extension loaded in Chrome: a tab that opens a PDF gets the "PDF" mark on the toolbar button,
 * and a tab that opens an ordinary page does not. (Needs Chrome for Testing or Chromium, which allow loading an extension from a folder.)
 */
import http from "node:http";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { chromium } from "playwright-core";

assert.equal(spawnSync(process.execPath, ["scripts/build-extension.mjs"]).status, 0);
const dir = path.resolve("extension-dist/chrome");
const srv = http.createServer((req, res) => {
  if (req.url === "/p.pdf") { res.writeHead(200, { "content-type": "application/pdf" }); return res.end("%PDF-1.4\n%%EOF"); }
  if (req.url === "/article.html") {
    res.writeHead(200, { "content-type": "text/html" });
    return res.end(`<html><head><title>Bends in valley waveguides | Open Journal</title>
<meta name="citation_title" content="Bends in valley photonic crystal waveguides">
<meta name="citation_author" content="Lovelace, Ada"><meta name="citation_author" content="Babbage, Charles">
<meta name="citation_doi" content="10.1234/valley.2022.001"><meta name="citation_pdf_url" content="/p.pdf">
<meta name="citation_journal_title" content="Open Optics Journal"><meta name="citation_publication_date" content="2022/05/01">
<meta name="citation_keywords" content="Photonic crystals; Waveguides"></head><body>An open access article</body></html>`);
  }
  if (req.url === "/closed.html") {
    res.writeHead(200, { "content-type": "text/html" });
    return res.end(`<html><head><meta name="citation_title" content="A paywalled paper"><meta name="citation_author" content="Someone, A"></head><body>Subscribe</body></html>`);
  }
  res.writeHead(200, { "content-type": "text/html" }); res.end("<html><body>an ordinary page</body></html>");
}).listen(4303);
fs.rmSync("/tmp/pw-ext-detect", { recursive: true, force: true }); // a fresh profile, so the browser never keeps an older copy of the extension
const ctx = await chromium.launchPersistentContext("/tmp/pw-ext-detect", { executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true, args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`, "--headless=new"] });
let failed = 0;
try {
  await new Promise((r) => setTimeout(r, 2500));
  const sw = ctx.serviceWorkers()[0];
  assert.ok(sw, "the extension's background part started");
  const badge = (needle) => sw.evaluate(async (n) => { const t = (await chrome.tabs.query({})).find((x) => x.url?.includes(n)); return t ? chrome.action.getBadgeText({ tabId: t.id }) : "no tab"; }, needle);
  const a = await ctx.newPage(); await a.goto("http://localhost:4303/p.pdf").catch(() => {});
  const b = await ctx.newPage(); await b.goto("http://localhost:4303/page.html");
  const c = await ctx.newPage(); await c.goto("http://localhost:4303/article.html");
  const d = await ctx.newPage(); await d.goto("http://localhost:4303/closed.html");
  await new Promise((r) => setTimeout(r, 4000));
  assert.equal(await badge("p.pdf"), "PDF"); console.log("  ✓ a tab showing a PDF gets the PDF mark");
  assert.equal(await badge("page.html"), ""); console.log("  ✓ an ordinary page does not");
  await new Promise((r) => setTimeout(r, 2000));
  assert.equal(await badge("article.html"), "PDF"); console.log("  ✓ an article page that offers a free PDF gets the PDF mark");
  assert.equal(await c.locator("#wingfold-prompt").count(), 1); console.log("  ✓ and the page shows a small prompt to add it");
  const noted = await sw.evaluate(async () => { const t = (await chrome.tabs.query({})).find((x) => x.url?.includes("article.html")); return (await chrome.storage.session.get("pdf:" + t.id))["pdf:" + t.id]; });
  assert.equal(noted.meta.title, "Bends in valley photonic crystal waveguides");
  assert.deepEqual(noted.meta.authors, ["Lovelace, Ada", "Babbage, Charles"]);
  assert.equal(noted.meta.doi, "10.1234/valley.2022.001"); assert.equal(noted.meta.year, 2022);
  assert.deepEqual(noted.meta.keywords, ["Photonic crystals", "Waveguides"]);
  assert.equal(noted.url, "http://localhost:4303/p.pdf"); console.log("  ✓ its details were read from the page's citation tags");
  assert.equal(await badge("closed.html"), ""); assert.equal(await d.locator("#wingfold-prompt").count(), 0); console.log("  ✓ an article with no free PDF gets no mark and no prompt");
} catch (e) { failed++; console.log(`  ✗ ${e.message}`); }
await ctx.close(); srv.close();
console.log(failed ? "\n1 check failed" : "\nAll extension detection checks passed");
process.exit(failed ? 1 : 0);
