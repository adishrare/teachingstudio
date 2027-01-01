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

fs.writeFileSync("/tmp/ext-e2e.pdf", Buffer.alloc(0));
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
fs.writeFileSync("/tmp/ext-e2e.pdf", pdf());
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
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (aal) => `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "user-1", aal, role: "authenticated", email: "t@institute.edu.in", exp: Math.floor(Date.now() / 1000) + 3600, amr: [] })}.sig`;
const sessionBody = (aal, factors = []) => ({ access_token: jwt(aal), token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: "r1", user: { id: "user-1", aud: "authenticated", email: "t@institute.edu.in", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z", factors } });
async function newWindow({ signedIn = true, driveConnected = true, mfa = false, captcha = false, noted = null } = {}) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const seen = { inserted: null, auth: [], drive: [], opened: [], otpAsked: 0, passwordTried: 0, stored: null };
  const factors = mfa ? [{ id: "f1", factor_type: "totp", status: "verified", friendly_name: "" }] : [];
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "Location" };
  const json = (route, body, status = 200, extra = {}) => route.fulfill({ status, contentType: "application/json", headers: { ...cors, ...extra }, body: JSON.stringify(body) });
  await page.addInitScript(({ base, stored, noted }) => {
    window.__opened = [];
    const K = "__ext_";
    if (stored && localStorage.getItem(`${K}wingfold-extension-auth`) === null && !sessionStorage.getItem("__seeded")) { localStorage.setItem(`${K}wingfold-extension-auth`, JSON.stringify(stored)); sessionStorage.setItem("__seeded", "1"); }
    if (noted) localStorage.setItem(`${K}pdf:5`, JSON.stringify(noted));
    window.chrome = {
      runtime: { getURL: (p) => `${base}/${p}`, id: "test" },
      storage: { local: {
        get: async (k) => { const v = localStorage.getItem(K + k); return v === null ? {} : { [k]: k.startsWith("pdf:") ? JSON.parse(v) : v }; },
        set: async (o) => { for (const [k, v] of Object.entries(o)) localStorage.setItem(K + k, v); },
        remove: async (k) => { localStorage.removeItem(K + k); },
      } },
      tabs: { create: async (o) => { window.__opened.push(o.url); return { id: 9 }; } },
    };
  }, { base: BASE, stored: signedIn ? sessionBody("aal1", factors) : null, noted });
  await page.route("**/*", (route) => {
    const req = route.request(); const url = req.url();
    if (url.startsWith(BASE)) return route.continue();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (url === "https://teachingstudio.vercel.app/extension-config.json") return json(route, { supabaseUrl: SUPA, anonKey: "anon-key-anon-key-anon-key", appUrl: "", captcha });
    if (url.startsWith(`${SUPA}/auth/v1/otp`)) { seen.otpAsked++; return json(route, {}); }
    if (url.startsWith(`${SUPA}/auth/v1/verify`)) return json(route, req.postDataJSON()?.token === "123456" ? sessionBody("aal1", factors) : { code: 403, error_code: "otp_expired", msg: "Token has expired or is invalid" }, req.postDataJSON()?.token === "123456" ? 200 : 403);
    if (url.startsWith(`${SUPA}/auth/v1/token`)) { seen.passwordTried++; const ok = req.postDataJSON()?.password === "right-pass"; return json(route, ok ? sessionBody("aal1", factors) : { code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" }, ok ? 200 : 400); }
    if (url.startsWith(`${SUPA}/auth/v1/user`)) return json(route, sessionBody("aal1", factors).user);
    if (url.startsWith(`${SUPA}/auth/v1/factors/f1/challenge`)) return json(route, { id: "c1", type: "totp", expires_at: Math.floor(Date.now() / 1000) + 300 });
    if (url.startsWith(`${SUPA}/auth/v1/factors/f1/verify`)) return json(route, req.postDataJSON()?.code === "654321" ? { ...sessionBody("aal2", factors), access_token: jwt("aal2") } : { code: 400, error_code: "mfa_verification_failed", msg: "Invalid TOTP code entered" }, req.postDataJSON()?.code === "654321" ? 200 : 400);
    if (url.startsWith(`${SUPA}/auth/v1/logout`)) return route.fulfill({ status: 204, headers: cors });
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
    if (url.startsWith("https://api.openalex.org/works/doi:")) return json(route, url.includes("10.9999%2Fclosed") || url.includes("10.9999/closed") ? { best_oa_location: null, primary_location: { is_oa: false, pdf_url: null }, locations: [] } : { best_oa_location: { is_oa: true, pdf_url: "https://publisher.example/open.pdf" }, locations: [] });
    if (url === "https://publisher.example/open.pdf") return route.fulfill({ status: 200, headers: { ...cors, "access-control-allow-origin": req.headers()["origin"] ?? BASE, "access-control-allow-credentials": "true", "content-type": "application/pdf" }, body: fs.readFileSync("/tmp/ext-e2e.pdf") });
    if (url.startsWith("https://api.crossref.org/works/10.9999"))  return json(route, {}, 404);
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
  assert.deepEqual(chrome.permissions.sort(), ["scripting", "storage", "webRequest"]);
  assert.ok(chrome.background.service_worker && !chrome.background.scripts);
  assert.ok(firefox.background.scripts && firefox.browser_specific_settings.gecko.id);
  assert.equal(chrome.content_scripts, undefined, "no script is kept in web pages; the extension only reads an article page's citation tags on demand");
  for (const f of ["add.html", "add.js", "background.js", "pdfjs/pdf.worker.min.mjs", "icons/icon-128.png"]) assert.ok(fs.existsSync(path.join(DIR, f)), f);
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
  assert.ok(seen.auth.length > 0 && seen.auth.every((a) => /^Bearer [\w-]+\.[\w-]+\.sig$/.test(a)), "every Wingfold call uses the extension's own sign-in");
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

await step("no sign-in yet: signs in with an emailed code, then adds; the sign-in is kept for next time", async () => {
  const { page, seen, ctx } = await newWindow({ signedIn: false });
  await page.goto(q({ url: `${BASE}/paper.pdf` }));
  await page.locator("#s-email").waitFor({ timeout: 40000 });
  await page.locator("#s-email").fill("t@institute.edu.in");
  await page.locator("#s-go").click();
  assert.ok((await page.locator("#status").innerText()).includes("Privacy Notice"));
  await page.locator("#s-consent").check();
  await page.locator("#s-go").click();
  await page.locator("#s-code").waitFor();
  assert.equal(seen.otpAsked, 1);
  await page.locator("#s-code").fill("000000");
  await page.locator("#s-go").click();
  await page.waitForFunction(() => /Invalid or expired/.test(document.getElementById("status").textContent));
  await page.locator("#s-code").fill("123456");
  await page.locator("#s-go").click();
  await page.locator("#f-title").waitFor({ timeout: 40000 });
  assert.equal(seen.inserted, null);
  await page.reload();
  await page.locator("#f-title").waitFor({ timeout: 40000 });
  assert.equal(await page.locator("#s-email").count(), 0, "no second sign-in");
  assert.ok((await page.locator("#who").innerText()).includes("t@institute.edu.in"));
  await page.locator("#signout").click();
  await page.locator("#s-email").waitFor({ timeout: 40000 });
  await ctx.close();
});

await step("sign-in by password: a wrong password is refused, the right one works", async () => {
  const { page, seen, ctx } = await newWindow({ signedIn: false });
  await page.goto(q({ url: `${BASE}/paper.pdf` }));
  await page.locator("#s-mode").click();
  await page.locator("#s-email").fill("t@institute.edu.in");
  await page.locator("#s-secret").fill("wrong");
  await page.locator("#s-consent").check();
  await page.locator("#s-go").click();
  await page.waitForFunction(() => /Invalid email or password/.test(document.getElementById("status").textContent));
  await page.locator("#s-secret").fill("right-pass");
  await page.locator("#s-go").click();
  await page.locator("#f-title").waitFor({ timeout: 40000 });
  assert.equal(seen.passwordTried, 2);
  assert.equal(await page.locator("#s-secret").count(), 0);
  await ctx.close();
});

await step("an account with an authenticator app is asked for its code", async () => {
  const { page, ctx } = await newWindow({ signedIn: false, mfa: true });
  await page.goto(q({ url: `${BASE}/paper.pdf` }));
  await page.locator("#s-mode").click();
  await page.locator("#s-email").fill("t@institute.edu.in");
  await page.locator("#s-secret").fill("right-pass");
  await page.locator("#s-consent").check();
  await page.locator("#s-go").click();
  await page.locator("#s-totp").waitFor();
  assert.equal(await page.locator("#f-title").count(), 0, "nothing opens before the second step");
  await page.locator("#s-totp").fill("111111");
  await page.locator("#s-verify").click();
  await page.waitForFunction(() => /not right/.test(document.getElementById("status").textContent));
  await page.locator("#s-totp").fill("654321");
  await page.locator("#s-verify").click();
  await page.locator("#f-title").waitFor({ timeout: 40000 });
  await ctx.close();
});

await step("if the website asks for a bot check, the extension says so and does not try", async () => {
  const { page, seen, ctx } = await newWindow({ signedIn: false, captcha: true });
  await page.goto(q({ url: `${BASE}/paper.pdf` }));
  await page.locator("#s-email").fill("t@institute.edu.in");
  await page.locator("#s-consent").check();
  await page.locator("#s-go").click();
  await page.waitForFunction(() => /security check/.test(document.getElementById("status").textContent));
  assert.equal(seen.otpAsked, 0);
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
  await page.locator("#pick-own").waitFor({ timeout: 40000 });
  assert.ok((await page.locator("#status").innerText()).includes("did not give a PDF"));
  await ctx.close();
});

const article = (doi) => ({ url: "", pageUrl: "https://journal.example/article/1", title: "Bends in valley photonic crystal waveguides", at: Date.now(),
  meta: { title: "Bends in valley photonic crystal waveguides", authors: ["Lovelace, Ada", "Babbage, Charles"], doi, pdfUrl: "", journal: "Open Optics Journal", publisher: "", year: 2022, keywords: ["Photonic crystals", "Waveguides"], abstract: "We study bends.", isbn: "" } });

await step("an article page: its details are filled from the page, the free PDF is found by DOI, and it is added without browsing", async () => {
  const { page, seen, ctx } = await newWindow({ noted: article("10.1234/valley.2022.001") });
  await page.goto(q({ tab: "5", page: "https://journal.example/article/1", title: "Bends | Open Journal" }));
  await page.locator("#f-title").waitFor({ timeout: 40000 });
  assert.equal(await page.locator("#pick-own").count(), 0);
  assert.equal(await page.locator("#f-title").inputValue(), "Bends in valley photonic crystal waveguides");
  assert.ok((await page.locator("#f-authors").inputValue()).includes("Lovelace"));
  assert.equal(await page.locator("#f-venue").inputValue(), "Open Optics Journal");
  assert.equal(await page.locator("#f-group").inputValue(), "journals");
  assert.equal(await page.locator("#f-category").inputValue(), "k-photonic-crystals");
  await page.locator("#f-add").click();
  await page.waitForFunction(() => /^Added to/.test(document.getElementById("status").textContent), null, { timeout: 40000 });
  assert.equal(seen.inserted.abstract.includes("We study bends"), true);
  assert.equal(seen.inserted.file_path, "gdrive:file123");
  await ctx.close();
});

await step("an article with no free PDF says so, and only offers the file on the computer as a small extra", async () => {
  const { page, seen, ctx } = await newWindow({ noted: article("10.9999/closed.1") });
  await page.goto(q({ tab: "5", page: "https://journal.example/article/2" }));
  await page.locator("#pick-own").waitFor({ timeout: 40000 });
  assert.ok((await page.locator("#status").innerText()).includes("No free PDF"));
  assert.equal(await page.locator("#f-add").count(), 0);
  assert.equal(seen.inserted, null);
  await ctx.close();
});

await browser.close();
server.close();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll extension checks passed");
process.exit(failed ? 1 : 0);
