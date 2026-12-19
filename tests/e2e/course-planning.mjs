/**
 * Real-browser test of course planning (3.6, 3.11, 3.12, 3.3.2) on the production build:
 * the Overview timetable; editing and removing a student; "All present" above each class; choosing
 * the topics taught (only topics with study material) and the lesson plan filling in — one row per
 * lecture hour, actual dates from Attendance, extra hours as "Extended / remedial"; printed reports
 * carry the bird watermark, the CV does not.
 */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { openSection, sectionButton } from "./sidebar.mjs";

const PORT = 4197;
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.SHOTS;
const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1366, height: 1000 } });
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
const state = () => page.evaluate(() => JSON.parse(localStorage.getItem("ts_workspace_state_v1")));

console.log("Course planning: overview, students, attendance topics, lesson plan, reports");
await page.goto(`${BASE}/login/`);
await page.evaluate(() => {
  localStorage.clear();
  localStorage.setItem("ts_demo_session", JSON.stringify({ email: "t@institute.edu.in", fullName: "Dr. Pilot Faculty", role: "teacher" }));
});
await page.goto(`${BASE}/dashboard/`);
await page.waitForTimeout(800);
// The timetable of the course in question: a 2-hour slot on Tuesday and Friday; material on two topics only.
await page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem("ts_workspace_state_v1"));
  const c = s.courses[0];
  c.weeklySchedule = [
    { day: "Mon", startTime: "11:00", endTime: "12:00", room: "ICT 506" },
    { day: "Tue", startTime: "13:00", endTime: "15:00", room: "ICT 401" },
    { day: "Fri", startTime: "09:00", endTime: "11:00", room: "ICT 401" },
  ];
  s.semesters[0].commencementDate = "2026-07-20";
  s.attendanceSessions = [];
  s.attendanceEntries = [];
  s.topics = s.topics.map((t) => ({ ...t, actualDate: undefined }));
  s.materials = ["top-1", "top-2"].map((id, i) => ({ id: `m${i}`, courseId: c.id, kind: "note", title: `Notes ${i}`, topicIds: [id], noteText: "x", versions: [], currentVersion: 0, visibility: "visible", allowDownload: true, sortOrder: i, createdAt: "2026-07-01" }));
  localStorage.setItem("ts_workspace_state_v1", JSON.stringify(s));
});
const COURSE = (await state()).courses[0].id;

await step("the dashboard course card is laid out: type, year, credits and one row per class", async () => {
  await page.goto(`${BASE}/dashboard/`);
  const card = page.getByRole("list", { name: "Weekly schedule" });
  await card.waitFor();
  assert.equal(await card.locator("li").count(), 3);
  const first = await card.locator("li").first().innerText();
  assert.match(first, /Mon/);
  assert.match(first, /11:00–12:00/);
  assert.match(first, /ICT 506/);
  const text = await page.locator("body").innerText();
  assert.doesNotMatch(text, /INTEGRATED · YR/i);
  assert.match(text, /Year \d/);
  assert.match(text, /Laboratory integrated|Theory|Laboratory/);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/dashboard-card.png` });
});

await step("the Overview shows the course, key figures and a timetable grid with rooms", async () => {
  await page.goto(`${BASE}/course/?id=${COURSE}`);
  await page.getByRole("heading", { level: 1, name: "Digital Signal Processing" }).waitFor();
  await page.getByText("Students enrolled").waitFor();
  await page.getByText("Syllabus covered").waitFor();
  const grid = page.getByRole("table", { name: "Weekly timetable" });
  await grid.getByLabel(/^Tuesday 13:00 to 15:00, room ICT 401/).waitFor();
  await grid.getByLabel(/^Friday 09:00 to 11:00, room ICT 401/).waitFor();
  await page.getByText("3 classes · 5 contact hours a week").waitFor();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/course-overview.png`, fullPage: true });
});

