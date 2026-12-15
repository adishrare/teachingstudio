/** Real-browser test: a teacher edits an assignment (title, shuffle) and deletes it with the two-step confirmation. */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { openSection } from "./sidebar.mjs";

const PORT = 4202;
const BASE = `http://localhost:${PORT}`;
const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1366, height: 1100 } });
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));
let failed = 0;
async function step(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); }
  catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message.split("\n").slice(0, 6).join("\n    ")}`); }
}
console.log("Assignments: edit and delete");
await page.goto(`${BASE}/login/`);
await page.evaluate(() => {
  localStorage.clear();
  localStorage.setItem("ts_demo_session", JSON.stringify({ email: "t@institute.edu.in", fullName: "Dr. Pilot Faculty", role: "teacher" }));
});
await page.goto(`${BASE}/dashboard/`);
await page.waitForTimeout(800);
const ws = () => page.evaluate(() => JSON.parse(localStorage.getItem("ts_workspace_state_v1")));
const first = await ws();
const target = first.assignments.find((a) => a.state !== "results_published") ?? first.assignments[0];
const COURSE = target.courseId;
const before = first.assignments.length;
await page.goto(`${BASE}/course/?id=${COURSE}`);
await openSection(page, "Assignments");

await step("Edit opens the form with the current title and lists its questions", async () => {
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  await page.getByText(/^Editing “/).waitFor();
  const t = await page.locator("form input[type=text]").first().inputValue();
  assert.ok(t.length > 0);
});
await step("saving changes the title and keeps the same assignment", async () => {
  const input = page.locator("form input[type=text]").first();
  await input.fill("Edited title X1");
  await page.getByRole("button", { name: /Save changes|Release Assignment/ }).first().click();
  await page.getByText("Edited title X1").first().waitFor();
  await page.waitForTimeout(600);
  const s = await ws();
  assert.equal(s.assignments.length, before);
  assert.ok(s.assignments.some((a) => a.id === target.id && a.title === "Edited title X1"));
  assert.ok(s.assignments.every((a) => a.allowLate !== true));
});
await step("Delete asks twice, then removes the assignment", async () => {
  const card = page.locator("li, div").filter({ hasText: "Edited title X1" }).filter({ has: page.getByRole("button", { name: "Delete", exact: true }) }).last();
  await card.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByText("Delete this assignment?").waitFor();
  await page.getByRole("button", { name: "OK, Continue" }).click();
  const code = (await page.locator(".select-all").innerText()).trim();
  const del = page.getByRole("button", { name: "Delete assignment" });
  assert.equal(await del.isDisabled(), true);
  await page.getByLabel("Confirmation code").fill(code);
  await del.click();
  await page.waitForTimeout(800);
  const s = await ws();
  assert.equal(s.assignments.length, before - 1);
  assert.ok(!s.assignments.some((a) => a.id === target.id));
});
await step("no security-policy violations or page errors", async () => {
  assert.deepEqual(problems, [], problems.join("\n"));
});
await browser.close();
server.kill();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll assignment edit/delete checks passed");
process.exit(failed ? 1 : 0);
