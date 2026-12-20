/** Real-browser test: what a teacher writes in the Teaching profile appears in the CV by itself. */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const PORT = 4203;
const BASE = `http://localhost:${PORT}`;
const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1366, height: 1000 } });
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
let failed = 0;
async function step(name, fn) { try { await fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message.split("\n").slice(0, 6).join("\n    ")}`); } }

console.log("Teaching profile feeds the CV");
await page.goto(`${BASE}/login/`);
await page.evaluate(() => { localStorage.clear(); localStorage.setItem("ts_demo_session", JSON.stringify({ email: "t@institute.edu.in", fullName: "Dr. Pilot Faculty", role: "teacher" })); });
await page.goto(`${BASE}/dashboard/`);
await page.waitForTimeout(800);

await step("the Teaching profile lists the CV categories as buttons", async () => {
  for (const g of ["conferences", "research", "recognition", "outreach", "service"]) assert.equal(await page.getByTestId(`tp-group-${g}`).count(), 1, g);
});
await step("entries typed under Awards, Patents and Invited talks are saved", async () => {
  for (const [sec, text] of [["awards", "Best Teacher Award, HITK, 2024\n- Young Faculty Award, 2023"], ["patents", "Fiber-optic NPK sensor (filed)"], ["talks", "Keynote on photonic crystals, 2025"]]) {
    await page.goto(`${BASE}/teaching-profile/?section=${sec}`);
    await page.getByTestId("ptp-text").waitFor();
    await page.getByTestId("ptp-text").fill(text);
    await page.getByTestId("ptp-save").click();
    await page.getByTestId("ptp-saved").waitFor();
  }
});
await step("the dashboard panel counts the entries", async () => {
  await page.goto(`${BASE}/dashboard/`);
  await page.getByTestId("tp-group-recognition").click();
  assert.equal((await page.getByTestId("tp-awards").innerText()).replace(/\s+/g, " ").trim(), "Awards and honours 2");
});
await step("the CV page shows them as coming from the Teaching profile, and the CV contains them", async () => {
  await page.goto(`${BASE}/profile/`);
  await page.getByTestId("cv-from-profile").waitFor();
  assert.equal(await page.locator("textarea[value]").count(), 0);
  assert.match(await page.getByTestId("cv-link-awards").innerText(), /2/);
  const cv = await page.locator("#cv-print-source").textContent();
  for (const t of ["Best Teacher Award, HITK, 2024", "Young Faculty Award, 2023", "Fiber-optic NPK sensor (filed)", "Keynote on photonic crystals, 2025"]) assert.ok(cv.includes(t), t);
});
await step("no page errors", async () => assert.deepEqual(problems, []));
await browser.close(); server.kill();
if (failed) { console.log(`${failed} check(s) failed`); process.exit(1); }
console.log("All Teaching profile to CV checks passed");
