/** Real-browser test: a teacher sets, changes and removes the minimum-attendance cut-off of an assignment. */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { openSection } from "./sidebar.mjs";

const PORT = 4201;
const BASE = `http://localhost:${PORT}`;
const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1366, height: 1000 } });
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));
let failed = 0;
async function step(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); }
  catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message.split("\n").slice(0, 6).join("\n    ")}`); }
}
console.log("Assignments: attendance cut-off");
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
const state = () => page.evaluate(() => JSON.parse(localStorage.getItem("ts_workspace_state_v1")).assignments[0]);

await step("each assignment shows its release date, status and submissions received", async () => {
  const text = await page.locator("body").innerText();
  assert.match(text, /Release:/);
  assert.match(text, /Submissions: \d+ of \d+/);
  assert.match(text, /Open|Closed|Scheduled|Under evaluation|Results published/);
  assert.doesNotMatch(text, /Propose Marks/);
});
await step("an assignment starts open to everyone", async () => {
  await page.getByText("Open to all enrolled students.").first().waitFor();
});
await step("setting a cut-off shows who qualifies and is saved on the assignment", async () => {
  await page.getByRole("button", { name: "Set a cut-off" }).first().click();
  await page.getByLabel("Minimum attendance").fill("80");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText(/80%/).first().waitFor();
  assert.match(await page.locator("body").innerText(), /qualify/);
  await page.waitForTimeout(600);
  const a = await state();
  assert.equal(a.minAttendancePct, 80);
  assert.equal(a.deliveryType, "attendance_min");
});
await step("the cut-off can be removed again", async () => {
  await page.getByRole("button", { name: "Change" }).first().click();
  await page.getByRole("button", { name: "Remove cut-off" }).click();
  await page.getByText("Open to all enrolled students.").first().waitFor();
  await page.waitForTimeout(600);
  const a = await state();
  assert.equal(a.minAttendancePct, undefined);
  assert.equal(a.deliveryType, "all");
});
await step("no security-policy violations or page errors", async () => {
  assert.deepEqual(problems, [], problems.join("\n"));
});
await browser.close();
server.kill();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll assignment cut-off checks passed");
process.exit(failed ? 1 : 0);
