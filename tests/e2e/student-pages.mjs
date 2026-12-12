/**
 * Real-browser test: a signed-in student sees the course tree, the home page, and their Tests,
 * Attendance, Mastery check and Assignments pages. Uses the site copy pointed at a fake Supabase project.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const PORT = 4198;
const BASE = `http://localhost:${PORT}`;
const SB = "https://mockproj.supabase.co";
const SITE = "/tmp/ts-supabase-site";

if (process.env.REBUILD || !fs.existsSync(`${SITE}/student-signup`)) {
  fs.rmSync(SITE, { recursive: true, force: true });
  const hadOut = fs.existsSync("out");
  if (hadOut) fs.renameSync("out", "out.keep");
  const b = spawnSync("npx", ["next", "build"], {
    env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: SB, NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-test-key-for-browser-tests-only" },
    encoding: "utf8",
  });
  if (b.status !== 0) {
    console.log(b.stdout.slice(-2000), b.stderr.slice(-2000));
    if (hadOut && !fs.existsSync("out")) fs.renameSync("out.keep", "out");
    process.exit(1);
  }
  fs.renameSync("out", SITE);
  if (hadOut) fs.renameSync("out.keep", "out");
}

const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT), SITE], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");


const ID = "22222222-2222-4222-8222-222222222222";
const COURSE = "33333333-3333-4333-8333-333333333333";
const future = new Date(Date.now() + 5 * 3600 * 1000).toISOString();

async function newPage() {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const now = Math.floor(Date.now() / 1000);
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: ID, email: "riya@institute.edu.in", role: "authenticated", aud: "authenticated", exp: now + 3600, iat: now, session_id: "s" })}.sig`;
  const user = { id: ID, aud: "authenticated", role: "authenticated", email: "riya@institute.edu.in", user_metadata: {}, app_metadata: {} };
  const session = { access_token: jwt, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: "r", user };
  await ctx.addInitScript((s) => localStorage.setItem("sb-mockproj-auth-token", JSON.stringify(s)), session);
  const page = await ctx.newPage();
  await page.route(`${SB}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const send = (body, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    const p = url.pathname;
    if (p === "/auth/v1/user") return send(user);
    if (p === "/rest/v1/profiles") return send({ email: "riya@institute.edu.in", full_name: "Riya Sen", role: "student" });
    if (p === "/rest/v1/courses") return send([{ id: COURSE, name: "Analog Circuit", code: "ECE 2101", section: "B" }]);
    if (p === "/rest/v1/rpc/my_test_results")
      return send([
        { testId: "t2", name: "Class test 2", date: "2026-09-10", fullMarks: 20, obtained: 9, n: 2, mean: null, p25: null, p50: null, p75: null },
        { testId: "t1", name: "Class test 1", date: "2026-08-10", fullMarks: 20, obtained: 18, n: 3, mean: 14, p25: 12, p50: 14, p75: 16 },
      ]);
    if (p === "/rest/v1/rpc/my_attendance")
      return send([
        { sessionId: "a1", date: "2026-08-01", time: "10:00", present: true, remark: null, system: false },
        { sessionId: "a2", date: "2026-08-02", time: "10:00", present: false, remark: "Medical leave noted", system: false },
      ]);
    if (p === "/rest/v1/rpc/my_assignments") return send([{ id: "as1", courseId: COURSE, title: "Diode circuits", dueAt: future, state: "open" }]);
    if (p === "/rest/v1/rpc/my_course_progress")
      return send([{ courseId: COURSE, assignments: { total: 4, done: 2 }, mastery: { total: 1, done: 1 }, quizzes: { total: 2, done: 1 }, tests: { total: 1, done: 0 }, attendance: { total: 10, done: 9 } }]);
    if (p === "/rest/v1/students") return send([{ name: "Riya Sen", institute_roll_no: "HIT21ECE0412", university_roll_no: "211234567890" }]);
    if (p === "/rest/v1/student_profiles") return send({ phone: "+91 98765 43210", parent_email: "p@example.com" });
    if (p === "/rest/v1/rpc/ca_live_state")
      return send({ ok: true, state: globalThis.caPhase ?? "question_closed", title: "Quiz 1", questionIndex: 0, questionCount: 2, joined: true, verified: true, locked: false, answered: false, serverNow: Date.now(), endsAt: Date.now() + 30000, question: globalThis.caPhase === "question_open" ? { id: "q1", optionCount: 4, marks: 1, timeSec: 30 } : null });
    if (p === "/rest/v1/rpc/my_live_assessments") return send([{ sessionId: "ca1", courseId: COURSE, code: "ECE 2101", name: "Analog Circuit", state: "waiting_room" }]);
    if (p === "/rest/v1/rpc/mastery_course_view") return send({ sets: [{ id: "m1", title: "Diodes", topicIds: [], passPercent: 80, status: "in_progress", round: 1, total: 10, correctCount: 6 }] });
    if (p === "/rest/v1/rpc/mastery_leaderboard")
      return send({ totalSets: 1, leaderSince: null, rows: [{ rank: 1, label: "Riya 0412", points: 90, finished: 1, progress: 100, me: true, leader: true, gold: 0, diamond: 0, mastery: 0 }], myBadges: [] });
    if (p === "/rest/v1/rpc/my_ca_results")
      return send([
        {
          sessionId: "ca9", at: "2026-09-01T10:00:00Z", obtained: 2, max: 4, classMean: 2.5, classN: 5,
          questions: [
            { id: "q1", text: "What is the Nyquist rate?", options: ["fs", "2fm", "fm", "4fm"], correctIndex: 1, explanation: "Twice the highest frequency.", bloom: 1, co: "CO1", maxMarks: 2, selected: 1, correct: true, marks: 2, answered: true },
            { id: "q2", text: "Why does aliasing occur?", options: ["a", "b", "c", "d"], correctIndex: 2, explanation: "Sampling too slowly.", bloom: 2, co: "CO1", maxMarks: 2, selected: 0, correct: false, marks: 0, answered: true },
          ],
        },
      ]);
    if (p === "/rest/v1/rpc/my_assignment_results")
      return send([
        { id: "as0", title: "Sampling set", dueAt: "2026-09-02T00:00:00Z", classMean: 6.5, questions: [
          { id: "a1", prompt: "Derive the Nyquist criterion", maxMarks: 10, bloom: 3, co: "CO1", answer: "my derivation", obtained: 7, comment: "Show the spectrum." },
          { id: "a2", prompt: "Explain aliasing", maxMarks: 5, bloom: 2, co: "CO1", answer: "", obtained: null, comment: "" },
        ] },
      ]);
    if (p === "/rest/v1/rpc/my_course_materials")
      return send({
        course: { code: "ECE 2101", name: "Analog Circuit" },
        topics: [{ id: "tp1", module: "Module 1", title: "Diodes", taughtOn: null, lock: null }],
        extraTopics: [],
        items: [{ id: "mat1", kind: "file", title: "Animated slides", topicIds: ["tp1"], url: null, noteText: null, allowDownload: true, sortOrder: 0, opened: false, file: { storagePath: `${COURSE}/mat1/v1.pdf`, fileName: "slides.pdf", mimeType: "application/pdf", size: 1000 },
          },
          { id: "note1", kind: "note", title: "Class note: Long note", topicIds: ["tp1"], url: null, noteText: "<!-- eduloom:class-note -->\n# Long note\n\n" + Array.from({ length: 60 }, (_, i) => `Paragraph ${i + 1}. The diode conducts when forward biased and blocks when reverse biased, which is the idea behind rectification.`).join("\n\n"), allowDownload: false, sortOrder: 1, opened: false, file: null }],
      });
    if (p === "/rest/v1/rpc/my_material_credits") return send({ teacher: "Dr. Susovan Mandal", dates: { mat1: "2026-11-20", note1: "2026-11-21" } });
    if (p === "/rest/v1/rpc/material_open" || p === "/rest/v1/rpc/my_note_figure_sources") return send(p.endsWith("sources") ? [] : null);
    if (p.startsWith("/storage/v1/object/") && p.endsWith("/mat1/v1.pdf"))
      return route.fulfill({ status: 200, contentType: "application/pdf", headers: { "access-control-allow-origin": "*" }, body: (await import("node:fs")).readFileSync(new URL("../fixtures/animated-slides.pdf", import.meta.url)) });
    if (p === "/rest/v1/rpc/my_exit_survey")
      return send({ isOpen: true, cos: [{ id: "co-1", code: "CO1", statement: "Explain sampling" }, { id: "co-2", code: "CO2", statement: "Design a filter" }], mine: null });
    if (p === "/rest/v1/rpc/submit_exit_survey") {
      globalThis.__survey = route.request().postDataJSON();
      return send(null);
    }
    if (p === "/rest/v1/rpc/my_performance")
      return send([
        { source: "ca", title: "Continuous assessment", at: "2026-09-01T10:00:00Z", co: "CO1", bloom: 1, obtained: 2, max: 2 },
        { source: "ca", title: "Continuous assessment", at: "2026-09-01T10:00:00Z", co: "CO1", bloom: 2, obtained: 0, max: 2 },
        { source: "assignment", title: "Sampling set", at: "2026-09-02T00:00:00Z", co: "CO2", bloom: 3, obtained: 7, max: 10 },
        { source: "test", title: "Class test 1", at: "2026-08-10T00:00:00Z", co: "CO2", bloom: 3, obtained: 6, max: 10 },
      ]);
    if (p === "/rest/v1/rpc/my_notifications")
      return send({ seenAt: null, items: [{ kind: "result", courseId: COURSE, code: "ECE 2101", title: "Result published: Sampling set", at: "2026-09-02T00:00:00Z", section: "assignments" }] });
    if (p.startsWith("/rest/v1/rpc/")) return send(null);
    if (p.startsWith("/rest/v1/")) return send([]);
    return send({});
  });
  return page;
}

let failed = 0;
async function step(name, fn) {
  try {
    await fn();
    console.log(`  \u2713 ${name}`);
  } catch (e) {
    failed++;
    console.log(`  \u2717 ${name}\n    ${e.message.split("\n").slice(0, 6).join("\n    ")}`);
  }
}

console.log("Student pages, in Chrome");

const W = `${BASE}/student/course/?id=${COURSE}`;

await step("home shows the live assessment, what is due, and one card per course", async () => {
  const page = await newPage();
  await page.goto(`${BASE}/student/`);
  await page.getByText("Live assessment: ECE 2101").waitFor();
  await page.getByText("Due soon").waitFor();
  await page.getByRole("link", { name: /Analog Circuit/ }).waitFor();
  assert.equal(await page.getByRole("link", { name: "Trash" }).count(), 0);
  await page.getByRole("link", { name: /Analog Circuit/ }).click();
  await page.waitForURL(/student\/course\/?\?id=/);
});

await step("the course card shows a completion bar in the right colour, with the breakdown", async () => {
  const page = await newPage();
  await page.goto(`${BASE}/student/`);
  const bar = page.getByRole("progressbar", { name: "ECE 2101 completion" });
  await bar.waitFor();
  assert.equal(await bar.getAttribute("aria-valuenow"), "50"); // 4 of 8
  assert.match((await bar.innerHTML()), /bg-lime-500/); // 50 to 80: light green
  await page.getByText("Good progress").waitFor();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  // One bar per kind, each in its own band: attendance 90% green, quizzes 50% light green, tests 0% dark red.
  const att = page.getByRole("progressbar", { name: "ECE 2101 Attendance" });
  assert.equal(await att.getAttribute("aria-valuenow"), "90");
  assert.match(await att.innerHTML(), /bg-green-600/);
  assert.match(await page.getByRole("progressbar", { name: "ECE 2101 Continuous assessment" }).innerHTML(), /bg-lime-500/);
  assert.match(await page.getByRole("progressbar", { name: "ECE 2101 Tests" }).innerHTML(), /bg-red-800/);
  await page.getByRole("progressbar", { name: "ECE 2101 Mastery checks" }).waitFor();
  await page.getByRole("progressbar", { name: "ECE 2101 Assignments" }).waitFor();
});

await step("the Profile link opens the profile: read-only details and editable contact details", async () => {
  const page = await newPage();
  await page.goto(`${BASE}/student/`);
  await page.getByRole("link", { name: "Riya Sen" }).click();
  await page.waitForURL(/student\/profile/);
  await page.getByText("HIT21ECE0412").waitFor();
  await page.getByText("211234567890").waitFor();
  assert.equal(await page.getByLabel("Phone number").inputValue(), "+91 98765 43210");
  await page.getByLabel("Phone number").fill("abc");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("alert").getByText(/digits only/).waitFor();
});

await step("the course workspace has a grouped side panel and a dashboard that opens sections in place", async () => {
  const page = await newPage();
  await page.goto(W);
  const nav = page.getByRole("navigation", { name: "Course sections" });
  await nav.getByRole("button", { name: "Dashboard" }).waitFor();
  await page.getByText("Where you stand in this course").waitFor();
  await nav.getByRole("button", { name: "Tests", exact: true }).click();
  await page.getByRole("heading", { name: "Class test 1" }).waitFor();
  assert.match(page.url(), /section=tests/);
  assert.equal(await page.getByRole("navigation", { name: "Course sections" }).count(), 1);
});

await step("Tests shows own marks, class figures when there are enough students, and a note when not", async () => {
  const page = await newPage();
  await page.goto(`${W}&section=tests`);
  await page.getByRole("heading", { name: "Class test 1" }).waitFor();
  await page.getByText("In the top quarter of the class").waitFor();
  await page.getByText("Class figures appear once at least 3 students have marks.").waitFor();
  await page.getByText(/Average 67.5%/).waitFor();
});

await step("Attendance shows the percentage and the visible remark", async () => {
  const page = await newPage();
  await page.goto(`${W}&section=attendance`);
  await page.getByText("50%", { exact: true }).waitFor();
  await page.getByText("Teacher's note: Medical leave noted").waitFor();
  await page.getByText(/Below 75%/).waitFor();
});

await step("Mastery check lists the check and the ranking", async () => {
  const page = await newPage();
  await page.goto(`${W}&section=mastery`);
  await page.getByText("Diodes").waitFor();
  await page.getByText("Continue").waitFor();
  assert.equal(await page.getByRole("region", { name: /Mastery ranking/ }).count(), 0, "the ranking now lives on the home page");
});

await step("the leaderboard sits on the right of the course cards on the home page", async () => {
  const page = await newPage();
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto(`${BASE}/student/`);
  const board = page.getByRole("complementary", { name: "Leaderboard" });
  await board.getByText(/You are/).waitFor();
  const card = await page.getByRole("link", { name: /Analog Circuit/ }).boundingBox();
  const side = await board.boundingBox();
  assert.ok(side.x > card.x + card.width - 5, `leaderboard (x ${side.x}) is right of the course card (ends ${card.x + card.width})`);
  assert.ok(side.y < card.y + 400, "level with the cards, not below them");
});

await step("live assessment: the phone shows only the buttons A to D, never the question or the class's answers", async () => {
  globalThis.caPhase = "question_open";
  const page = await newPage();
  await page.goto(`${BASE}/ca/join/?sessionId=44444444-4444-4444-8444-444444444444`);
  await page.getByRole("button", { name: "Option A" }).waitFor();
  assert.equal(await page.getByRole("button", { name: /^Option [A-D]$/ }).count(), 4);
  assert.equal(await page.getByText(/ROC of a right-sided/).count(), 0);
  assert.equal(await page.getByTestId("class-answers").count(), 0);
  globalThis.caPhase = "question_closed";
});

await step("Assignments lists the assignment with time left", async () => {
  const page = await newPage();
  await page.goto(`${W}&section=assignments`);
  await page.getByText("Diode circuits").waitFor();
  await page.getByText(/left/).first().waitFor();
});

await step("Continuous assessment shows the score, the right answers and the reasons", async () => {
  const page = await newPage();
  await page.goto(`${W}&section=ca`);
  await page.getByText("50%", { exact: true }).first().waitFor();
  await page.getByText("What is the Nyquist rate?").waitFor();
  await page.getByText("Why: Sampling too slowly.").waitFor();
  await page.getByText("class average 2.5 of 4").waitFor();
  await page.getByText("right answer").first().waitFor();
});

await step("Assignment results show marks, the teacher's comment, and 'not marked yet'", async () => {
  const page = await newPage();
  await page.goto(`${W}&section=assignments`);
  await page.getByText("Derive the Nyquist criterion").waitFor();
  await page.locator("ol").getByText("7 / 10", { exact: true }).waitFor();
  await page.getByText("Teacher's comment:").waitFor();
  await page.getByText("not marked yet").waitFor();
});

await step("a PDF opens inside the app: animation plays, nothing to print or download, teacher name and date on every page", async () => {
  const page = await newPage();
  await page.goto(`${W}&section=materials`);
  await page.getByRole("button", { name: /Animated slides/ }).click();
  const dialog = page.getByRole("dialog", { name: "Animated slides" });
  page.on("console", (m) => process.env.DBG && console.log("CONSOLE", m.text()));
  await dialog.getByText(/Page \d+ of 4/).waitFor({ timeout: 20000 }).catch(async (e) => { if (process.env.SHOT2) await page.screenshot({ path: process.env.SHOT2 }); throw e; });
  await dialog.locator("canvas[data-animation='anm0']").waitFor({ timeout: 20000 });
  assert.equal(await dialog.getByRole("button", { name: /Download|Print/ }).count(), 0);
  assert.equal(await dialog.locator("iframe").count(), 0);
  assert.ok((await dialog.locator("[data-watermark]").count()) >= 1);
  assert.match(await dialog.locator("[data-watermark]").first().evaluate((e) => decodeURIComponent(getComputedStyle(e).backgroundImage)), /Dr\. Susovan Mandal · 20\/11\/2026/);
  await page.keyboard.press("Control+p");
  await dialog.getByText(/Printing and saving are turned off/).waitFor();
  await dialog.getByRole("button", { name: "Animation" }).first().click();
  assert.equal(await dialog.getByRole("button", { name: "Animation" }).first().getAttribute("aria-pressed"), "false");
  if (process.env.SHOT2) await page.screenshot({ path: process.env.SHOT2 });
});

await step("a class note carries the watermark over its whole length and can go full screen", async () => {
  const page = await newPage();
  await page.goto(`${W}&section=materials`);
  await page.getByRole("button", { name: /Long note/ }).click();
  const dialog = page.getByRole("dialog", { name: /Long note/ });
  await dialog.getByText("Paragraph 60.").waitFor();
  const m = await dialog.evaluate((d) => {
    const w = d.querySelector("[data-watermark]");
    const scroller = w.parentElement.parentElement;
    return { mark: w.getBoundingClientRect().height, content: scroller.scrollHeight, visible: scroller.clientHeight };
  });
  assert.ok(m.content > m.visible * 2, "the note is longer than the screen");
  assert.ok(m.mark >= m.content - 40, `watermark ${m.mark}px covers the note ${m.content}px`);
  assert.match(await dialog.locator("[data-watermark]").evaluate((e) => decodeURIComponent(getComputedStyle(e).backgroundImage)), /Dr\. Susovan Mandal · 21\/11\/2026/);
  await dialog.getByRole("button", { name: /Full screen/ }).waitFor();
});

await step("every page of a PDF carries its own watermark and the reader has a full screen button", async () => {
  const page = await newPage();
  await page.goto(`${W}&section=materials`);
  await page.getByRole("button", { name: /Animated slides/ }).click();
  const dialog = page.getByRole("dialog", { name: "Animated slides" });
  await dialog.getByText(/Page \d+ of 4/).waitFor({ timeout: 20000 });
  assert.equal(await dialog.locator("[data-page]").count(), 4);
  assert.equal(await dialog.locator("[data-page] [data-watermark]").count(), 4);
  await dialog.getByRole("button", { name: "Full screen" }).waitFor();
});

await step("the exit survey needs every outcome answered, then sends ratings 1 to 3", async () => {
  const page = await newPage();
  await page.goto(`${W}&section=survey`);
  const send = page.getByRole("button", { name: "Send my answers" });
  await send.waitFor();
  assert.equal(await send.isDisabled(), true);
  await page.getByText("Explain sampling").waitFor();
  await page.getByLabel(/3 · Fully/).first().check({ force: true });
  assert.equal(await send.isDisabled(), true);
  await page.getByLabel(/2 · Moderately/).nth(1).check({ force: true });
  await send.click();
  await page.getByText(/Saved\./).waitFor();
  assert.deepEqual(globalThis.__survey.p_ratings, { "co-1": 3, "co-2": 2 });
});

await step("Performance shows strengths by level and outcome, and the trend", async () => {
  const page = await newPage();
  await page.goto(`${W}&section=performance`);
  await page.getByRole("progressbar", { name: "Remember 100%" }).waitFor();
  await page.getByRole("progressbar", { name: "Understand 0%" }).waitFor();
  await page.getByRole("progressbar", { name: "Apply 65%" }).waitFor();
  await page.getByText(/Your lowest area is Understand/).waitFor();
  await page.getByRole("img", { name: /Your score in each activity/ }).waitFor();
});

await step("the bell shows one new notice and opens the right section", async () => {
  const page = await newPage();
  await page.goto(`${BASE}/student/`);
  await page.getByRole("button", { name: "Notifications, 1 new" }).click();
  await page.getByText("Result published: Sampling set").click();
  await page.waitForURL(/section=assignments/);
});

await step("old section addresses open the same section in the workspace", async () => {
  const page = await newPage();
  await page.goto(`${BASE}/student/tests/?course=${COURSE}`);
  await page.waitForURL(/student\/course\/?\?id=.*section=tests/);
  await page.getByRole("heading", { name: "Class test 1" }).waitFor();
});

await browser.close();
server.kill();
if (failed) {
  console.log(`${failed} step(s) failed`);
  process.exit(1);
}
console.log("All steps passed");
