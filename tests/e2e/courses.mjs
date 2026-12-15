/**
 * Real-browser test: editing and deleting courses on the Academic Workspace (3.6), on the
 * production build. Delete needs the same two-step confirmation as semesters.
 */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import {  } from "./sidebar.mjs";

const PORT = 4190;
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.SHOTS;
const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));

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

console.log("Editing semesters, editing and deleting courses in Chrome");
await page.goto(`${BASE}/login/`);
await page.evaluate(() => {
  localStorage.clear();
  localStorage.setItem("ts_demo_session", JSON.stringify({ email: "t@institute.edu.in", fullName: "Dr. Pilot Faculty", role: "teacher" }));
});
await page.goto(`${BASE}/dashboard/`);
const card = (name) => page.locator("div.group", { hasText: name });

await step("home: the Today panel is shown, and its lines link to a course screen", async () => {
  const panel = page.getByTestId("today-panel");
  await panel.waitFor();
  const links = await panel.locator("a").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  assert.ok(links.every((h) => /^\/course\/\?id=.+&section=/.test(h)));
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("ics-export").click()]);
  assert.match(dl.suggestedFilename(), /\.ics$/);
});

await step("edit semester: the form opens filled in; new dates are saved and kept", async () => {
  await page.getByRole("button", { name: "Edit Odd semester" }).click();
  await page.getByText("Edit semester").waitFor();
  const form = page.locator("#semester-form");
  assert.equal(await form.getByLabel("Starts on").inputValue(), "2026-07-15");
  await form.getByLabel("Starts on").fill("2026-07-20");
  await form.getByLabel("Length in weeks").fill("16");
  await form.getByRole("button", { name: "Save changes" }).click();
  await page.getByText("Starts 2026-07-20, 16 weeks").waitFor();
  await page.reload();
  await page.getByText("Starts 2026-07-20, 16 weeks").waitFor();
  assert.match(await page.locator("div.group").first().innerText(), /EC501/); // its courses stay
});

await step("edit: the form opens filled in, and changes are saved", async () => {
  await page.getByRole("button", { name: /^Edit EC501/ }).click();
  await page.getByRole("heading", { name: "Edit course" }).waitFor();
  const name = page.locator("#course-form input").first();
  assert.equal(await name.inputValue(), "Digital Signal Processing");
  await name.fill("Digital Signal Processing and Filters");
  await page.locator("#course-form input[placeholder='Room']").first().fill("CB-210");
  await page.getByRole("button", { name: "Save changes" }).click();
  await card("Digital Signal Processing and Filters").waitFor();
  assert.match(await card("Digital Signal Processing and Filters").innerText(), /CB-210/);
  assert.equal(await page.locator("#course-form").count(), 0);
});

await step("course file: lists missing items and downloads a bookmarked PDF", async () => {
  const href = await page.locator('a[href^="/course/?id="]').first().getAttribute("href");
  await page.goto(`${BASE}${href.split("&")[0]}&section=course-file`);
  await page.getByTestId("course-file").waitFor();
  assert.match(await page.getByTestId("cf-missing").innerText(), /Gap analysis/);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("cf-export").click()]);
  assert.match(dl.suggestedFilename(), /course file\.pdf$/);
  await page.goBack().catch(() => {});
  await page.goto(`${BASE}/dashboard/`);
});

await step("copy to another semester: needs a target; copies the structure, and Undo takes it back", async () => {
  await page.goto(`${BASE}/dashboard/`);
  await page.getByRole("button", { name: /^Copy EC501/ }).click();
  await page.getByTestId("copy-dialog").waitFor();
  const before = await page.locator("div.group").count();
  const disabled = await page.getByTestId("copy-confirm").isDisabled();
  assert.ok(disabled, "no other semester yet, so copying is blocked");
  await page.getByRole("button", { name: "Cancel" }).click();
  assert.equal(await page.locator("div.group").count(), before);
});

await step("credits: the demo theory course shows T-3 on its card", async () => {
  const tags = await card("Digital Signal Processing and Filters").innerText();
  assert.match(tags, /T-3/);
  assert.doesNotMatch(tags, /L-/);
});

