/** Real-browser test: the six landing highlights, the Creative design link in both side panels, and the pages' offline state (the preview has no database). */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
const PORT = 4201;
const BASE = `http://localhost:${PORT}`;
const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1366, height: 1000 } });
const problems = [];
page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
let failed = 0;
async function step(name, fn) { try { await fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message.split("\n")[0]}`); } }
const signIn = (role, email) => page.evaluate(([r, e]) => { localStorage.clear(); localStorage.setItem("ts_demo_session", JSON.stringify({ email: e, fullName: "Demo Person", role: r })); }, [role, email]);

console.log("Creative design and the landing highlights");
await step("the landing page highlights six strengths, the last one new", async () => {
  await page.goto(`${BASE}/`);
  const items = page.getByTestId("home-highlights").locator("li");
  assert.equal(await items.count(), 6);
  const titles = await items.locator("h3").allTextContents();
  assert.deepEqual(titles, ["Personalised Learning", "Intelligent Assessment", "Simulation App Store", "Data Privacy", "Forum Discussion", "Creative Idea Sharing"]);
  assert.match(await page.getByTestId("highlight-creative").innerText(), /New/);
  await page.screenshot({ path: "/tmp/landing-highlights.png", clip: { x: 0, y: 0, width: 1366, height: 1000 } });
});
await step("on a wide screen the six strengths sit left and the semester changes sit right, side by side", async () => {
  await page.goto(`${BASE}/`);
  const left = await page.getByTestId("home-highlights").boundingBox();
  const right = await page.locator("#strengths-hub").boundingBox();
  assert.ok(left && right && left.x + left.width <= right.x + 1, `left ${JSON.stringify(left)} right ${JSON.stringify(right)}`);
  const h1 = await page.locator("#highlights-heading").boundingBox();
  const h2 = await page.locator("#strengths-hub h2").boundingBox();
  assert.ok(Math.abs(h1.y - h2.y) < 5, "the two headings start at the same height");
  assert.equal(await page.locator('[data-special="yes"]').count(), 2); // Simulation App Store and Creative Idea Sharing are tinted
  await page.locator("#strengths").screenshot({ path: "/tmp/landing-two-col.png" });
});
await step("a teacher's course panel has Creative design", async () => {
  await page.goto(`${BASE}/login/`); await signIn("teacher", "t@institute.edu.in");
  await page.goto(`${BASE}/course/?id=course-ece-501`);
  const link = page.getByTestId("side-creative");
  await link.waitFor();
  assert.equal(await link.getAttribute("href"), "/creative/");
  const block = page.getByTestId("side-special");
  assert.equal(await block.getByTestId("side-app-store").count(), 1); // both special entries sit together in the tinted block
  assert.notEqual(await block.evaluate((e) => getComputedStyle(e).backgroundColor), "rgba(0, 0, 0, 0)");
  await page.getByTestId("side-special").screenshot({ path: "/tmp/side-special.png" });
});
await step("the pages open and say plainly that the online system is needed", async () => {
  for (const path of ["/creative/", "/creative/new/", "/creative/project/?id=x"]) {
    await page.goto(`${BASE}${path}`);
    await page.getByTestId("creative-offline").waitFor();
  }
});
await step("no security-policy violations or page errors", async () => assert.deepEqual(problems, []));
await browser.close(); server.kill();
if (failed) { console.log(`${failed} check(s) failed`); process.exit(1); }
console.log("All creative design checks passed");
