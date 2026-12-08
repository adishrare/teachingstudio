/**
 * Real-browser test of the forum (3.22) on the production build, in local preview, switching
 * between a teacher, two students, a faculty member and an admin. The database rules themselves
 * are tested in tests/db/phase7.test.ts. SHOTS=dir saves screenshots.
 */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const PORT = 4188;
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.SHOTS;

const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 }, acceptDownloads: true });
const problems = [];
page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
let promptAnswer = "";
page.on("dialog", (d) => (d.type() === "prompt" ? d.accept(promptAnswer) : d.accept()));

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
const as = async (email, fullName, role) => {
  await page.evaluate(([e, n, r]) => localStorage.setItem("ts_demo_session", JSON.stringify({ email: e, fullName: n, role: r })), [email, fullName, role]);
};
const TEACHER = ["faculty.pilot@heritageit.edu.in", "Dr. Pilot Faculty", "teacher"];
const AARAV = ["aarav.sen@heritageit.edu.in", "Aarav Sen", "student"];
const PRIYA = ["priya.chatterjee@heritageit.edu.in", "Priya Chatterjee", "student"];
const studentForum = `${BASE}/student/forum/?course=course-ece-501`;

console.log("Forum in Chrome");
await page.goto(`${BASE}/login/`);
await page.evaluate(() => {
  localStorage.clear();
  indexedDB.deleteDatabase("ts_materials");
});
await as(...TEACHER);
await page.goto(`${BASE}/course/?id=course-ece-501`);
await page.getByRole("button", { name: "Overview" }).waitFor();
// a team with Aarav only
await page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem("ts_workspace_state_v1"));
  s.studentGroups = [{ id: "grp-a", courseId: "course-ece-501", name: "Team A", kind: "team", studentIds: ["stu-1"], archived: false }];
  s.rubrics = [{ id: "rb-cp", courseId: "course-ece-501", tab: "theory", kind: "internal", name: "Class participation", fullMarks: 5, source: "direct", coId: "co-1", bloomLevel: 2, links: [], examItems: [], excused: [], sortOrder: 0 }];
  localStorage.setItem("ts_workspace_state_v1", JSON.stringify(s));
});

await step("teacher posts a notice to the class", async () => {
  await page.reload();
  await page.getByRole("button", { name: "Forum discussion" }).click();
  await page.getByRole("button", { name: "New post" }).click();
  await page.getByLabel("Title").fill("Quiz on Friday");
  await page.getByLabel("Post", { exact: true }).fill("Covers Z-transform and ROC.");
  await page.getByRole("button", { name: "Post", exact: true }).click();
  await page.getByRole("heading", { name: "Quiz on Friday" }).waitFor();
});

await step("student asks the class anonymously, and the teacher privately; attaches a file", async () => {
  await as(...AARAV);
  await page.goto(studentForum);
  await page.getByText("Quiz on Friday").waitFor();
  await page.getByRole("button", { name: "New post" }).click();
  await page.getByLabel("Title").fill("Why is the ROC outside a circle?");
  await page.getByLabel("Post", { exact: true }).fill("For right-sided sequences |z| > r. Why?");
  await page.getByLabel("Hide my name from classmates").check();
  await page.getByLabel("Attach files").setInputFiles({ name: "working.txt", mimeType: "text/plain", buffer: Buffer.from("my working") });
  await page.getByRole("button", { name: "Post", exact: true }).click();
  await page.getByRole("heading", { name: "Why is the ROC outside a circle?" }).waitFor();
  await page.getByRole("button", { name: "working.txt" }).waitFor();
  await page.getByRole("button", { name: "All posts" }).click();
  await page.getByRole("button", { name: "New post" }).click();
  await page.getByLabel("Title").fill("Missed class on Monday");
  await page.getByLabel("Who can see it").selectOption("PRIVATE_TEACHER");
  await page.getByRole("button", { name: "Post", exact: true }).click();
  await page.getByRole("heading", { name: "Missed class on Monday" }).waitFor();
  await page.getByRole("button", { name: "All posts" }).click();
});

await step("a group post is visible to the group only", async () => {
  await page.getByRole("tab", { name: "Team A" }).click();
  await page.getByRole("button", { name: "New post" }).click();
  await page.getByLabel("Title").fill("Split the derivations");
  await page.getByRole("button", { name: "Post", exact: true }).click();
  await page.getByRole("button", { name: "All posts" }).click();
});

await step("classmate: sees the anonymous question without a name, not the private one or the group", async () => {
  await as(...PRIYA);
  await page.goto(studentForum);
  const row = page.getByRole("button", { name: /Why is the ROC outside a circle/ });
  await row.waitFor();
  assert.match(await row.innerText(), /Anonymous classmate/);
  assert.doesNotMatch(await row.innerText(), /Aarav/);
  assert.equal(await page.getByText("Missed class on Monday").count(), 0);
  assert.equal(await page.getByRole("tab", { name: "Team A" }).count(), 0);
  await row.click();
  await page.getByLabel("Reply", { exact: true }).fill("Because the sequence is right-sided, so the sum converges for large |z|.");
  await page.getByRole("button", { name: "Reply", exact: true }).click();
  await page.getByText("Because the sequence is right-sided").waitFor();
  await page.getByRole("button", { name: /Like/ }).first().click();
  await page.getByRole("button", { name: /Like/ }).first().click(); // FD-11: twice removes it
  promptAnswer = "Contains a spoiler";
  await page.getByRole("button", { name: "Report" }).first().click();
});

