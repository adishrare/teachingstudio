/** Real-browser test: question paper format, scope, a paper built by hand, the framework rules and the Word export. */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import JSZip from "jszip";
import { chromium } from "playwright-core";
import { openSection } from "./sidebar.mjs";

const PORT = 4208;
const BASE = `http://localhost:${PORT}`;
const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1366, height: 1600 } });
const page = await ctx.newPage();
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));
let failed = 0;
async function step(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); }
  catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message.split("\n").slice(0, 6).join("\n    ")}`); }
}
console.log("Question paper");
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
  s.courseOutcomes = s.courseOutcomes.map((c) => (c.courseId === id ? { ...c, bloomLevel: 5 } : c));
  s.topics = s.topics.filter((t) => t.courseId !== id).concat([
    { id: "tp1", courseId: id, moduleName: "Module 1", title: "Sampling", lectureHours: 2, sortOrder: 1, coIds: [] },
    { id: "tp2", courseId: id, moduleName: "Module 2", title: "Z transform", lectureHours: 2, sortOrder: 2, coIds: [] },
  ]);
  localStorage.setItem("ts_workspace_state_v1", JSON.stringify(s));
  return id;
});
await page.goto(`${BASE}/course/?id=${courseId}`);
const st = () => page.evaluate(() => JSON.parse(localStorage.getItem("ts_workspace_state_v1")));

await openSection(page, "Question paper");
await step("a sample paper that cannot be read here says so, and nothing is made up", async () => {
  await page.getByLabel(/Upload a sample question paper/).setInputFiles({ name: "old.txt", mimeType: "text/plain", buffer: Buffer.from("Institute of Technology. End semester examination. Time 3 hours. Full marks 60. Group A answer all. ".repeat(3)) });
  await page.getByText(/AI needs the online system/).waitFor();
  assert.equal((await st()).qpTemplates.length, 0);
});
await step("a standard format opens for checking, and is saved", async () => {
  await page.getByRole("button", { name: "Start from a standard format" }).click();
  await page.getByTestId("qp-format-editor").waitFor();
  assert.equal(await page.getByLabel("Group B divided by").inputValue(), "type");
  await page.getByLabel("Time allowed").fill("2 hours");
  await page.getByRole("button", { name: "Save this format" }).click();
  await page.getByText('Format "Standard three-group format" saved.').waitFor();
  const s = await st();
  assert.equal(s.qpTemplates.length, 1);
  assert.equal(s.qpTemplates[0].durationText, "2 hours");
});
await step("a group can be divided by syllabus module", async () => {
  await page.getByRole("button", { name: "Edit" }).first().click();
  await page.getByLabel("Group A divided by").selectOption("module");
  await page.getByLabel("Group A module").waitFor();
  await page.getByRole("button", { name: "Save this format" }).click();
  assert.equal((await st()).qpTemplates[0].groups[0].basis, "module");
});
await step("partial syllabus lists the modules and topics to choose from", async () => {
  await page.getByLabel("Partial syllabus").check();
  const box = page.getByTestId("qp-topics");
  await box.getByLabel("Module 1", { exact: true }).waitFor();
  await box.getByLabel("Module 1", { exact: true }).check();
  assert.equal(await box.getByLabel("Sampling").isChecked(), true);
  assert.equal(await box.getByLabel("Z transform").isChecked(), false);
});
await step("an empty paper takes the modules in order and records the scope", async () => {
  await page.getByLabel("Name of the paper").fill("Mid sem");
  await page.getByRole("button", { name: "Start an empty paper" }).click();
  await page.getByTestId("qp-editor").waitFor();
  const p = (await st()).questionPapers[0];
  assert.equal(p.name, "Mid sem");
  assert.equal(p.scope, "partial");
  assert.deepEqual(p.topicIds, ["tp1"]);
  assert.equal(p.template.groups[0].moduleName, "Module 1");
});
await step("a lower-order paper is blocked from export (AF-4)", async () => {
  await page.getByRole("button", { name: "Add a question to Group A" }).click();
  await page.getByRole("button", { name: "Edit" }).first().click();
  await page.getByLabel("Question", { exact: true }).fill("(A) Define the Nyquist rate. (A) one (B) two");
  await page.getByText(/This paper cannot be exported yet/).waitFor();
  await page.getByText(/Lower-order questions carry 100%/).waitFor();
  assert.equal(await page.getByRole("button", { name: "Word file" }).isDisabled(), true);
});
await step("raising the level, within the CO's, clears the block, and the blueprint follows", async () => {
  await page.getByTestId("qp-question").getByLabel("Bloom's level").selectOption("3");
  await page.getByTestId("qp-question").getByLabel("Verb").selectOption("calculate");
  await page.getByText(/Ready to export/).waitFor();
  const row = page.getByTestId("qp-blueprint").locator("tbody tr").first();
  assert.match(await row.innerText(), /1\s+1\s+0\s+0|0\s+1\s+0\s+1/);
  assert.equal(await page.getByRole("button", { name: "Word file" }).isDisabled(), false);
});
await step("a question above its CO's level is flagged (AF-3)", async () => {
  await page.getByTestId("qp-question").getByLabel("Bloom's level").selectOption("6");
  await page.getByText(/AF-3/).first().waitFor();
  await page.getByTestId("qp-question").getByLabel("Bloom's level").selectOption("3");
});
await step("the Word file downloads with the header, the time, the question and its tags", async () => {
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Word file" }).click()]);
  assert.match(dl.suggestedFilename(), /\.docx$/);
  const path = await dl.path();
  const xml = await (await JSZip.loadAsync(fs.readFileSync(path))).file("word/document.xml").async("string");
  assert.match(xml, /Time: 2 hours/);
  assert.match(xml, /Define the Nyquist rate/);
  assert.match(xml, /\(CO\d, BL3\)/);
});
await step("the answer key downloads with the blueprint", async () => {
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Answer key and blueprint/ }).click()]);
  const xml = await (await JSZip.loadAsync(fs.readFileSync(await dl.path()))).file("word/document.xml").async("string");
  assert.match(xml, /Answer key and marking scheme/);
  assert.match(xml, /Blueprint/);
});
await step("tags can be left off the paper", async () => {
  await page.getByLabel(/Print CO and Bloom/).uncheck();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Word file" }).click()]);
  const xml = await (await JSZip.loadAsync(fs.readFileSync(await dl.path()))).file("word/document.xml").async("string");
  assert.doesNotMatch(xml, /\(CO\d, BL3\)/);
});
await step("the paper becomes a tagged test once, and the test is in Tests (QP-6)", async () => {
  await page.getByRole("button", { name: "Use as a tagged test" }).click();
  await page.getByText(/This paper is a tagged test under/).waitFor();
  const t = await st();
  const made = t.tests.filter((x) => x.id === t.questionPapers[0].testId);
  assert.equal(made.length, 1);
  assert.equal(made[0].tagged, true);
  assert.equal(made[0].items.length, 1);
  assert.equal(await page.getByRole("button", { name: "Use as a tagged test" }).count(), 0);
});
await step("without a connection AI replacement says so", async () => {
  await page.getByRole("button", { name: "Replace with AI" }).click();
  await page.getByText(/AI needs the online system/).waitFor();
});
await step("the paper is listed and can be deleted", async () => {
  await page.getByRole("button", { name: "Back to papers" }).click();
  await page.getByText("Mid sem", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Delete" }).last().click();
  assert.equal((await st()).questionPapers.length, 0);
});

await step("no page errors", async () => assert.deepEqual(problems, []));
await browser.close();
server.kill();
console.log(failed ? `\n${failed} step(s) failed` : "\nAll steps passed");
process.exit(failed ? 1 : 0);
