/**
 * Real-browser test of the extension's "Add to my library" window, built as shipped (extension-dist/chrome).
 * The browser's extension calls and every website it talks to (Wingfold Edu, Supabase, Google Drive, Crossref)
 * are stood in for, so the test can run anywhere and touches no real account.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chromium } from "playwright-core";

const built = spawnSync(process.execPath, ["scripts/build-extension.mjs"], { encoding: "utf8" });
assert.equal(built.status, 0, built.stderr);
const DIR = path.resolve("extension-dist/chrome");
const PORT = 4301;
const BASE = `http://localhost:${PORT}`;

function pdf() {
  const text = "BT /F1 14 Tf 60 700 Td (Bends in valley photonic crystal waveguides. DOI 10.1234/valley.2022.001) Tj ET";
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let out = "%PDF-1.4\n"; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(out, "latin1");
}
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".png": "image/png", ".json": "application/json", ".wasm": "application/wasm" };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, BASE).pathname);
  if (p === "/paper.pdf") { res.writeHead(200, { "content-type": "application/pdf" }); return res.end(pdf()); }
  if (p === "/notpdf.pdf") { res.writeHead(200, { "content-type": "text/html" }); return res.end("<html>sign in</html>"); }
  const f = path.join(DIR, p);
  if (!f.startsWith(DIR) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": types[path.extname(f)] ?? "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
}).listen(PORT);

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
let failed = 0;
async function step(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message.split("\n").slice(0, 6).join("\n    ")}`); }
}

const SUPA = "https://proj.supabase.co";
async function newWindow({ signedIn = true, driveConnected = true } = {}) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const seen = { inserted: null, auth: [], drive: [], opened: [] };
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "Location" };
  const json = (route, body, status = 200, extra = {}) => route.fulfill({ status, contentType: "application/json", headers: { ...cors, ...extra }, body: JSON.stringify(body) });
  await page.addInitScript(({ signedIn, base }) => {
    window.__opened = [];
    const session = { accessToken: "aaa.bbb.ccc", expiresAt: Date.now() + 3600e3, email: "t@institute.edu.in" };
    window.chrome = {
      runtime: { getURL: (p) => `${base}/${p}`, id: "test" },
      tabs: { query: async () => [{ id: 7 }], sendMessage: async () => ({ session: signedIn ? session : null }), create: async (o) => { window.__opened.push(o.url); return { id: 9 }; }, remove: async () => {} },
    };
  }, { signedIn, base: BASE });
  await page.route("**/*", (route) => {
    const req = route.request(); const url = req.url();
    if (url.startsWith(BASE)) return route.continue();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (url === "https://teachingstudio.vercel.app/extension-config.json") return json(route, { supabaseUrl: SUPA, anonKey: "anon-key-anon-key-anon-key", appUrl: "" });
    if (url.startsWith(`${SUPA}/functions/v1/drive`)) {
      seen.auth.push(req.headers().authorization);
      const task = req.postDataJSON()?.task;
      return json(route, task === "status" ? { configured: true, connected: driveConnected, email: "t@x", clientId: "", apiKey: "" } : { access_token: "goog", expires_in: 3600 });
    }
    if (url.startsWith(`${SUPA}/rest/v1/library_items`)) {
      seen.auth.push(req.headers().authorization);
      if (req.method() === "POST") { seen.inserted = req.postDataJSON(); return json(route, { ...seen.inserted, id: seen.inserted.id ?? "11111111-1111-1111-1111-111111111111", created_at: new Date().toISOString() }, 201); }
      return json(route, []);
    }
    if (url.startsWith(`${SUPA}/rest/v1/library_category_names`)) return json(route, []);
    if (url.startsWith("https://api.crossref.org/works/")) return json(route, { message: { DOI: "10.1234/valley.2022.001", title: ["Bends in valley photonic crystal waveguides"], author: [{ given: "Ada", family: "Lovelace" }], issued: { "date-parts": [[2022]] }, "container-title": ["Optics Express"], subject: ["Photonic crystals", "Waveguides"], type: "journal-article", publisher: "Optica" } });
    if (url.startsWith("https://www.googleapis.com/upload/drive/v3/files")) { seen.drive.push(req.headers().authorization); return route.fulfill({ status: 200, headers: { ...cors, Location: "https://www.googleapis.com/upload/session/1" }, body: "" }); }
    if (url === "https://www.googleapis.com/upload/session/1") return json(route, { id: "file123" });
    if (url.startsWith("https://www.googleapis.com/drive/v3/files")) return json(route, req.method() === "GET" ? { files: [{ id: "folder1" }] } : { id: "folder1" });
    return json(route, {}, 404);
  });
  return { page, seen, ctx };
}

console.log("Extension: Add to my library window");
const q = (o) => `${BASE}/add.html?${new URLSearchParams(o)}`;

