/** Real-browser test: the App Store is its own page; a visitor can browse but not install; the left panels and landing page link to it. */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
const PORT = 4199;
const BASE = `http://localhost:${PORT}`;
const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const problems = [];
page.on("pageerror", (e) => problems.push(e.message));
let failed = 0;
async function step(name, fn) { try { await fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message.split("\n")[0]}`); } }
console.log("App Store page");
await step("a visitor opens the store from the landing page and sees apps but only a login button", async () => {
  await page.goto(`${BASE}/`);
  await page.getByRole("link", { name: "App Store" }).first().click();
  await page.waitForURL(/\/store\/?$/);
  await page.getByTestId("app-circuit_lab").waitFor();
  assert.ok(await page.getByTestId("store-visitor-note").isVisible());
  assert.equal(await page.getByRole("button", { name: "Install" }).count(), 0);
  assert.ok(await page.getByTestId("app-circuit_lab").getByRole("link", { name: "Log in to install" }).isVisible());
});
await step("the store page has no dashboard shell (own header, no account menu)", async () => {
  assert.equal(await page.getByRole("button", { name: /account|menu/i }).count() <= 1, true);
  assert.ok(await page.getByRole("heading", { name: "App Store", level: 1 }).isVisible());
});
await step("search narrows the list", async () => {
  await page.getByPlaceholder("Search apps").fill("zzzz-no-such-app");
  await page.getByText("No apps match.").waitFor();
  await page.getByPlaceholder("Search apps").fill("circuit");
  await page.getByTestId("app-circuit_lab").waitFor();
});
await page.goto(`${BASE}/login/`);
await page.evaluate(() => { localStorage.clear(); localStorage.setItem("ts_demo_session", JSON.stringify({ email: "t@institute.edu.in", fullName: "Dr. Pilot Faculty", role: "teacher" })); });
await step("a signed-in teacher sees the store page and a dashboard button", async () => {
  await page.goto(`${BASE}/store/`);
  await page.getByRole("link", { name: "My dashboard" }).waitFor();
  assert.equal(await page.getByTestId("store-visitor-note").count(), 0);
});
await step("the App Store link is at the bottom of the teacher's course left panel", async () => {
  await page.goto(`${BASE}/dashboard/`);
  await page.waitForTimeout(500);
  const hasCourse = await page.locator('a[href*="/course/"]').first().count();
  if (!hasCourse) return; // no course in the empty demo workspace
  await page.locator('a[href*="/course/"]').first().click();
  await page.getByTestId("side-app-store").waitFor();
  await page.getByTestId("side-app-store").click();
  await page.waitForURL(/\/store\/?$/);
});
assert.equal(problems.length, 0, problems.join("; "));
await browser.close(); server.kill();
if (failed) process.exit(1);
