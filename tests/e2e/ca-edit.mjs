/**
 * Real-browser test (demo mode, production build and headers):
 * - Continuous Assessment: edit an assessment's settings; edit, add and delete questions (an approved set
 *   goes back to Draft); delete an assessment only after "OK, Continue" and the typed code;
 *   a held assessment allows only title and date.
 * - Study Materials: several links and notes under one topic with "Add and add another".
 * Requires: npm run build. SHOTS=dir saves screenshots.
 */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { openSection } from "./sidebar.mjs";

const PORT = 4194;
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.SHOTS;

const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1366, height: 1000 } });
const problems = [];
page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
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
const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem("ts_workspace_state_v1") ?? "{}"));

console.log("Continuous assessment edit/delete and Study Materials add-another, in Chrome");
await page.goto(`${BASE}/login/`);
await page.evaluate(() => {
  localStorage.clear();
  localStorage.setItem("ts_demo_session", JSON.stringify({ email: "t@institute.edu.in", fullName: "Dr. Pilot Faculty", role: "teacher" }));
});
await page.goto(`${BASE}/course/?id=course-ece-501`);
await page.waitForFunction(() => !!localStorage.getItem("ts_workspace_state_v1"), null, { timeout: 15000 });
// Make CO1 a BL2 outcome, so a BL4 question on it breaks AF-3.
await page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem("ts_workspace_state_v1"));
  s.courseOutcomes.find((c) => c.code === "CO1").bloomLevel = 2;
  localStorage.setItem("ts_workspace_state_v1", JSON.stringify(s));
});
await page.reload();

await step("Study Materials: one topic takes several links and notes in a row", async () => {
  await openSection(page, "Study materials");
  const topic = "Sampling theorem, aliasing, and LTI system properties";
  await page.getByRole("button", { name: `Add a link to ${topic}` }).click();
  await page.getByLabel("Web address").fill("https://nptel.ac.in/courses/117102060");
  await page.getByLabel("Title").fill("NPTEL DSP");
  await page.getByRole("button", { name: "Add and add another" }).click();
  await page.getByText("1 added. Add the next one.").waitFor();
  assert.equal(await page.getByLabel("Web address").inputValue(), "");
  await page.getByLabel("Web address").fill("https://en.wikipedia.org/wiki/Aliasing");
  await page.getByLabel("Title").fill("Aliasing (Wikipedia)");
  await page.getByRole("button", { name: "Add and add another" }).click();
  await page.getByText("2 added. Add the next one.").waitFor();
  await page.getByLabel("Web address").fill("https://en.wikipedia.org/wiki/Nyquist_rate");
  await page.getByLabel("Title").fill("Nyquist rate");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByText("3 items", { exact: true }).waitFor();
  await page.getByRole("button", { name: `Write a note for ${topic}` }).click();
  await page.getByLabel("Title").fill("Note 1");
  await page.getByRole("textbox", { name: "Note" }).fill("fs > 2 fm");
  await page.getByRole("button", { name: "Add and add another" }).click();
  await page.getByLabel("Title").fill("Note 2");
  await page.getByRole("textbox", { name: "Note" }).fill("Anti-aliasing filter before the sampler");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByText("5 items", { exact: true }).waitFor();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/materials-many.png` });
  const s = await stored();
  const t = s.topics.find((x) => x.title === topic);
  assert.equal(s.materials.filter((m) => m.topicIds.includes(t.id)).length, 5);
});

await openSection(page, "Continuous assessment");

await step("an assessment can be edited: title, date, time per question, topics", async () => {
  await page.getByRole("button", { name: "Edit Lecture 1 Quick Check — Sampling & Z-Transform" }).click();
  const form = page.getByRole("form", { name: "Edit assessment" });
  await form.getByLabel("Title").fill("Lecture 1 check");
  await form.getByLabel("Date").fill("2026-12-10");
  await form.getByLabel("Seconds per question").fill("45");
  await form.getByRole("button", { name: "Save changes" }).click();
  await page.getByText('Saved "Lecture 1 check".').waitFor();
  const s = await stored();
  const sess = s.caSessions.find((x) => x.id === "ca-sess-demo");
  assert.equal(sess.title, "Lecture 1 check");
  assert.equal(sess.date, "2026-12-10");
  assert.equal(sess.defaultTimeSec, 45);
});

await step("bad values are refused with a message", async () => {
  await page.getByRole("button", { name: "Edit Lecture 1 check" }).click();
  const form = page.getByRole("form", { name: "Edit assessment" });
  await form.getByLabel("Seconds per question").fill("500");
  await form.getByRole("button", { name: "Save changes" }).click();
  await form.getByRole("alert").getByText("Time per question must be 15 to 120 seconds.").waitFor();
  await form.getByRole("button", { name: "Cancel" }).click();
});

await step("questions can be edited; an approved set goes back to Draft", async () => {
  await page.getByRole("button", { name: "Review questions" }).first().click();
  await page.getByRole("button", { name: "Edit question 1" }).click();
  await page.getByLabel("Question", { exact: true }).fill("To avoid aliasing, the sampling rate fs must be:");
  await page.getByLabel("Option A", { exact: true }).fill("fs > 2 fm");
  await page.getByLabel("Option B is correct").check();
  await page.getByRole("button", { name: "Save question" }).click();
  await page.getByText("Question saved. The set is back in Draft: approve it again before starting.").waitFor();
  const s = await stored();
  const q = s.questions.find((x) => x.id === "q-ca-1");
  assert.equal(q.text, "To avoid aliasing, the sampling rate fs must be:");
  assert.equal(q.correctIndex, 1);
  assert.equal(s.caSessions.find((x) => x.id === "ca-sess-demo").state, "draft");
});

await step("a question above its CO's level is refused (AF-3)", async () => {
  await page.getByRole("button", { name: "Write a question" }).click();
  await page.getByLabel("Question", { exact: true }).last().fill("Compare the ROC of causal and anti-causal sequences.");
  for (const [i, t] of ["Outside / inside", "Inside / outside", "Both outside", "Both inside"].entries())
    await page.getByLabel(`Option ${"ABCD"[i]}`, { exact: true }).last().fill(t);
  await page.getByLabel("CO", { exact: true }).last().selectOption({ index: 0 });
  await page.getByLabel("Bloom's level").last().selectOption("4");
  await page.getByRole("button", { name: "Add question" }).click();
  await page.getByRole("alert").getByText(/AF-3/).waitFor();
});

await step("a question is added by hand and another deleted", async () => {
  await page.getByLabel("Bloom's level").last().selectOption("1");
  await page.getByRole("button", { name: "Add question" }).click();
  await page.getByText("Question added.").waitFor();
  await page.getByRole("listitem", { name: "Question 3" }).waitFor();
  await page.getByRole("button", { name: "Delete question 2" }).click();
  await page.getByText("Question 2 deleted.").waitFor();
  const s = await stored();
  const sess = s.caSessions.find((x) => x.id === "ca-sess-demo");
  assert.equal(sess.questionIds.length, 2);
  assert.equal(s.questions.some((x) => x.id === "q-ca-2"), false);
  await page.getByText(/Bloom’s mix: BL1 1/).waitFor();
});

await step("approve again; the projector can start", async () => {
  await page.getByRole("button", { name: "Approve" }).click();
  await page.getByRole("button", { name: "Start / Projector" }).waitFor();
  await page.getByRole("button", { name: "Back to Sessions" }).click();
});

await step("deleting needs OK, Continue and then the typed code; Cancel keeps it", async () => {
  await page.getByRole("button", { name: "Delete Lecture 1 check" }).click();
  const dlg = page.getByRole("dialog", { name: "Delete Lecture 1 check?" });
  await dlg.getByText(/permanently delete/).waitFor();
  await dlg.getByRole("button", { name: "Cancel" }).click();
  assert.equal((await stored()).caSessions.length, 1);

  await page.getByRole("button", { name: "Delete Lecture 1 check" }).click();
  await dlg.getByRole("button", { name: "OK, Continue" }).click();
  const confirm = dlg.getByRole("button", { name: "OK, Delete Assessment" });
  assert.equal(await confirm.isDisabled(), true);
  await dlg.getByLabel("Confirmation code").fill("DEL-WRONG");
  assert.equal(await confirm.isDisabled(), true);
  const code = (await dlg.locator(".select-all").innerText()).trim();
  assert.match(code, /^DEL-LECTURE1CH-[A-Z0-9]{4}$/);
  await dlg.getByLabel("Confirmation code").fill(code);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ca-delete.png` });
  await confirm.click();
  await page.getByText("Deleted “Lecture 1 check”.").waitFor();
  const s = await stored();
  assert.equal(s.caSessions.length, 0);
  assert.equal(s.questions.length, 0);
});

