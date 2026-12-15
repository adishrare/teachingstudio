/** Real-browser test: Attendance has Theory and Lab pages plus Settings; lab groups made there are used by Lab Attendance and CA. */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { openSection } from "./sidebar.mjs";

const PORT = 4204;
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
console.log("Attendance: theory, lab and settings");
await page.goto(`${BASE}/login/`);
await page.evaluate(() => {
  localStorage.clear();
  localStorage.setItem("ts_demo_session", JSON.stringify({ email: "t@institute.edu.in", fullName: "Dr. Pilot Faculty", role: "teacher" }));
});
await page.goto(`${BASE}/dashboard/`);
await page.waitForTimeout(800);
const first = await page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem("ts_workspace_state_v1"));
  const counts = {};
  for (const x of s.students) counts[x.courseId] = (counts[x.courseId] ?? 0) + 1;
  const courseId = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
  return { courseId, n: counts[courseId], theory: s.attendanceSessions.filter((a) => a.courseId === courseId && !a.labGroupLabel).length };
});
await page.evaluate((id) => {
  const s = JSON.parse(localStorage.getItem("ts_workspace_state_v1"));
  s.courses = s.courses.map((c) => (c.id === id ? { ...c, courseType: "integrated" } : c));
  localStorage.setItem("ts_workspace_state_v1", JSON.stringify(s));
}, first.courseId);
await page.goto(`${BASE}/course/?id=${first.courseId}`);
await openSection(page, "Attendance");
const st = () => page.evaluate(() => JSON.parse(localStorage.getItem("ts_workspace_state_v1")));

await step("the first page is Attendance, with Theory Attendance and Lab Attendance; the second is Settings", async () => {
  await page.getByRole("tab", { name: "Attendance", exact: true }).waitFor();
  await page.getByRole("tab", { name: "Settings", exact: true }).waitFor();
  await page.getByRole("tab", { name: "Theory Attendance" }).waitFor();
  await page.getByRole("tab", { name: "Lab Attendance" }).waitFor();
  assert.equal(await page.getByRole("tab", { name: "Theory Attendance" }).getAttribute("aria-selected"), "true");
});
await step("Lab Attendance says so when there are no groups, and leads to Settings", async () => {
  await page.getByRole("tab", { name: "Lab Attendance" }).click();
  await page.getByText("No lab groups yet.").first().waitFor();
  await page.getByRole("button", { name: "Go to Settings" }).click();
  await page.getByText("Laboratory Groups").waitFor();
});
await step("a group is made in Settings with chosen students", async () => {
  await page.getByRole("button", { name: "Add Group" }).click();
  await page.getByLabel("Group name").fill("Batch A");
  const boxes = page.locator("form input[type=checkbox]");
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await page.getByRole("button", { name: "Save Group" }).click();
  await page.getByText(/Created “Batch A” with 2 students/).waitFor();
  const s = await st();
  assert.equal(s.studentGroups.filter((g) => g.name === "Batch A" && g.kind === "lab").length, 1);
});
await step("a duplicate name or an empty group is refused", async () => {
  await page.getByRole("button", { name: "Add Group" }).click();
  await page.getByLabel("Group name").fill("batch a");
  await page.getByRole("button", { name: "Save Group" }).click();
  await page.getByText(/already exists/).waitFor();
  await page.getByLabel("Group name").fill("Batch B");
  await page.getByRole("button", { name: "Save Group" }).click();
  await page.getByText("Choose at least one student.").waitFor();
  await page.getByRole("button", { name: "Cancel" }).click();
});
await step("Lab Attendance takes a class for that group's students only, kept apart from theory", async () => {
  await page.getByRole("tab", { name: "Attendance", exact: true }).click();
  await page.getByRole("tab", { name: "Lab Attendance" }).click();
  await page.getByRole("button", { name: "Add Class Column" }).click();
  await page.waitForTimeout(500);
  const s = await st();
  const lab = s.attendanceSessions.filter((a) => a.labGroupLabel === "Batch A");
  assert.equal(lab.length, 1);
  assert.equal(s.attendanceEntries.filter((e) => e.sessionId === lab[0].id).length, 2);
  assert.equal(s.attendanceSessions.filter((a) => a.courseId === first.courseId && !a.labGroupLabel).length, first.theory);
  await page.getByRole("tab", { name: "Theory Attendance" }).click();
  assert.equal(await page.locator("th[scope=col]").count(), first.theory);
});
await step("Continuous Assessment shows the same group and points to Settings", async () => {
  await openSection(page, "Continuous assessment");
  await page.getByRole("button", { name: /Lab/ }).first().click();
  await page.getByText(/Batch A/).first().waitFor();
  assert.match(await page.locator("body").innerText(), /Attendance → Settings/);
  assert.equal(await page.getByRole("button", { name: "Add Group" }).count(), 0);
});
await step("no security-policy violations or page errors", async () => {
  assert.deepEqual(problems, [], problems.join("\n"));
});
await browser.close();
server.kill();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll lab attendance checks passed");
process.exit(failed ? 1 : 0);