await step("a student is edited and another removed (two-step confirmation)", async () => {
  await openSection(page, "Students");
  await page.getByRole("button", { name: "Edit Aarav Sen" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Aarav Kumar Sen");
  await page.getByRole("button", { name: "Save Aarav Sen" }).click();
  await page.getByText("Aarav Kumar Sen's details saved.").waitFor();
  await page.getByRole("button", { name: "Edit Aarav Kumar Sen" }).click();
  await page.getByLabel("Institute roll").fill("ECE/24/002");
  await page.getByRole("button", { name: "Save Aarav Kumar Sen" }).click();
  await page.getByText("Priya Chatterjee already has this institute roll number.").waitFor();
  await page.getByRole("button", { name: "Cancel editing" }).click();
  // Add a third student, then remove them
  await page.getByPlaceholder("Student Name *").fill("Rohan Das");
  await page.getByPlaceholder("Institute Roll *").fill("ECE/24/003");
  await page.getByPlaceholder("University Roll *").fill("12600324003");
  await page.getByPlaceholder("Institute email *").fill("rohan.das@institute.edu.in");
  await page.locator("form button[type=submit]").first().click();
  await page.getByRole("button", { name: "Delete Rohan Das" }).click();
  await page.getByRole("button", { name: "OK, Continue" }).click();
  const code = (await page.getByRole("dialog").innerText()).match(/DEL-[A-Z0-9]+-[A-Z0-9]{4}/)[0];
  await page.getByRole("dialog").getByRole("textbox").fill(code);
  await page.getByRole("button", { name: "Remove student" }).click();
  await page.getByText("Rohan Das removed from this course.").waitFor();
  const s = await state();
  assert.deepEqual(s.students.filter((x) => x.courseId === COURSE).map((x) => x.name), ["Aarav Kumar Sen", "Priya Chatterjee"]);
});

await step("attendance: any lesson-plan topic can be chosen and shows whether study material is available; 'All present' sits above each class", async () => {
  await openSection(page, "Attendance");
  const add = async (date, topics) => {
    await page.getByLabel("Class date").fill(date);
    await page.locator("summary", { hasText: "Topics taught" }).click();
    for (const t of topics) await page.getByRole("checkbox", { name: new RegExp(t) }).first().check();
    await page.locator("summary", { hasText: "Topics taught" }).click();
    await page.getByRole("button", { name: "Add Class Column" }).click();
  };
  await page.locator("summary", { hasText: "Topics taught" }).click();
  const fir = page.getByRole("checkbox", { name: /FIR filter design/ });
  assert.equal(await fir.count(), 1, "a topic without material is offered too");
  assert.ok(await page.getByText("Study material not available").first().isVisible(), "and says the material is not available");
  assert.ok(await page.getByText("Study material available").first().isVisible(), "a topic with material says it is available");
  await page.locator("summary", { hasText: "Topics taught" }).click();
  await add("2026-07-20", ["Sampling theorem"]); // Mon 11:00, 1 h
  await add("2026-07-21", ["Sampling theorem"]); // Tue 13:00, 2 h → 3 of 3 done
  await add("2026-07-24", ["Sampling theorem"]); // Fri 09:00, 2 h → 2 extra hours
  const s = await state();
  const sess = s.attendanceSessions.filter((x) => x.courseId === COURSE).sort((a, b) => a.sessionDate.localeCompare(b.sessionDate));
  assert.deepEqual(sess.map((x) => [x.sessionDate, x.sessionTime, x.topicIds]), [
    ["2026-07-20", "11:00", ["top-1"]],
    ["2026-07-21", "13:00", ["top-1"]],
    ["2026-07-24", "09:00", ["top-1"]],
  ]);
  assert.equal(s.topics.find((t) => t.id === "top-1").actualDate, "2026-07-24");
  const toggle = page.getByRole("switch", { name: "All present on 2026-07-21 at 13:00" });
  await toggle.check({ force: true });
  const s2 = await state();
  const id = sess[1].id;
  assert.ok(s2.attendanceEntries.filter((e) => e.sessionId === id).every((e) => e.present));
  // The topics of a class can be changed afterwards
  await page.getByRole("button", { name: "Topics taught on 2026-07-24 at 09:00" }).click();
  await page.getByRole("columnheader").getByRole("checkbox", { name: /Z-transform/ }).check();
  const s3 = await state();
  assert.deepEqual(s3.attendanceSessions.find((x) => x.sessionDate === "2026-07-24").topicIds, ["top-1", "top-2"]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/attendance-topics.png` });
});

await step("the lesson plan has one row per lecture hour, actual dates from Attendance and extended rows", async () => {
  await openSection(page, "Lesson plan");
  const sampling = page.getByRole("rowgroup", { name: /Sampling theorem/ });
  assert.equal(await sampling.getByRole("row").count(), 3 + 1, "3 planned hours + 1 extended (Fri class shared with Z-transform)");
  await sampling.getByText("Extended / remedial 1").waitFor();
  await sampling.getByText("Mon, 20 Jul · 11:00").last().waitFor();
  const z = page.getByRole("rowgroup", { name: /Z-transform/ });
  assert.equal(await z.getByRole("row").count(), 4);
  await z.getByText("In progress · 1 h taught").waitFor();
  const fir = page.getByRole("rowgroup", { name: /FIR filter/ });
  assert.equal(await fir.getByRole("row").count(), 4);
  await page.getByText("Topics completed").locator("..").getByText("1 of 3").waitFor();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/lesson-plan.png`, fullPage: true });
});

await step("a class day goes to the Trash (no code), comes back with Undo or from the Trash page", async () => {
  await openSection(page, "Attendance");
  await page.getByLabel("Class date").fill("2026-07-27");
  await page.locator("summary", { hasText: "Topics taught" }).click();
  await page.getByRole("checkbox", { name: /Sampling theorem/ }).first().check();
  await page.locator("summary", { hasText: "Topics taught" }).click();
  await page.getByRole("button", { name: "Add Class Column" }).click();
  let s = await state();
  const extra = s.attendanceSessions.find((x) => x.sessionDate === "2026-07-27");
  const entries = s.attendanceEntries.filter((e) => e.sessionId === extra.id).length;
  assert.ok(entries > 0);
  assert.equal(s.topics.find((t) => t.id === "top-1").actualDate, "2026-07-27");
  const bin = () => page.getByRole("button", { name: /^Delete class on 2026-07-27 at / });

  // 1. Delete: no dialog, straight to the Trash; Undo brings it back
  await bin().click();
  assert.equal(await page.getByRole("dialog").count(), 0);
  const toast = page.getByRole("status").filter({ hasText: "moved to the Trash" });
  await toast.waitFor();
  s = await state();
  assert.equal(s.attendanceSessions.some((x) => x.id === extra.id), false);
  assert.equal(s.trash.length, 1);
  assert.equal(s.trash[0].kind, "attendance_day");
  assert.equal(s.topics.find((t) => t.id === "top-1").actualDate, "2026-07-24");
  await toast.getByRole("button", { name: "Undo" }).click();
  await bin().waitFor();
  s = await state();
  assert.equal(s.trash.length, 0);
  assert.equal(s.attendanceEntries.filter((e) => e.sessionId === extra.id).length, entries);
  assert.equal(s.topics.find((t) => t.id === "top-1").actualDate, "2026-07-27");

  // 2. Delete again and restore it from the Trash page
  await bin().click();
  await page.getByRole("status").filter({ hasText: "moved to the Trash" }).getByRole("link", { name: "Open Trash" }).click();
  await page.waitForURL(/\/trash\/?$/);
  const list = page.getByRole("list", { name: "Deleted items" });
  await list.getByText(/^Class on .* at /).waitFor();
  await list.getByText("7 days left").waitFor();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/trash.png` });
  await list.getByRole("button", { name: /^Restore Class on / }).click();
  await page.getByText(/is back\.$/).waitFor();
  await page.getByText("The Trash is empty").waitFor();
  // Back returns to the course the Trash was opened from
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.waitForURL(new RegExp(`/course/?\\?id=${COURSE}`));
  await (await sectionButton(page, "Attendance")).waitFor();
  s = await state();
  assert.equal(s.attendanceEntries.filter((e) => e.sessionId === extra.id).length, entries);

  // 3. Delete again and remove it for good
  await page.goto(`${BASE}/course/?id=${COURSE}`);
  await openSection(page, "Attendance");
  await bin().click();
  await page.goto(`${BASE}/trash/`);
  await page.getByRole("button", { name: /^Delete Class on .* for good$/ }).click();
  await page.getByRole("button", { name: "Confirm delete for good" }).click();
  await page.getByText("The Trash is empty").waitFor();
  s = await state();
  assert.equal(s.trash.length, 0);
  assert.equal(s.attendanceSessions.filter((x) => x.courseId === COURSE).length, 3);
  assert.equal(s.attendanceEntries.filter((e) => e.sessionId === extra.id).length, 0);

  await page.goto(`${BASE}/course/?id=${COURSE}`);
  await openSection(page, "Lesson plan");
});

await step("tests: one tab per test; questions offer only the levels their CO allows; edit; delete to the Trash with Undo", async () => {
  await openSection(page, "Tests");
  const tabs = page.getByRole("tablist", { name: "Tests" });
  await tabs.getByRole("tab", { name: "Class Test 1" }).waitFor();
  assert.equal(await tabs.getByRole("tab", { name: "Class Test 1" }).getAttribute("aria-selected"), "true");

  // New test: CO1 is at BL4, so its questions offer BL1–BL4 only; CO2 (BL6) offers BL1–BL5 in a test.
  await page.getByRole("button", { name: "Add test" }).click();
  const form = page.getByRole("form", { name: "New test" });
  assert.equal(await form.getByLabel("Test name").inputValue(), "Class Test 2");
  await form.getByLabel("CO tested").selectOption({ label: "CO1 (the CO is at BL4)" });
  const levels = async () => (await form.getByLabel("This question's level").locator("option").allTextContents()).map((t) => t.slice(0, 3));
  assert.deepEqual(await levels(), ["BL1", "BL2", "BL3", "BL4"]);
  await form.getByLabel("CO tested").selectOption({ label: "CO2 (the CO is at BL6)" });
  assert.deepEqual(await levels(), ["BL1", "BL2", "BL3", "BL4", "BL5"]);
  await form.getByLabel("This question's level").selectOption({ index: 2 }); // BL3
  await form.getByLabel("Marks").fill("6");
  await form.getByRole("button", { name: "Add question" }).click();
  await form.getByLabel("This question's level").selectOption({ index: 3 }); // BL4
  await form.getByLabel("Marks").fill("4");
  await form.getByRole("button", { name: "Add question" }).click();
  await form.getByRole("button", { name: "Save test" }).click();
  await tabs.getByRole("tab", { name: "Class Test 2" }).waitFor();
  assert.equal(await tabs.getByRole("tab", { name: "Class Test 2" }).getAttribute("aria-selected"), "true");
  const panel = page.getByRole("tabpanel", { name: "Class Test 2" });
  await panel.getByText("Class Test 2 (10 marks)").waitFor();
  // Only the selected test's sheet is on the page
  assert.equal(await page.getByRole("tabpanel").count(), 1);
  let s = await state();
  const ct2 = s.tests.find((t) => t.name === "Class Test 2");
  const firstStudent = s.students.find((x) => x.courseId === COURSE);
  await panel.getByLabel(`${firstStudent.name}, Q2`).fill("3");
  await panel.getByLabel(`${firstStudent.name}, Q1`).fill("5");

  // Switching tabs shows the other test
  await tabs.getByRole("tab", { name: "Class Test 1" }).click();
  await page.getByRole("tabpanel", { name: "Class Test 1" }).waitFor();

  // Edit: rename and remove Q2; its marks go, Q1's stay
  await tabs.getByRole("tab", { name: "Class Test 2" }).click();
  await page.getByRole("button", { name: "Edit test" }).click();
  const edit = page.getByRole("form", { name: "Edit test" });
  await edit.getByLabel("Test name").fill("Mid-term test");
  await edit.getByRole("button", { name: "Remove Q2" }).click();
  await edit.getByRole("button", { name: "Save changes" }).click();
  await tabs.getByRole("tab", { name: "Mid-term test" }).waitFor();
  s = await state();
  const mid = s.tests.find((t) => t.id === ct2.id);
  assert.equal(mid.name, "Mid-term test");
  assert.equal(mid.fullMarks, 6);
  assert.deepEqual(s.testMarks.filter((m) => m.testId === ct2.id).map((m) => [m.itemId === mid.items[0].id, m.marksObtained]), [[true, 5]]);

  // Delete: straight to the Trash, no code; Undo brings it back with its marks
  await page.getByRole("button", { name: "Delete Mid-term test" }).click();
  assert.equal(await page.getByRole("dialog").count(), 0);
  const toast = page.getByRole("status").filter({ hasText: "moved to the Trash" });
  await toast.waitFor();
  s = await state();
  assert.equal(s.tests.some((t) => t.id === ct2.id), false);
  assert.equal(s.trash[0].kind, "test");
  assert.equal(await tabs.getByRole("tab", { name: "Mid-term test" }).count(), 0);
  await toast.getByRole("button", { name: "Undo" }).click();
  await tabs.getByRole("tab", { name: "Mid-term test" }).waitFor();
  s = await state();
  assert.equal(s.testMarks.filter((m) => m.testId === ct2.id).length, 1);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/tests-tabs.png` });
  await openSection(page, "Lesson plan");
});

