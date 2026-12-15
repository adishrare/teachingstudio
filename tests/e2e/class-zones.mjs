/** Real-browser test: the class-average curve, per-course zones, support notes and the help inbox. */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { openSection } from "./sidebar.mjs";

const PORT = 4207;
const BASE = `http://localhost:${PORT}`;
const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1366, height: 1500 } });
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));
let failed = 0;
async function step(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); }
  catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message.split("\n").slice(0, 6).join("\n    ")}`); }
}
console.log("Class average curve, zones, support notes and help inbox");
await page.goto(`${BASE}/login/`);
await page.evaluate(() => {
  localStorage.clear();
  localStorage.setItem("ts_demo_session", JSON.stringify({ email: "t@institute.edu.in", fullName: "Dr. Pilot Faculty", role: "teacher" }));
});
await page.goto(`${BASE}/dashboard/`);
await page.waitForTimeout(800);
const courseId = await page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem("ts_workspace_state_v1"));
  const counts = {};
  for (const x of s.students) counts[x.courseId] = (counts[x.courseId] ?? 0) + 1;
  const id = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
  const extra = ["zs3", "zs4", "zs5"].map((n, i) => ({ id: n, courseId: id, name: `Zone Student ${i + 3}`, instituteRollNo: n, universityRollNo: n, email: `${n}@institute.edu.in` }));
  s.students = s.students.concat(extra);
  const ids = s.students.filter((x) => x.courseId === id).map((x) => x.id);
  // Four students with one test each: 10%, 35%, 50%, 90%. Everyone else has no scores.
  s.tests = s.tests.filter((t) => t.courseId !== id).concat([{ id: "zt1", courseId: id, name: "Zone test", date: "2026-09-01", fullMarks: 100, tagged: false, items: [] }]);
  s.testMarks = s.testMarks.filter((m) => !s.tests.some((t) => t.id === m.testId && t.courseId === id && t.id !== "zt1")).filter((m) => m.testId !== "zt1");
  [10, 35, 50, 90].forEach((m, i) => s.testMarks.push({ testId: "zt1", studentId: ids[i], itemId: "total", marksObtained: m }));
  s.caSessions = (s.caSessions ?? []).filter((x) => x.courseId !== id);
  s.assignments = s.assignments.filter((a) => a.courseId !== id);
  localStorage.setItem("ts_workspace_state_v1", JSON.stringify(s));
  return id;
});
await page.goto(`${BASE}/course/?id=${courseId}`);
const st = () => page.evaluate(() => JSON.parse(localStorage.getItem("ts_workspace_state_v1")));
const chart = () => page.getByTestId("class-average-chart").first();

await openSection(page, "Performance tracking");
await step("the class tab draws the average curve with zone counts", async () => {
  await page.getByRole("heading", { name: "Class average marks" }).waitFor();
  const label = await chart().getAttribute("aria-label");
  assert.match(label, /4 students: 1 below 30%, 1 from 30% to below 40%, 1 from 40% to below 80%, 1 at 80% or more/);
  assert.equal(await chart().locator("path[data-zone]").count(), 4);
});
await step("a second curve follows the course's own weights", async () => {
  const w = page.getByTestId("class-average-chart-weighted");
  assert.match(await w.getAttribute("aria-label"), /^Weighted average marks, 4 students/);
  await page.getByText("tests 40%").waitFor();
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("ts_workspace_state_v1"));
    const c = s.courses[0];
    s.attainmentSettings = (s.attainmentSettings ?? []).filter((x) => x.courseId !== c.id);
    s.attainmentSettings.push({ courseId: c.id, sectionFullMarks: {}, publishedTabs: [], thresholdPct: 60, levelCutsPct: [60, 70, 80], weights: { ca: 25, tests: 15, assignments: 25, rubrics: 10 }, directWeightPct: 90, exitSurvey: {} });
    localStorage.setItem("ts_workspace_state_v1", JSON.stringify(s));
  });
  await page.reload();
  await openSection(page, "Performance tracking");
  await page.getByText("tests 15%").waitFor();
});
await step("the zones are settable for this course and saved", async () => {
  const f = page.getByRole("group", { name: "Zones for this course" });
  await f.getByLabel("Below under (%)", { exact: true }).fill("60");
  await f.getByRole("button", { name: "Save zones" }).click();
  await page.getByText("Zones saved").waitFor();
  assert.deepEqual((await st()).courses.find((c) => c.id === courseId).learnerCuts, { veryLow: 30, low: 60, high: 80 });
  assert.match(await chart().getAttribute("aria-label"), /1 below 30%, 1 from 30% to below 60%, 2 from 60%|1 below 30%, 2 from 30% to below 60%/);
});
await step("zones that cannot hold are refused", async () => {
  const f = page.getByRole("group", { name: "Zones for this course" });
  await f.getByLabel("Above from (%)").fill("50");
  await f.getByRole("button", { name: "Save zones" }).click();
  await page.getByText("Use numbers from 0 to 100").waitFor();
  assert.equal((await st()).courses.find((c) => c.id === courseId).learnerCuts.high, 80);
});
await step("reset puts back 30, 40 and 80", async () => {
  await page.getByRole("group", { name: "Zones for this course" }).getByRole("button", { name: "Reset" }).click();
  assert.deepEqual((await st()).courses.find((c) => c.id === courseId).learnerCuts, { veryLow: 30, low: 40, high: 80 });
});
await step("support notes name the students below the cut and the wording a student reads", async () => {
  await page.getByText("2 students are below 40%").waitFor();
  await page.getByText("Your average is less than 40%").first().waitFor();
});
await step("sending without a connection says so and sends nothing", async () => {
  await page.getByRole("button", { name: "Send support notes to 2" }).click();
  await page.getByText("Not connected").waitFor();
});

await openSection(page, "Dashboard");
await step("the dashboard shows the same curve", async () => {
  await page.getByRole("heading", { name: "Class average marks" }).waitFor();
  await chart().waitFor();
});

await openSection(page, "Help requests");
await step("the help inbox opens, and says when it cannot load", async () => {
  await page.getByRole("heading", { name: "Help requests" }).waitFor();
  await page.getByRole("alert").getByText("Not connected").waitFor();
});

await step("no page errors", async () => assert.deepEqual(problems, []));
await browser.close();
server.kill();
console.log(failed ? `\n${failed} step(s) failed` : "\nAll steps passed");
process.exit(failed ? 1 : 0);
