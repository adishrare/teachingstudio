/** Real-browser test: the AI helpers of assignments are present, guarded, and fail kindly when offline. */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { openSection } from "./sidebar.mjs";

const PORT = 4203;
const BASE = `http://localhost:${PORT}`;
const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1366, height: 1200 } });
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));
let failed = 0;
async function step(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); }
  catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message.split("\n").slice(0, 6).join("\n    ")}`); }
}
console.log("Assignments: AI helpers");
await page.goto(`${BASE}/login/`);
await page.evaluate(() => {
  localStorage.clear();
  localStorage.setItem("ts_demo_session", JSON.stringify({ email: "t@institute.edu.in", fullName: "Dr. Pilot Faculty", role: "teacher" }));
});
await page.goto(`${BASE}/dashboard/`);
await page.waitForTimeout(800);
const COURSE = await page.evaluate(() => JSON.parse(localStorage.getItem("ts_workspace_state_v1")).assignments[0].courseId);
await page.goto(`${BASE}/course/?id=${COURSE}`);
await openSection(page, "Assignments");

await step("the question writer needs material before it can run", async () => {
  await page.getByRole("button", { name: "Add Assignment" }).click();
  await page.getByRole("button", { name: /Write questions with AI/ }).click();
  const go = page.getByRole("button", { name: "Write questions", exact: true });
  assert.equal(await go.isDisabled(), true);
  await page.getByPlaceholder("Paste lecture notes or a passage here…").fill("Z-transform of a causal sequence converges for |z| greater than the largest pole magnitude. ".repeat(3));
  assert.equal(await go.isDisabled(), false);
  await page.getByLabel("Read a PDF, slides or Word file").waitFor({ state: "attached" });
});
await step("offline, it says so plainly and adds nothing", async () => {
  await page.getByRole("button", { name: "Write questions", exact: true }).click();
  await page.getByText(/needs the online system/).waitFor();
  assert.equal(await page.getByRole("list", { name: "Questions in this assignment" }).count(), 0);
});
await step("a model answer cannot be drafted for an empty question", async () => {
  await page.getByRole("button", { name: "Draft a model answer with AI" }).click();
  await page.getByText("Write the question first.").waitFor();
});
await step("the evaluation grid offers Propose marks (AI) per question", async () => {
  await page.getByRole("button", { name: "Back", exact: false }).first().click().catch(() => undefined);
  await page.goto(`${BASE}/course/?id=${COURSE}`);
  await openSection(page, "Assignments");
  await page.getByRole("button", { name: /Evaluate/ }).first().click();
  await page.getByRole("button", { name: "Propose marks (AI)" }).first().waitFor();
});
await step("no security-policy violations or page errors", async () => {
  assert.deepEqual(problems, [], problems.join("\n"));
});
await browser.close();
server.kill();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll assignment AI checks passed");
process.exit(failed ? 1 : 0);