await step("the built extension has the right parts for Chrome and Firefox", async () => {
  const chrome = JSON.parse(fs.readFileSync("extension-dist/chrome/manifest.json", "utf8"));
  const firefox = JSON.parse(fs.readFileSync("extension-dist/firefox/manifest.json", "utf8"));
  assert.equal(chrome.manifest_version, 3);
  assert.deepEqual(chrome.permissions.sort(), ["storage", "webRequest"]);
  assert.ok(chrome.background.service_worker && !chrome.background.scripts);
  assert.ok(firefox.background.scripts && firefox.browser_specific_settings.gecko.id);
  assert.deepEqual(chrome.content_scripts[0].matches, ["https://teachingstudio.vercel.app/*"]);
  for (const f of ["add.html", "add.js", "background.js", "content-app.js", "pdfjs/pdf.worker.min.mjs", "icons/icon-128.png"]) assert.ok(fs.existsSync(path.join(DIR, f)), f);
  assert.ok(!/service_role/.test(fs.readFileSync(path.join(DIR, "add.js"), "utf8")), "no service role key in the bundle");
});

await step("a PDF is read, its details found online, and it is added to Journals with a keyword category", async () => {
  const { page, seen, ctx } = await newWindow();
  await page.goto(q({ url: `${BASE}/paper.pdf`, page: "https://doi.org/10.1234/valley.2022.001", title: "paper.pdf" }));
  await page.locator("#f-title").waitFor({ timeout: 40000 });
  assert.equal(await page.locator("#f-title").inputValue(), "Bends in valley photonic crystal waveguides");
  assert.ok((await page.locator("#f-authors").inputValue()).includes("Lovelace"));
  assert.equal(await page.locator("#f-doi").inputValue(), "10.1234/valley.2022.001");
  assert.equal(await page.locator("#f-year").inputValue(), "2022");
  assert.equal(await page.locator("#f-group").inputValue(), "journals");
  assert.equal(await page.locator("#f-kind").inputValue(), "paper");
  assert.equal(await page.locator("#f-category").inputValue(), "k-photonic-crystals");
  assert.ok((await page.locator("#f-category option:checked").innerText()).includes("Photonic crystals"));
  await page.locator("#f-add").click();
  await page.waitForFunction(() => /^Added to/.test(document.getElementById("status").textContent), null, { timeout: 40000 });
  assert.ok((await page.locator("#status").innerText()).includes("Journals and papers › Photonic crystals"));
  assert.equal(seen.inserted.title, "Bends in valley photonic crystal waveguides");
  assert.equal(seen.inserted.kind, "paper");
  assert.equal(seen.inserted.category, "k-photonic-crystals");
  assert.equal(seen.inserted.file_path, "gdrive:file123");
  assert.equal(seen.inserted.doi, "10.1234/valley.2022.001");
  assert.ok(seen.auth.every((a) => a === "Bearer aaa.bbb.ccc"), "every Wingfold call uses the lent sign-in");
  assert.ok(seen.drive.every((a) => a === "Bearer goog"));
  await ctx.close();
});

await step("choosing Books changes the type and the category list, and a hand-picked category is kept", async () => {
  const { page, seen, ctx } = await newWindow();
  await page.goto(q({ url: `${BASE}/paper.pdf`, title: "paper.pdf" }));
  await page.locator("#f-title").waitFor({ timeout: 40000 });
  await page.locator("#f-group").selectOption("books");
  assert.deepEqual(await page.locator("#f-kind option").allInnerTexts(), ["Book", "Standard", "Other"]);
  assert.ok((await page.locator("#f-category option").allInnerTexts()).includes("Electromagnetics and photonics"));
  await page.locator("#f-category").selectOption("physics");
  await page.locator("#f-add").click();
  await page.waitForFunction(() => /^Added to/.test(document.getElementById("status").textContent), null, { timeout: 40000 });
  assert.equal(seen.inserted.kind, "book");
  assert.equal(seen.inserted.category, "physics");
  assert.equal(seen.inserted.category_manual, true);
  await ctx.close();
});

await step("not signed in to Wingfold Edu: says so and adds nothing", async () => {
  const { page, seen, ctx } = await newWindow({ signedIn: false });
  await page.goto(q({ url: `${BASE}/paper.pdf` }));
  await page.waitForFunction(() => /Sign in to Wingfold Edu/.test(document.getElementById("status").textContent), null, { timeout: 40000 });
  assert.equal(seen.inserted, null);
  await ctx.close();
});

await step("Google Drive not connected: asks to connect it and adds nothing", async () => {
  const { page, seen, ctx } = await newWindow({ driveConnected: false });
  await page.goto(q({ url: `${BASE}/paper.pdf` }));
  await page.waitForFunction(() => /Connect your Google Drive/.test(document.getElementById("status").textContent), null, { timeout: 40000 });
  assert.equal(await page.locator("#f-add").count(), 0);
  assert.equal(seen.inserted, null);
  await ctx.close();
});

await step("an address that does not give a PDF is refused, and a PDF can be chosen from the computer instead", async () => {
  const { page, ctx } = await newWindow();
  await page.goto(q({ url: `${BASE}/notpdf.pdf` }));
  await page.locator("#pick").waitFor({ timeout: 40000 });
  assert.ok((await page.locator("#status").innerText()).includes("did not give a PDF"));
  await ctx.close();
});

await browser.close();
server.close();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll extension checks passed");
process.exit(failed ? 1 : 0);
