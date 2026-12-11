/**
 * Real-browser test of Evaluation Rubrics (3.17) and Attainment (3.18) on the production build:
 * add direct, linked and external rubrics; enter and upload marks; refuse an over-allotment;
 * load NBA POs, map COs, and read the CO and PO attainment.
 * Requires: npm run build. SHOTS=dir saves screenshots.
 */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { openSection } from "./sidebar.mjs";

const PORT = 4183;
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.SHOTS;

const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1366, height: 1000 } });
const problems = [];
page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("response", (r) => r.status() >= 400 && problems.push(`${r.status()} ${new URL(r.url()).pathname}`));
page.on("dialog", (d) => d.accept());

let failed = 0;
async function step(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${name}\n    ${e.message.split("\n").slice(0, 6).join("\n    ")}`);
  }
}
const shot = async (name, full = true) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full });

console.log("Rubrics and attainment in Chrome");
await page.goto(`${BASE}/login/`);
await page.evaluate(() => {
  localStorage.clear();
  localStorage.setItem("ts_demo_session", JSON.stringify({ email: "t@institute.edu.in", fullName: "Dr. Pilot Faculty", role: "teacher" }));
  if (location.search.includes("dark")) localStorage.setItem("ts_theme", "dark");
});
await page.goto(`${BASE}/course/?id=course-ece-501`);
await openSection(page, "Evaluation rubrics");
await page.getByRole("heading", { name: "Evaluation rubrics" }).waitFor();

const internal = page.locator('section[aria-labelledby="rb-theory-internal"]');
const external = page.locator('section[aria-labelledby="rb-theory-external"]');

await step("theory course shows only the Theory tab; full marks come from the course (30 + 70)", async () => {
  assert.equal(await page.getByRole("tab").count(), 0);
  await internal.getByText("Set the full marks").or(internal.getByText(/30 marks remaining|0 of 30/)).first().waitFor();
});

await step("direct rubric: add Viva (10 marks) tagged CO1, enter marks", async () => {
  await internal.getByRole("button", { name: /Add internal rubric/ }).click();
  await internal.getByLabel("Name").fill("Viva");
  await internal.getByLabel("Full marks").last().fill("10");
  await internal.getByRole("button", { name: "Add rubric" }).click();
  await internal.getByText("Marks entered for 0 of 2 students").waitFor();
  await page.getByLabel("Viva marks for Aarav Sen").fill("8");
  await page.getByLabel("Viva marks for Priya Chatterjee").fill("4.5");
  await page.getByLabel("Viva marks for Priya Chatterjee").blur();
  await internal.getByText("Marks entered for 2 of 2 students").waitFor();
});

await step("a mark above full marks is refused in the cell", async () => {
  const cell = page.getByLabel("Viva marks for Aarav Sen");
  await cell.fill("12");
  await cell.blur();
  assert.equal(await cell.getAttribute("aria-invalid"), "true");
  await cell.fill("8");
  await cell.blur();
});

await step("linked rubric: Class work (15) linked to Class Test 1; tags and scaled marks appear", async () => {
  await internal.getByRole("button", { name: /Add internal rubric/ }).click();
  await internal.getByLabel("Name").last().fill("Class work");
  await internal.getByLabel("Full marks").last().fill("15");
  await internal.getByText("Link to assessments").click();
  await internal.getByRole("button", { name: "Add rubric" }).click();
  await internal.getByLabel(/Class Test 1/).check();
  await internal.getByText(/Tags from linked items: CO1, CO2; BL3, BL5/).waitFor();
  await internal.getByText("Rubric marks = (marks on linked items ÷ 15) × 15, rounded to 0.5.", { exact: false }).waitFor();
  // Aarav 13/15 → 13; Priya 11.5/15 → 11.5
  const row = internal.locator("tr", { hasText: "Aarav Sen" }).last();
  assert.match(await row.innerText(), /13\s*13$/);
});

await step("RB-4: a rubric bigger than the remaining 5 marks is refused", async () => {
  await internal.getByRole("button", { name: /Add internal rubric/ }).click();
  await internal.getByLabel("Name").last().fill("Seminar");
  await internal.getByLabel("Full marks").last().fill("10");
  await internal.getByRole("button", { name: "Add rubric" }).click();
  await internal.getByRole("alert").getByText("Only 5 marks remaining in internal rubrics.").waitFor();
  await internal.getByRole("button", { name: "Cancel" }).last().click();
});

await step("external rubric: tagged paper, template and upload with rejected rows listed", async () => {
  await external.getByRole("button", { name: /Add external rubric/ }).click();
  await external.getByLabel("Full marks").last().fill("70");
  await external.getByRole("button", { name: "Add rubric" }).click();
  await external.getByRole("button", { name: "Add question" }).click();
  await external.getByRole("button", { name: "Add question" }).click();
  const marks = external.getByLabel("Marks", { exact: true });
  await marks.nth(0).fill("35");
  await marks.nth(0).blur();
  await marks.nth(1).fill("35");
  await marks.nth(1).blur();
  await external.getByLabel("CO").nth(1).selectOption({ label: "CO2" });
  await external.getByText("Questions total 70 of 70").waitFor();
  const dl = page.waitForEvent("download");
  await external.getByRole("button", { name: "Download template" }).click();
  const file = await (await dl).path();
  assert.ok(file);
  const csv =
    "Institute roll no,University roll no,Name,Q1,Q2\n" +
    "ECE/24/001,12600324001,Aarav Sen,30,24\n" +
    "ECE/24/002,12600324002,Priya Chatterjee,22,12.5\n" +
    "ECE/24/099,,Nobody,10,10\n";
  await external.locator('input[type="file"]').setInputFiles({ name: "marks.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await external.getByText("Marks accepted for 2 students. 1 row was not accepted:").waitFor();
  await external.getByText(/Row 4 \(ECE\/24\/099\): Roll number is not in this course/).waitFor();
});

await step("RB-18: summary totals internal and external", async () => {
  const row = page.locator('section[aria-labelledby="rb-summary"] tr', { hasText: "Aarav Sen" });
  assert.match(await row.innerText(), /8\s+13\s+54\s+21\s+54\s+75$/); // Viva, Class work, End-sem, internal, external, total
});
await step("a rubric linked to attendance gives each student their attendance % of its full marks", async () => {
  await internal.getByRole("button", { name: /Add internal rubric/ }).click();
  await internal.getByLabel("Name").last().fill("Attendance");
  await internal.getByLabel("Full marks").last().fill("5");
  await internal.getByText("Link to assessments").last().click();
  await internal.getByRole("button", { name: "Add rubric" }).click();
  await internal.getByLabel(/Attendance \(% of classes\)/).last().check();
  await internal.getByText("Rubric marks = (attendance % ÷ 100) × 5, to one decimal.", { exact: false }).waitFor();
  // Other items cannot be added to an attendance rubric.
  const boxes = internal.locator("fieldset").last().locator('input[type="checkbox"]');
  assert.ok((await boxes.count()) > 1);
  for (let i = 1; i < (await boxes.count()); i++) assert.ok(await boxes.nth(i).isDisabled());
  const pct = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("ts_workspace_state_v1"));
    const aarav = s.students.find((x) => x.courseId === "course-ece-501" && x.name === "Aarav Sen");
    const ids = new Set(s.attendanceSessions.filter((x) => x.courseId === "course-ece-501").map((x) => x.id));
    const es = s.attendanceEntries.filter((e) => ids.has(e.sessionId) && e.studentId === aarav.id);
    return Math.round((es.filter((e) => e.present).length / es.length) * 10000) / 100;
  });
  const marks = Math.round((pct / 100) * 5 * 10) / 10;
  const row = internal.locator("tr", { hasText: "Aarav Sen" }).last();
  const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ""));
  assert.match(await row.innerText(), new RegExp(`${fmt(pct).replace(".", "\\.")}%\\s+${fmt(marks).replace(".", "\\.")}$`));
});
await page.mouse.move(0, 0);
await shot("rubrics");

await step("attainment: load NBA's 11 POs, map COs, read CO and PO levels", async () => {
  await openSection(page, "Attainment");
  await page.getByRole("heading", { name: "Attainment", exact: true }).waitFor();
  await page.getByRole("button", { name: /NBA's 11 POs/ }).click();
  await page.getByLabel("PO11 statement").waitFor();
  await page.getByLabel("CO1 to PO1", { exact: true }).selectOption("3");
  await page.getByLabel("CO2 to PO1", { exact: true }).selectOption("2");
  await page.getByLabel("CO2 to PO3", { exact: true }).selectOption("3");
  await page.getByText("Below the 3 it is mapped at").waitFor();
  const co1 = page.locator('section[aria-labelledby="at-co"] tr', { has: page.getByText("CO1", { exact: true }) });
  const text = await co1.innerText();
  // Tests: both students ≥60% on CO1 → 3; Viva (rubrics): 8/10 and 4.5/10 → 50% → 0;
  // internal = (40×3 + 10×0) ÷ 50 = 2.4; end-sem CO1: 30/35 and 22/35 → both ≥60% → 3;
  // direct = (2.4×30 + 3×70) ÷ 100 = 2.82; no survey → final 2.82.
  assert.match(text, /CO1\s+–\s+3\s+–\s+0\s+2\.40\s+3\s+2\.82\s+–\s+2\.82\s+2\s+Below the 3 it is mapped at/);
  // The outcome is mapped at strength 3 but reaches 2.82: it is red and the remedy panel names it.
  await page.getByRole("heading", { name: "Lagging outcomes and what to do" }).waitFor();
  await page.getByLabel("CO1 is lagging").waitFor();
  await page.getByText("Course exit survey ratings are missing").waitFor();
  const po1 = page.locator('section[aria-labelledby="at-po"] dl > div').first();
  assert.match(await po1.innerText(), /PO1\s+\d\.\d\d/);
});

await step("Suggest with AI is offered on the articulation matrix and explains itself when the AI is not connected", async () => {
  await page.getByRole("button", { name: "Suggest with AI" }).click();
  await page.getByRole("alert").getByText(/needs the online system/).waitFor();
  // The hand-made mapping is untouched.
  assert.equal(await page.getByLabel("CO1 to PO1", { exact: true }).inputValue(), "3");
});

await step("action register offers entries only for COs below target", async () => {
  const co2 = page.locator('section[aria-labelledby="at-co"] tr', { has: page.getByText("CO2", { exact: true }) });
  const below = /Below target/.test(await co2.innerText());
  assert.equal(await page.getByRole("button", { name: /Add for .*CO2/ }).isVisible(), below);
});
await page.mouse.move(0, 0);
await shot("attainment");

await step("data survives a reload", async () => {
  await page.reload();
  await openSection(page, "Evaluation rubrics");
  await page.getByText("Viva").first().waitFor();
  await openSection(page, "Attainment");
  await page.getByLabel("PO11 statement").waitFor();
});

if (SHOTS) {
  const fs = await import("node:fs");
  fs.writeFileSync(`${SHOTS}/state.json`, await page.evaluate(() => localStorage.getItem("ts_workspace_state_v1")));
}

await step("no security-policy violations or page errors", async () => {
  assert.deepEqual(problems, [], problems.join("\n"));
});

await browser.close();
server.kill();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll rubric and attainment checks passed");
process.exit(failed ? 1 : 0);
