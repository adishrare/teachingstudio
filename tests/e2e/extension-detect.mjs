/**
 * The real extension loaded in Chrome: a tab that opens a PDF gets the "PDF" mark on the toolbar button,
 * and a tab that opens an ordinary page does not. (Needs Chrome for Testing or Chromium, which allow loading an extension from a folder.)
 */
import http from "node:http";
import assert from "node:assert/strict";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { chromium } from "playwright-core";

assert.equal(spawnSync(process.execPath, ["scripts/build-extension.mjs"]).status, 0);
const dir = path.resolve("extension-dist/chrome");
const srv = http.createServer((req, res) => {
  if (req.url === "/p.pdf") { res.writeHead(200, { "content-type": "application/pdf" }); return res.end("%PDF-1.4\n%%EOF"); }
  res.writeHead(200, { "content-type": "text/html" }); res.end("<html><body>an ordinary page</body></html>");
}).listen(4303);
const ctx = await chromium.launchPersistentContext("/tmp/pw-ext-detect", { executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true, args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`, "--headless=new"] });
let failed = 0;
try {
  await new Promise((r) => setTimeout(r, 2500));
  const sw = ctx.serviceWorkers()[0];
  assert.ok(sw, "the extension's background part started");
  const badge = (needle) => sw.evaluate(async (n) => { const t = (await chrome.tabs.query({})).find((x) => x.url?.includes(n)); return t ? chrome.action.getBadgeText({ tabId: t.id }) : "no tab"; }, needle);
  const a = await ctx.newPage(); await a.goto("http://localhost:4303/p.pdf").catch(() => {});
  const b = await ctx.newPage(); await b.goto("http://localhost:4303/page.html");
  await new Promise((r) => setTimeout(r, 4000));
  assert.equal(await badge("p.pdf"), "PDF"); console.log("  ✓ a tab showing a PDF gets the PDF mark");
  assert.equal(await badge("page.html"), ""); console.log("  ✓ an ordinary page does not");
  // The content part on the Wingfold Edu website lends the access token (and only that) to the extension.
  await ctx.route("https://teachingstudio.vercel.app/**", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<html><body>Wingfold Edu</body></html>" }));
  const app = await ctx.newPage(); await app.goto("https://teachingstudio.vercel.app/library/");
  const jwt = "aaa.bbb.ccc";
  await app.evaluate((t) => localStorage.setItem("sb-proj-auth-token", JSON.stringify({ access_token: t, refresh_token: "SECRET-REFRESH", expires_at: Math.floor(Date.now() / 1000) + 3000, user: { email: "t@institute.edu.in" } })), jwt);
  const lent = await sw.evaluate(async () => { const t = (await chrome.tabs.query({})).find((x) => x.url?.includes("teachingstudio.vercel.app")); return chrome.tabs.sendMessage(t.id, { type: "wingfold:session" }); });
  assert.equal(lent.session.accessToken, jwt); assert.equal(lent.session.email, "t@institute.edu.in");
  assert.ok(!JSON.stringify(lent).includes("SECRET-REFRESH"), "the refresh token is never lent");
  console.log("  ✓ the website lends the access token only, and not the refresh token");
  await app.evaluate(() => localStorage.clear());
  const none = await sw.evaluate(async () => { const t = (await chrome.tabs.query({})).find((x) => x.url?.includes("teachingstudio.vercel.app")); return chrome.tabs.sendMessage(t.id, { type: "wingfold:session" }); });
  assert.equal(none.session, null); console.log("  ✓ signed out: nothing is lent");
} catch (e) { failed++; console.log(`  ✗ ${e.message}`); }
await ctx.close(); srv.close();
console.log(failed ? "\n1 check failed" : "\nAll extension detection checks passed");
process.exit(failed ? 1 : 0);