await step("teacher: sees names, marks up, accepts the answer, pins and locks; sees the report", async () => {
  await as(...TEACHER);
  await page.goto(`${BASE}/course/?id=course-ece-501`);
  await page.getByText(/3 student posts waiting for an answer/).waitFor();
  await page.getByRole("button", { name: "Forum discussion" }).click();
  await page.getByRole("button", { name: /Why is the ROC outside a circle/ }).click();
  await page.getByText(/Aarav Sen, .*Visible to: whole class\. Posted anonymously to classmates/).waitFor();
  await page.getByRole("button", { name: "Mark up +1" }).first().click();
  await page.getByRole("button", { name: "Mark up +1" }).nth(1).click();
  await page.getByRole("button", { name: "Accept as answer" }).click();
  await page.getByText("Accepted answer", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Pin" }).click();
  await page.getByRole("button", { name: "Lock" }).click();
  await page.getByText("This thread is locked; no new replies.").waitFor();
  await page.getByRole("button", { name: "All posts" }).click();
  await page.getByText("Missed class on Monday").waitFor();
  await page.getByRole("button", { name: "Reports" }).click();
  await page.getByText(/Contains a spoiler/).waitFor();
});

await step("FD-13/14: roster shows scores; a rubric is filled from them", async () => {
  await page.getByText("Badges and mark-ups").click();
  const roster = page.locator("details", { hasText: "Badges and mark-ups" });
  assert.match(await roster.innerText(), /Aarav Sen\s*1/);
  await roster.getByLabel("Rubric").selectOption("rb-cp");
  await roster.getByRole("button", { name: /Save these marks to Class participation/ }).click();
  await page.getByRole("button", { name: "Evaluation rubrics" }).click();
  await page.getByRole("button", { name: /^Class participation/ }).click();
  assert.equal(await page.getByLabel("Class participation marks for Aarav Sen").inputValue(), "5");
  assert.equal(await page.getByLabel("Class participation marks for Priya Chatterjee").inputValue(), "5");
});
if (SHOTS) {
  await page.getByRole("button", { name: "Forum discussion" }).click();
  await page.getByRole("button", { name: /Why is the ROC outside a circle/ }).click();
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${SHOTS}/forum-thread.png`, fullPage: true });
  await page.getByRole("button", { name: "All posts" }).click();
  await page.screenshot({ path: `${SHOTS}/forum-list.png`, fullPage: true });
}

await step("locked thread: the student can no longer reply", async () => {
  await as(...AARAV);
  await page.goto(studentForum);
  await page.getByRole("button", { name: /Why is the ROC outside a circle/ }).click();
  await page.getByText("This thread is locked; no new replies.").waitFor();
  assert.equal(await page.getByLabel("Reply", { exact: true }).count(), 0);
});

await step("archive downloads as a ZIP", async () => {
  await as(...TEACHER);
  await page.goto(`${BASE}/course/?id=course-ece-501`);
  await page.getByRole("button", { name: "Forum discussion" }).click();
  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Archive" }).click();
  assert.match((await dl).suggestedFilename(), /EC501-forum-archive\.zip/);
});

await step("faculty forum: a teacher's post is private to admins; the admin sees it", async () => {
  await page.goto(`${BASE}/forum/`);
  await page.getByText("Your messages here are private to the admins").waitFor();
  await page.getByRole("button", { name: "New post" }).click();
  await page.getByText("Visible to: Private to the admins").waitFor();
  await page.getByLabel("Title").fill("Projector in CB-304");
  await page.getByRole("button", { name: "Post", exact: true }).click();
  await page.getByRole("heading", { name: "Projector in CB-304" }).waitFor();
  await as("other.faculty@heritageit.edu.in", "Dr. Other", "teacher");
  await page.goto(`${BASE}/forum/`);
  await page.getByText("No posts yet").waitFor();
  await as("admin@heritageit.edu.in", "Admin", "institute_admin");
  await page.goto(`${BASE}/forum/`);
  await page.getByText("Projector in CB-304").waitFor();
});

await step("students cannot open the faculty forum", async () => {
  await as(...AARAV);
  await page.goto(`${BASE}/forum/`);
  await page.waitForURL(/\/student\/?$/);
});

await step("no security-policy violations or page errors", async () => {
  assert.deepEqual(problems, [], problems.join("\n"));
});

await browser.close();
server.kill();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll forum checks passed");
process.exit(failed ? 1 : 0);
