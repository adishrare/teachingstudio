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
    if (p === "/rest/v1/rpc/my_live_assessments") return send([{ sessionId: "ca1", courseId: COURSE, code: "ECE 2101", name: "Analog Circuit", state: "waiting_room" }]);
    if (p === "/rest/v1/rpc/mastery_course_view") return send({ sets: [{ id: "m1", title: "Diodes", topicIds: [], passPercent: 80, status: "in_progress", round: 1, total: 10, correctCount: 6 }] });
    if (p === "/rest/v1/rpc/mastery_leaderboard")
      return send({ totalSets: 1, leaderSince: null, rows: [{ rank: 1, label: "Riya 0412", points: 90, finished: 1, progress: 100, me: true, leader: true, gold: 0, diamond: 0, mastery: 0 }], myBadges: [] });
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
  await page.getByText(/You are/).waitFor();
});

await step("Assignments lists the assignment with time left", async () => {
  const page = await newPage();
  await page.goto(`${W}&section=assignments`);
  await page.getByText("Diode circuits").waitFor();
  await page.getByText(/left/).first().waitFor();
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