await step("a held assessment: only title and date can change", async () => {
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("ts_workspace_state_v1"));
    s.caSessions.push({
      id: "held", courseId: "course-ece-501", title: "Held check", date: "2026-11-01", mode: "theory", topicIds: [], questionIds: [],
      state: "completed", defaultTimeSec: 30, qrRotationSec: 10, negativeMarking: false, autoAttendance: true, currentQuestionIndex: 0,
    });
    localStorage.setItem("ts_workspace_state_v1", JSON.stringify(s));
  });
  await page.reload();
  await openSection(page, "Continuous assessment");
  await page.getByRole("button", { name: "Edit Held check" }).click();
  const form = page.getByRole("form", { name: "Edit assessment" });
  await form.getByText("only its title and date can change").waitFor();
  assert.equal(await form.getByLabel("Seconds per question").isDisabled(), true);
  await form.getByLabel("Title").fill("Held check (week 10)");
  await form.getByRole("button", { name: "Save changes" }).click();
  await page.getByRole("button", { name: "View questions", exact: true }).waitFor();
  await page.getByRole("button", { name: "Delete Held check (week 10)" }).click();
  await page.getByRole("dialog").getByText(/every student’s answers and score will be removed/).waitFor();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
});

await step("without the online system, AI generation explains itself instead of failing", async () => {
  await page.getByRole("button", { name: "Add Assessment" }).click();
  await page.getByRole("button", { name: /New assessment/ }).click();
  await page.getByRole("button", { name: "Generate questions with AI" }).click();
  await page.getByRole("alert").getByText("Choose at least one topic that has material.").waitFor();
  await page.getByRole("checkbox", { name: "Sampling theorem, aliasing, and LTI system properties" }).check({ force: true });
  await page.getByRole("button", { name: "Generate questions with AI" }).click();
  await page.getByRole("alert").getByText(/needs the online system/).waitFor();
  // A topic without material cannot be chosen (CA-2)
  assert.equal(await page.getByRole("checkbox", { name: "FIR filter design using windowing methods" }).isDisabled(), true);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ca-new.png`, fullPage: true });
});

await step("no security-policy violations or page errors", async () => {
  assert.deepEqual(problems, [], problems.join("\n"));
});

await browser.close();
server.kill();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll continuous assessment edit checks passed");
process.exit(failed ? 1 : 0);