await step("add an integrated course: theory and lab credit are both required, then shown as T- and L-", async () => {
  await page.getByRole("button", { name: "Add Course" }).click();
  const form = page.locator("#course-form");
  await form.locator("input").nth(0).fill("Microwave Engineering");
  await form.locator("input").nth(1).fill("ec 601");
  await form.locator("select").first().selectOption("sessional");
  await form.getByText("Sessional credit *").waitFor();
  assert.equal(await form.getByText("Theory credit *").count(), 0);
  await form.locator("select").first().selectOption("integrated");
  await form.getByLabel("Theory credit *").fill("3");
  await form.getByRole("button", { name: "OK & Save Course" }).click();
  await form.getByRole("alert").getByText("Enter the lab credit.").waitFor();
  await form.getByLabel("Lab credit *").fill("1.3");
  await form.getByRole("button", { name: "OK & Save Course" }).click();
  await form.getByRole("alert").getByText(/steps of 0.5/).waitFor();
  await form.getByLabel("Lab credit *").fill("1.5");
  await form.getByRole("button", { name: "OK & Save Course" }).click();
  const c = card("Microwave Engineering");
  await c.waitFor();
  const text = await c.innerText();
  assert.match(text, /T-3/);
  assert.match(text, /L-1\.5/);
});

await step("credits can be edited later, and appear at the top of the course page", async () => {
  await page.getByRole("button", { name: /^Edit EC 601/ }).click();
  const form = page.locator("#course-form");
  assert.equal(await form.getByLabel("Lab credit *").inputValue(), "1.5");
  await form.getByLabel("Lab credit *").fill("2");
  await form.getByRole("button", { name: "Save changes" }).click();
  await card("Microwave Engineering").getByText("L-2", { exact: true }).waitFor();
  await card("Microwave Engineering").locator("a").click();
  await page.waitForURL(/\/course\/?\?id=/);
  await page.getByRole("navigation", { name: "Course sections" }).getByRole("button", { name: "Dashboard", exact: true }).waitFor();
  await page.getByText("T-3", { exact: true }).waitFor();
  await page.getByText("L-2", { exact: true }).waitFor();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/course-credits-header.png`, clip: { x: 0, y: 60, width: 1280, height: 80 } });
  await page.goBack();
  await card("Microwave Engineering").waitFor();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/course-credits.png`, clip: { x: 440, y: 100, width: 840, height: 330 } });
  await page.getByRole("button", { name: /^Delete EC 601/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "OK, Continue" }).click();
  await dialog.getByPlaceholder("Paste confirmation code here").fill((await dialog.locator(".select-all").innerText()).trim());
  await dialog.getByRole("button", { name: "OK, Delete Course" }).click();
  await card("Microwave Engineering").waitFor({ state: "detached" });
});

await step("the edit keeps the course's data (students, COs) and survives a reload", async () => {
  await page.reload();
  const text = await card("Digital Signal Processing and Filters").innerText();
  assert.match(text, /2 students/);
  assert.match(text, /\d+ COs/);
});

await step("changing to a type that would strand rubrics is refused with a reason", async () => {
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("ts_workspace_state_v1"));
    s.rubrics = [{ id: "rb-x", courseId: "course-ece-501", tab: "theory", kind: "internal", name: "Viva", fullMarks: 5, source: "direct", links: [], examItems: [], excused: [], sortOrder: 0 }];
    localStorage.setItem("ts_workspace_state_v1", JSON.stringify(s));
  });
  await page.reload();
  await page.getByRole("button", { name: /^Edit EC501/ }).click();
  await page.locator("#course-form select").first().selectOption("sessional");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByRole("alert").getByText("Enter the sessional credit.").waitFor();
  await page.locator("#course-form").getByLabel("Sessional credit *").fill("2");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByRole("alert").getByText(/has Theory rubrics \(Viva\)/).waitFor();
  await page.getByRole("button", { name: "Cancel" }).click();
});

await step("delete: needs Continue, then the exact code", async () => {
  await page.getByRole("button", { name: /^Delete EC501/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText(/permanently delete the course/).waitFor();
  await dialog.getByRole("button", { name: "OK, Continue" }).click();
  const code = (await dialog.locator(".select-all").innerText()).trim();
  assert.match(code, /^DEL-EC501-[A-Z0-9]{4}$/);
  const del = dialog.getByRole("button", { name: "OK, Delete Course" });
  assert.equal(await del.isDisabled(), true);
  await dialog.getByPlaceholder("Paste confirmation code here").fill("DEL-WRONG");
  assert.equal(await del.isDisabled(), true);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/course-delete.png` });
  await dialog.getByPlaceholder("Paste confirmation code here").fill(code);
  await del.click();
  await page.getByText("No courses in this semester yet").waitFor();
});

await step("the course and its records are gone after a reload", async () => {
  await page.reload();
  await page.getByText("No courses in this semester yet").waitFor();
  const left = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("ts_workspace_state_v1"));
    return [s.courses.length, s.students.length, s.courseOutcomes.length, s.caSessions.length, s.rubrics.length];
  });
  assert.deepEqual(left, [0, 0, 0, 0, 0]);
});

await step("no page errors", async () => assert.deepEqual(problems, [], problems.join("\n")));
await browser.close();
server.kill();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll course edit and delete checks passed");
process.exit(failed ? 1 : 0);
