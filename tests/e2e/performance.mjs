/**
 * Real-browser test of Performance Tracking (3.20) on the production build, with a deterministic
 * synthetic class (30 students, 6 live CA sessions, 2 tests, 2 published assignments, attendance).
 * Requires: npm run build. SHOTS=dir saves screenshots.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { openSection } from "./sidebar.mjs";

const PORT = 4187;
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.SHOTS;

// ---- deterministic synthetic class ----------------------------------------------------------
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const N = 30;
const students = Array.from({ length: N }, (_, i) => ({
  id: `st-${i + 1}`,
  courseId: "course-ece-501",
  name: ["Aarav Sen", "Priya Chatterjee", "Rohan Das", "Ishita Roy", "Kabir Ghosh", "Ananya Bose", "Arjun Paul", "Meera Saha", "Vivaan Dutta", "Riya Mondal"][i % 10] + (i >= 10 ? ` ${Math.floor(i / 10) + 1}` : ""),
  instituteRollNo: `ECE/24/${String(i + 1).padStart(3, "0")}`,
  universityRollNo: `12600324${String(i + 1).padStart(3, "0")}`,
  email: `s${i + 1}@institute.edu.in`,
}));
// ability 0.2–0.95 and speed factor; a few archetypes
const ability = students.map((_, i) => (i === 3 ? 0.15 : i === 0 ? 0.95 : 0.35 + rnd() * 0.55));
const speedF = students.map((_, i) => (i === 1 ? 0.4 : i === 2 ? 1.8 : 0.7 + rnd() * 0.8));
const questions = [];
const caSessions = [];
const caParticipants = [];
const caResponses = [];
for (let k = 0; k < 6; k++) {
  const ids = [];
  for (let j = 0; j < 5; j++) {
    const id = `q-${k}-${j}`;
    ids.push(id);
    const bloom = [2, 3, 3, 4, 5][j];
    questions.push({
      id, courseId: "course-ece-501", coId: j < 3 ? "co-1" : "co-2", text: `Question ${k}.${j}`, options: ["a", "b", "c", "d"], correctIndex: 0,
      explanation: "", bloomLevel: bloom, verb: "apply", marks: 1, timeSec: 45, status: "approved", createdBy: "teacher",
    });
  }
  const id = `ca-${k}`;
  caSessions.push({
    id, courseId: "course-ece-501", title: `Quiz ${k + 1}`, date: `2026-08-${String(3 + k * 4).padStart(2, "0")}`, mode: "theory", topicIds: [],
    questionIds: ids, state: "completed", defaultTimeSec: 45, qrRotationSec: 10, negativeMarking: false, autoAttendance: true, currentQuestionIndex: 0,
  });
  students.forEach((st, i) => {
    if (i === 3 && k % 2 === 1) return; // absent
    caParticipants.push({ sessionId: id, studentId: st.id, deviceId: `d${i}`, joinedAt: "2026-08-01T10:00:00Z" });
    ids.forEach((qid, j) => {
      const learning = j < 3 ? k * 0.05 : 0; // CO1 improves over the semester
      const ok = rnd() < Math.min(0.98, ability[i] + learning - (j === 4 ? 0.15 : 0));
      caResponses.push({
        id: `r-${k}-${i}-${j}`, sessionId: id, questionId: qid, studentId: st.id, selectedOption: ok ? 0 : 1 + (j % 3), isCorrect: ok, marks: ok ? 1 : 0,
        noResponse: false, responseTimeMs: Math.round((6000 + rnd() * 18000) * speedF[i]), timeSource: "device", nonce: `n-${k}-${i}-${j}`,
      });
    });
  });
}
const tests = [{
  id: "test-ct1", courseId: "course-ece-501", name: "Class Test 1", date: "2026-08-10", fullMarks: 15, tagged: true,
  items: [{ id: "ti-1", label: "Q1", coId: "co-1", bloomLevel: 3, verb: "calculate", marks: 7 }, { id: "ti-2", label: "Q2", coId: "co-2", bloomLevel: 5, verb: "evaluate", marks: 8 }],
}];
const testMarks = students.flatMap((st, i) => [
  { testId: "test-ct1", studentId: st.id, itemId: "ti-1", marksObtained: Math.round(7 * Math.min(1, ability[i] + rnd() * 0.2) * 2) / 2 },
  { testId: "test-ct1", studentId: st.id, itemId: "ti-2", marksObtained: Math.round(8 * Math.min(1, ability[i] - 0.1 + rnd() * 0.2) * 2) / 2 },
]);
const assignments = [{
  id: "asg-1", courseId: "course-ece-501", title: "Assignment 1: Filter Design", mode: "written", instructions: "", releaseAt: "2026-08-01T09:00",
  dueAt: "2026-08-20T23:59", allowLate: true, latePenaltyPct: 0, deliveryType: "all", state: "results_published",
  questions: [{ id: "aq-1", prompt: "Design", coId: "co-2", bloomLevel: 6, verb: "design", marks: 10, modelAnswer: "" }],
}];
const assignmentSubmissions = [];
const assignmentEvaluations = [];
students.forEach((st, i) => {
  if (i % 9 === 8) return; // a few did not submit
  const sid = `sub-${i}`;
  assignmentSubmissions.push({ id: sid, assignmentId: "asg-1", questionId: "aq-1", studentId: st.id, answerText: "…", status: i % 7 === 0 ? "late" : "submitted", pasteAttempts: 0, savedAt: "" });
  assignmentEvaluations.push({ submissionId: sid, marks: Math.round(10 * Math.min(1, ability[i] + rnd() * 0.1)), comment: "", proposedBy: "teacher", acceptedAt: "2026-08-25T10:00:00Z" });
});
const attendanceSessions = Array.from({ length: 8 }, (_, d) => ({ id: `att-${d}`, courseId: "course-ece-501", sessionDate: `2026-08-${String(3 + d * 3).padStart(2, "0")}`, sessionTime: "10:00" }));
const attendanceEntries = attendanceSessions.flatMap((a, d) =>
  students.map((st, i) => ({ id: `ae-${d}-${i}`, sessionId: a.id, studentId: st.id, present: i === 3 ? d % 3 === 0 : rnd() > 0.08, remark: i === 3 && d === 1 ? "Absent without notice" : "", remarkVisibleToStudent: false, remarkSource: "user" })),
);
const patch = { students, questions, caSessions, caParticipants, caResponses, tests, testMarks, assignments, assignmentSubmissions, assignmentEvaluations, attendanceSessions, attendanceEntries };

// ---- browser ---------------------------------------------------------------------------------
const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1366, height: 1000 }, acceptDownloads: true });
const problems = [];
page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));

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

console.log("Performance tracking in Chrome");
await page.goto(`${BASE}/login/`);
await page.evaluate(() => {
  localStorage.clear();
  localStorage.setItem("ts_demo_session", JSON.stringify({ email: "t@institute.edu.in", fullName: "Dr. Pilot Faculty", role: "teacher" }));
});
await page.goto(`${BASE}/course/?id=course-ece-501`);
await page.getByRole("navigation", { name: "Course sections" }).getByRole("button", { name: "Dashboard", exact: true }).waitFor();
await page.evaluate((p) => {
  const s = JSON.parse(localStorage.getItem("ts_workspace_state_v1"));
  localStorage.setItem("ts_workspace_state_v1", JSON.stringify({ ...s, ...p }));
}, patch);
await page.reload();
await openSection(page, "Performance tracking");
await page.getByRole("heading", { name: "Performance tracking" }).waitFor();

await step("class view: lists, distributions, CO and Bloom bars, heat map", async () => {
  await page.getByText("30 students.").waitFor();
  const risk = page.locator("details", { hasText: "At risk" });
  assert.equal((await risk.locator("dd").innerText()).trim(), "1");
  await risk.locator("summary").click();
  await risk.getByRole("button", { name: "Ishita Roy" }).waitFor();
  await page.getByText(/Mean [\d.]+%, SD [\d.]+, variance/).first().waitFor();
  const caChart = page.getByRole("img", { name: /^Continuous assessment: marks distribution with the bell curve for mean [\d.]+% and SD [\d.]+\./ });
  assert.equal(await caChart.count(), 1);
  // Bars for the actual marks, the bell curve (dashed) and the actual shape (solid)
  assert.equal(await caChart.locator("path[stroke-dasharray]").count(), 1);
  // 30 students: the shape is judged, and the sentence says bell curve or names the shape
  await page.locator('section[aria-labelledby="pt-dist"]').getByText(/^(Close to a bell curve|Not a bell curve)/).first().waitFor();
  assert.equal(await page.locator('ul[aria-label="CO attainment"] > li').count(), 2);
  assert.equal(await page.locator('section[aria-labelledby="pt-heat"] tbody tr').count(), 30);
});

await step("heat map sorts by a CO, weakest first", async () => {
  await page.locator('section[aria-labelledby="pt-heat"]').getByRole("button", { name: "CO1" }).click();
  const first = await page.locator('section[aria-labelledby="pt-heat"] tbody tr').first().innerText();
  assert.match(first, /Ishita Roy/);
});

await step("speed and accuracy: scatter, four profile counts, trend sentences", async () => {
  await page.getByRole("img", { name: "Students by relative speed and accuracy" }).waitFor();
  const dots = await page.locator('svg[aria-label="Students by relative speed and accuracy"] circle[r="4.5"]').count();
  assert.ok(dots >= 25, `dots ${dots}`);
  const sum = await page.locator('section[aria-labelledby="pt-rt"] details summary span.font-bold').allInnerTexts();
  assert.equal(sum.length, 4);
  await page.getByText(/CO1: class accuracy (rose|fell|moved)/).waitFor();
  await page.getByText(/Skill ratings: (reliable|hidden|not shown)/).waitFor();
});
await page.mouse.move(0, 0);
if (SHOTS) await page.screenshot({ path: `${SHOTS}/perf-class.png`, fullPage: true });

await step("class marks export, with question-wise marks", async () => {
  await page.getByLabel("Question-wise marks").check();
  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Class marks for Excel" }).click();
  const file = await (await dl).path();
  const text = fs.readFileSync(file, "utf8");
  assert.match(text, /Institute roll no,University roll no,Name,Attendance %,CA: Quiz 1 %/);
  assert.match(text, /Question-wise marks/);
  assert.equal(text.split("\r\n").filter((l) => l.startsWith("ECE/24/")).length, 60);
});

await step("one student: summary tiles, labels, trend against the class, CO and Bloom bars, profile, remarks", async () => {
  await page.locator('section[aria-labelledby="pt-heat"]').getByRole("button", { name: "Ishita Roy" }).first().click();
  await page.getByRole("heading", { name: "Ishita Roy" }).waitFor();
  await page.getByText("At risk", { exact: true }).waitFor();
  await page.getByRole("img", { name: "Ishita Roy's scores against the class mean" }).waitFor();
  await page.getByText("Attendance 2026-08-06: Absent without notice").waitFor();
  assert.equal(await page.locator('ul[aria-label="Bloom\'s profile"] > li').count(), 6);
  await page.getByRole("button", { name: "Print or save as PDF" }).waitFor();
});
await page.mouse.move(0, 0);
if (SHOTS) await page.screenshot({ path: `${SHOTS}/perf-student.png`, fullPage: true });

await step("my teaching: coverage status, balance against the norm, engagement", async () => {
  await page.getByRole("tab", { name: "My teaching" }).click();
  await page.getByRole("heading", { name: "Syllabus coverage" }).waitFor();
  await page.getByText(/of 3 topics and \d+ of 11 lecture hours done/).waitFor();
  await page.getByText(/norm 25–30%/).waitFor();
  assert.equal(await page.locator('ul[aria-label="CA participation"] > li').count(), 6);
});
if (SHOTS) {
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${SHOTS}/perf-teaching.png`, fullPage: true });
  await page.evaluate(() => localStorage.setItem("ts_theme", "dark"));
  await page.reload();
  await openSection(page, "Performance tracking");
  await page.getByRole("heading", { name: "Students by CO" }).scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, -120));
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/perf-dark.png` });
}

await step("no security-policy violations or page errors", async () => {
  assert.deepEqual(problems, [], problems.join("\n"));
});

await browser.close();
server.kill();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll performance tracking checks passed");
process.exit(failed ? 1 : 0);
