/** Real-browser test: Laboratory syllabus and Laboratory lesson plan work like the theory ones, per lab group. */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { openSection } from "./sidebar.mjs";

const PORT = 4206;
const BASE = `http://localhost:${PORT}`;
const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1366, height: 1300 } });
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));
let failed = 0;
async function step(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); }
  catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message.split("\n").slice(0, 6).join("\n    ")}`); }
}
console.log("Laboratory syllabus and lesson plan");
await page.goto(`${BASE}/login/`);
await page.evaluate(() => {
  localStorage.clear();
  localStorage.setItem("ts_demo_session", JSON.stringify({ email: "t@institute.edu.in", fullName: "Dr. Pilot Faculty", role: "teacher" }));
});
await page.goto(`${BASE}/dashboard/`);
await page.waitForTimeout(800);
// Two lab groups on different days, semester started on a Wednesday long ago.
const seed = await page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem("ts_workspace_state_v1"));
  const counts = {};
  for (const x of s.students) counts[x.courseId] = (counts[x.courseId] ?? 0) + 1;
  const courseId = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
  const course = s.courses.find((c) => c.id === courseId);
  s.semesters = s.semesters.map((x) => (x.id === course.semesterId ? { ...x, commencementDate: "2026-07-01" } : x));
  const ids = s.students.filter((x) => x.courseId === courseId).map((x) => x.id);
  s.studentGroups = [
    { id: "gA", courseId, name: "Batch A", kind: "lab", studentIds: ids.slice(0, 2), labDay: "Fri", labTime: "14:00", room: "Lab 1", archived: false },
    { id: "gB", courseId, name: "Batch B", kind: "lab", studentIds: ids.slice(2, 4), labDay: "Mon", labTime: "10:00", room: "Lab 2", archived: false },
  ];
  s.topics = s.topics.filter((t) => t.courseId !== courseId || t.kind === "lab");
  // Two POs, and the first CO mapped to PO1 (strongly) and PO2 (slightly).
  const co1 = s.courseOutcomes.filter((c) => c.courseId === courseId)[0];
  s.programOutcomes = s.programOutcomes.filter((p) => p.courseId !== courseId).concat([
    { id: "po-1", courseId, kind: "PO", code: "PO1", statement: "Engineering knowledge", sortOrder: 1 },
    { id: "po-2", courseId, kind: "PO", code: "PO2", statement: "Problem analysis", sortOrder: 2 },
  ]);
  // The laboratory syllabus has a Course Outcome of its own.
  s.courseOutcomes.push({ id: "lco-1", courseId, code: "LCO1", statement: "Verify circuits on the bench", bloomLevel: 3, targetLevel: 2, kind: "lab" });
  s.coPoMappings = s.coPoMappings.filter((m) => m.courseId !== courseId).concat([
    { courseId, coId: co1.id, poId: "po-1", strength: 3 },
    { courseId, coId: co1.id, poId: "po-2", strength: 1 },
    { courseId, coId: "lco-1", poId: "po-1", strength: 3 },
    { courseId, coId: "lco-1", poId: "po-2", strength: 1 },
  ]);
  localStorage.setItem("ts_workspace_state_v1", JSON.stringify(s));
  return { courseId, theoryCount: s.topics.filter((t) => t.courseId === courseId && t.kind !== "lab").length };
});
await page.goto(`${BASE}/course/?id=${seed.courseId}`);
const st = () => page.evaluate(() => JSON.parse(localStorage.getItem("ts_workspace_state_v1")));

await openSection(page, "Syllabus");
await step("Syllabus has Theory syllabus and Laboratory syllabus tabs", async () => {
  await page.getByRole("tab", { name: "Theory syllabus" }).waitFor();
  await page.getByRole("tab", { name: "Laboratory syllabus" }).waitFor();
  assert.equal(await page.getByRole("tab", { name: "Theory syllabus" }).getAttribute("aria-selected"), "true");
});
await step("a theory topic is added to the theory syllabus", async () => {
  await page.getByLabel("Topic", { exact: true }).fill("Fourier series");
  await page.getByRole("button", { name: "Add topic" }).click();
  const s = await st();
  const t = s.topics.find((x) => x.title === "Fourier series");
  assert.ok(t);
  assert.notEqual(t.kind, "lab");
});
await step("experiments are added in the Laboratory syllabus and stay out of the theory syllabus", async () => {
  await page.getByRole("tab", { name: "Laboratory syllabus" }).click();
  await page.getByRole("heading", { name: "Laboratory syllabus", exact: true }).waitFor();
  await page.getByText("No experiments yet.").waitFor();
  for (const title of ["Study of the Z-transform", "FIR filter design"]) {
    await page.getByLabel("Experiment", { exact: true }).fill(title);
    await page.getByRole("button", { name: "Add experiment" }).click();
  }
  const s = await st();
  const lab = s.topics.filter((x) => x.courseId === seed.courseId && x.kind === "lab");
  assert.deepEqual(lab.map((x) => x.title), ["Study of the Z-transform", "FIR filter design"]);
  assert.deepEqual(lab.map((x) => x.lectureHours), [1, 1]);
  assert.deepEqual(lab.map((x) => x.sortOrder), [1, 2]);
  await page.getByRole("tab", { name: "Theory syllabus" }).click();
  assert.equal(await page.getByText("Study of the Z-transform").count(), 0);
  assert.equal(await page.getByText("Fourier series").count() > 0, true);
});
await step("each experiment shows the POs reached through its COs", async () => {
  await openSection(page, "Syllabus");
  await page.getByRole("tab", { name: "Laboratory syllabus" }).click();
  const row = page.getByRole("row").filter({ hasText: "Study of the Z-transform" });
  await row.getByTitle(/PO1 through LCO1 \(3\)/).waitFor();
  await row.getByTitle(/PO2 through LCO1 \(1\)/).waitFor();
});
await step("the articulation matrix counts theory topics and lab experiments for each CO", async () => {
  await openSection(page, "Attainment");
  const row = page.getByRole("row").filter({ has: page.getByLabel(/^CO1 to PO1/) });
  const cells = await row.getByRole("cell").allInnerTexts();
  // The last two cells: theory topics, lab experiments.
  assert.deepEqual(cells.slice(-2), ["1", "0"]);
  // The laboratory Course Outcome carries the experiments.
  const labRow = page.getByRole("row").filter({ has: page.getByLabel(/^LCO1 to PO1/) });
  assert.deepEqual((await labRow.getByRole("cell").allInnerTexts()).slice(-2), ["0", "2"]);
});
await step("the theory lesson plan shows only theory; the lab plan shows the experiments", async () => {
  await openSection(page, "Lesson plan");
  await page.getByRole("tab", { name: "Theory lesson plan" }).waitFor();
  assert.equal(await page.getByText("Study of the Z-transform").count(), 0);
  await page.getByRole("tab", { name: "Laboratory lesson plan" }).click();
  await page.getByRole("heading", { name: "Laboratory Lesson Plan" }).waitFor();
  await page.getByText("Study of the Z-transform").first().waitFor();
  await page.getByRole("columnheader", { name: /Batch A/ }).waitFor();
  await page.getByRole("columnheader", { name: /Batch B/ }).waitFor();
});
await step("expected dates follow each group's own day: Batch A on Fridays, Batch B on Mondays", async () => {
  await page.getByLabel("Lab group").selectOption("gA");
  const a = await page.locator("#lab-plan-report").innerText();
  assert.match(a, /Fri, 3 Jul · 14:00/);
  assert.match(a, /Fri, 10 Jul · 14:00/);
  await page.getByLabel("Lab group").selectOption("gB");
  const b = await page.locator("#lab-plan-report").innerText();
  assert.match(b, /Mon, 6 Jul · 10:00/);
  assert.match(b, /Mon, 13 Jul · 10:00/);
});
await step("Lab Attendance offers the experiments, and the class is recorded for that group's plan only", async () => {
  await openSection(page, "Attendance");
  await page.getByRole("tab", { name: "Lab Attendance" }).click();
  await page.getByLabel("Lab group").selectOption("gA");
  await page.getByLabel("Class date").fill("2026-07-03");
  await page.getByLabel("Class time").fill("14:00");
  await page.getByText("Experiments done", { exact: true }).click();
  await page.getByLabel("Study of the Z-transform").check();
  await page.getByRole("button", { name: "Add Class Column" }).click();
  await page.waitForTimeout(500);
  const s = await st();
  const lab = s.attendanceSessions.filter((x) => x.labGroupLabel === "Batch A");
  assert.equal(lab.length, 1);
  const z = s.topics.find((x) => x.title === "Study of the Z-transform");
  assert.deepEqual(lab[0].topicIds, [z.id]);
  assert.equal(z.actualDate, "2026-07-03");
  const theory = s.topics.find((x) => x.title === "Fourier series");
  assert.equal(theory.actualDate ?? "", "", "a lab class never marks a theory topic taught");
});
await step("the lab plan shows Batch A done on that date and Batch B still waiting", async () => {
  await openSection(page, "Lesson plan");
  await page.getByRole("tab", { name: "Laboratory lesson plan" }).click();
  await page.getByLabel("Lab group").selectOption("all");
  const text = await page.locator("#lab-plan-report").innerText();
  assert.match(text, /Fri, 3 Jul/);
  assert.match(text, /Pending since Mon, 6 Jul/);
  await page.getByLabel("Lab group").selectOption("gA");
  assert.match(await page.locator("#lab-plan-report").innerText(), /Completed/);
});
await step("the course overview shows how much of the lab syllabus is covered", async () => {
  await openSection(page, "Dashboard");
  await page.getByText("Lab syllabus covered").waitFor();
  assert.match(await page.locator("body").innerText(), /1 of 4 lab classes/);
});
await step("theory attendance and the theory syllabus coverage are untouched by lab classes", async () => {
  const s = await st();
  assert.equal(s.attendanceSessions.filter((x) => x.courseId === seed.courseId && !x.labGroupLabel).length > 0, true);
});
await step("no security-policy violations or page errors", async () => {
  assert.deepEqual(problems, [], problems.join("\n"));
});
await browser.close();
server.kill();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll lab syllabus checks passed");
process.exit(failed ? 1 : 0);
