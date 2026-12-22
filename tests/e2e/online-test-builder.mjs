/** Real-browser test (demo mode, no database): the Online tests section is in the course side panel and says plainly that it needs the online system. */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { openSection } from "./sidebar.mjs";

const PORT = 4209;
const BASE = `http://localhost:${PORT}`;
const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1366, height: 1200 } });
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
let failed = 0;
async function step(name, fn) { try { await fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message.split("\n").slice(0, 6).join("\n    ")}`); } }
console.log("Online test builder (demo)");
await page.goto(`${BASE}/login/`);
await page.evaluate(() => { localStorage.clear(); localStorage.setItem("ts_demo_session", JSON.stringify({ email: "t@institute.edu.in", fullName: "Dr. Pilot Faculty", role: "teacher" })); });
await page.goto(`${BASE}/dashboard/`);
await page.waitForTimeout(800);
const id = await page.evaluate(() => JSON.parse(localStorage.getItem("ts_workspace_state_v1")).courses[0].id);
await page.goto(`${BASE}/course/?id=${id}`);
await step("Online tests sits under Tests and Assessments and opens", async () => {
  await openSection(page, "Online tests");
  await page.getByRole("heading", { name: /Online tests/ }).waitFor();
  assert.match(await page.getByText(/every question must carry a CO and a Bloom/i).innerText(), /Bloom/);
});
await step("without a database it says so, and does not pretend", async () => {
  await page.getByTestId("ot-fail").waitFor();
  assert.match(await page.getByTestId("ot-fail").innerText(), /online system/);
});
await step("no page errors", async () => assert.deepEqual(problems, []));
await browser.close(); server.kill();
if (failed) { console.log(`${failed} check(s) failed`); process.exit(1); }
console.log("All online test builder checks passed");