await step("printed reports carry the bird watermark and the Wingfold Edu header", async () => {
  await page.evaluate(() => (window.print = () => (window.__printed = (window.__printed ?? 0) + 1)));
  await page.getByRole("button", { name: "Print / PDF" }).click();
  await page.waitForFunction(() => window.__printed === 1);
  const r = await page.evaluate(() => ({
    watermark: document.querySelector("#print-root .print-watermark")?.getAttribute("src"),
    title: document.querySelector("#print-root .print-title")?.textContent,
    by: document.querySelector("#print-root .print-by")?.textContent,
    rows: document.querySelectorAll("#print-root tbody tr").length,
    printing: document.body.classList.contains("printing-report"),
  }));
  assert.equal(r.watermark, "/brand/eduloom-bird.webp");
  assert.match(r.title, /^Lesson plan · EC501/);
  assert.match(r.by ?? "", /^Prepared by Dr\. Pilot Faculty/);
  if (SHOTS) {
    await page.emulateMedia({ media: "print" });
    await page.screenshot({ path: `${SHOTS}/lesson-plan-print.png`, clip: { x: 0, y: 0, width: page.viewportSize().width, height: 200 } });
    await page.emulateMedia({ media: "screen" });
  }
  assert.ok(r.rows >= 11);
  assert.ok(r.printing);
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  assert.equal(await page.locator("#print-root").count(), 0);
  assert.equal(await page.getByRole("note").filter({ hasText: "Your name is not on your Profile" }).count(), 0);
});

