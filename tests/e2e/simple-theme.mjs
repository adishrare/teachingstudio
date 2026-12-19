/** Real-browser test: the Simple colours option switches the theme, is remembered, and can be switched back. */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
const PORT = 4198;
const BASE = `http://localhost:${PORT}`;
const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const problems = [];
page.on("pageerror", (e) => problems.push(e.message));
let failed = 0;
async function step(name, fn) { try { await fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message.split("\n")[0]}`); } }
const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
await page.goto(`${BASE}/login/`);
await page.evaluate(() => { localStorage.clear(); localStorage.setItem("ts_palette", "classic"); localStorage.setItem("ts_demo_session", JSON.stringify({ email: "t@institute.edu.in", fullName: "Dr. Pilot Faculty", role: "teacher" })); });
await page.goto(`${BASE}/dashboard/`);
await page.getByRole("button", { name: "Switch to simple colours" }).waitFor();
console.log("Simple colours");
await step("Classic is kept when someone chose it", async () => { assert.equal(await page.evaluate(() => document.documentElement.classList.contains("theme-simple")), false); });
await step("Simple colours button turns it on: white page", async () => {
  await page.getByRole("button", { name: "Switch to simple colours" }).click();
  assert.equal(await bg(), "rgb(255, 255, 255)");
  await page.waitForTimeout(700);
  await page.screenshot({ path: "/tmp/simple-dashboard.png" });
});
await step("it is remembered after a reload", async () => {
  await page.reload(); await page.waitForTimeout(500);
  assert.equal(await bg(), "rgb(255, 255, 255)");
});
await step("Classic colours button switches back", async () => {
  await page.getByRole("button", { name: "Switch to classic colours" }).click();
  assert.notEqual(await bg(), "rgb(255, 255, 255)");
});
await step("a new visitor gets Simple colours on the landing page", async () => {
  const fresh = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await fresh.goto(`${BASE}/`);
  await fresh.waitForFunction(() => document.documentElement.classList.contains("theme-simple"));
  assert.equal(await fresh.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(255, 255, 255)");
  await fresh.close();
});
await step("no flash: the palette is right before the page is drawn, for new visitors and for someone who chose Classic", async () => {
  for (const [saved, expectSimple] of [[null, true], ["classic", false]]) {
    const pg = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await pg.addInitScript((v) => { try { if (v) localStorage.setItem("ts_palette", v); else localStorage.removeItem("ts_palette"); } catch {} document.addEventListener("DOMContentLoaded", () => { window.__classAtParse = document.documentElement.className; }); }, saved);
    await pg.goto(`${BASE}/`);
    const atParse = await pg.evaluate(() => window.__classAtParse);
    assert.equal(atParse.includes("theme-simple"), expectSimple, `class at parse time was "${atParse}" for ${saved ?? "a new visitor"}`);
    await pg.close();
  }
});
await step("no page errors", async () => assert.deepEqual(problems, []));
await browser.close(); server.kill();
if (failed) { console.log(`${failed} check(s) failed`); process.exit(1); }
console.log("All simple theme checks passed");