await step("with no name on the Profile, the lesson plan says so beside Print", async () => {
  const url = page.url();
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("ts_workspace_state_v1"));
    window.__savedName = s.profile.fullName;
    s.profile.fullName = "";
    localStorage.setItem("ts_workspace_state_v1", JSON.stringify(s));
  });
  await page.reload();
  await openSection(page, "Lesson plan");
  await page.getByRole("note").getByRole("link", { name: "Add your name on the Profile page" }).waitFor();
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("ts_workspace_state_v1"));
    s.profile.fullName = "Dr. Pilot Faculty";
    localStorage.setItem("ts_workspace_state_v1", JSON.stringify(s));
  });
  await page.goto(url);
});

await step("the CV previews in an academic layout and prints without watermark or app header", async () => {
  await page.goto(`${BASE}/profile/`);
  await page.evaluate(() => (window.print = () => (window.__printed = 1)));
  await page.getByRole("button", { name: "Preview CV" }).click();
  const dlg = page.getByRole("dialog", { name: "CV preview" });
  await dlg.getByRole("article").waitFor();
  await dlg.getByRole("radio", { name: /Espresso/ }).click();
  assert.equal(await dlg.locator("article.cvt-espresso").count(), 1);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("ts_workspace_state_v1") || "{}").profile?.cvTheme);
  assert.equal(saved, "espresso");
  await page.getByRole("button", { name: "Print / Save PDF", exact: true }).click();
  await page.waitForFunction(() => window.__printed === 1);
  const r = await page.evaluate(() => ({
    watermark: document.querySelectorAll("#print-root .print-watermark").length,
    header: document.querySelectorAll("#print-root .print-head").length,
    cv: document.querySelectorAll("#print-root .cvt.cvt-espresso").length,
  }));
  assert.deepEqual(r, { watermark: 0, header: 0, cv: 1 });
});

await step("no security-policy violations or page errors", async () => {
  assert.deepEqual(problems, [], problems.join("\n"));
});

await browser.close();
server.kill();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll course planning checks passed");
process.exit(failed ? 1 : 0);
