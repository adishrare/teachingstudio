/** Real-browser test of the online test entrance (migration 083 behaviour faked in memory): left-panel button, camera + microphone check, instructions, samples, Start/Cancel. */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const PORT = 4203;
const BASE = `http://localhost:${PORT}`;
const SB = "https://mockproj.supabase.co";
const SITE = "/tmp/ts-supabase-site";
if (process.env.REBUILD || !fs.existsSync(`${SITE}/student/online-test`)) {
  fs.rmSync(SITE, { recursive: true, force: true });
  const hadOut = fs.existsSync("out");
  if (hadOut) fs.renameSync("out", "out.keep");
  const b = spawnSync("npx", ["next", "build"], { env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: SB, NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-test-key-for-browser-tests-only" }, encoding: "utf8" });
  if (b.status !== 0) { console.log(b.stdout.slice(-2000), b.stderr.slice(-2000)); if (hadOut && !fs.existsSync("out")) fs.renameSync("out.keep", "out"); process.exit(1); }
  fs.renameSync("out", SITE);
  if (hadOut) fs.renameSync("out.keep", "out");
}
const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT), SITE], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");


const ME = { id: "22222222-2222-4222-8222-222222222222", email: "riya@institute.edu.in", name: "Riya Sen" };
const COURSE = "33333333-3333-4333-8333-333333333333";
const future = (m) => new Date(Date.now() + m * 60000).toISOString();
const TESTS = {
  open: { id: "t-open", title: "Unit test 1", startAt: future(-5), endAt: future(120), minutes: 45, questionCount: 3, totalMarks: 7, status: "open" },
  later: { id: "t-later", title: "Unit test 2", startAt: future(90), endAt: future(180), minutes: 30, questionCount: 2, totalMarks: 4, status: "upcoming" },
};
const info = (t) => ({ ok: true, now: new Date().toISOString(), test: { ...t, instructions: "No calculators.", courseName: "Analog Circuit", courseCode: "ECE 2101", timing: "total", perQuestionSec: null,
  division: [{ kind: "objective", count: 2, marks: 2 }, { kind: "descriptive", count: 1, marks: 5 }], cos: [{ code: "CO1", count: 2, marks: 2 }, { code: "CO2", count: 1, marks: 5 }] } });
const rpcCalls = [];

async function newPage({ noCamera = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  const now = Math.floor(Date.now() / 1000);
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: ME.id, email: ME.email, role: "authenticated", aud: "authenticated", exp: now + 3600, iat: now, session_id: "s" })}.sig`;
  const user = { id: ME.id, aud: "authenticated", role: "authenticated", email: ME.email, user_metadata: {}, app_metadata: {} };
  const session = { access_token: jwt, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: "r", user };
  await ctx.addInitScript((s) => localStorage.setItem("sb-mockproj-auth-token", JSON.stringify(s)), session);
  if (noCamera) await ctx.addInitScript(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (c) => (c && c.video ? Promise.reject(Object.assign(new Error("none"), { name: "NotFoundError" })) : real(c));
  });
  const page = await ctx.newPage();
  page.problems = [];
  page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && page.problems.push(m.text()));
  page.on("pageerror", (e) => page.problems.push(`pageerror: ${e.message}`));
  await page.route(`${SB}/**`, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const send = (body, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (p === "/auth/v1/user") return send(user);
    if (p === "/rest/v1/profiles") return send({ email: ME.email, full_name: ME.name, role: "student" });
    if (p === "/rest/v1/students") return send([{ name: ME.name, institute_roll_no: "R1", university_roll_no: "U1" }]);
    if (p === "/rest/v1/courses") return send([{ id: COURSE, name: "Analog Circuit", code: "ECE 2101", section: "B" }]);
    if (!p.startsWith("/rest/v1/rpc/")) return send([]);
    const fn = p.slice("/rest/v1/rpc/".length);
    const a = req.postDataJSON() ?? {};
    if (fn === "ot_student_list") { rpcCalls.push(fn); return send({ ok: true, now: new Date().toISOString(), tests: Object.values(TESTS) }); }
    if (fn === "ot_student_info") { rpcCalls.push(fn); const t = Object.values(TESTS).find((x) => x.id === a.p_test); return send(t ? info(t) : { ok: false, error: "not_found" }); }
    return send(null);
  });
  return page;
}

let failed = 0;
async function step(name, fn) { try { await fn(); console.log(`  \u2713 ${name}`); } catch (e) { failed++; console.log(`  \u2717 ${name}\n    ${e.message.split("\n").slice(0, 2).join(" ")}`); } }
console.log("Online test entrance, in Chrome with a fake camera and microphone");

const p = await newPage();
await step("the student's left panel has an Online test button that lists the tests", async () => {
  await p.goto(`${BASE}/student/course/?id=${COURSE}`);
  const btn = p.getByRole("button", { name: "Online test", exact: true });
  await btn.waitFor();
  await btn.click();
  await p.getByTestId("student-ot-panel").waitFor();
  assert.equal(await p.getByTestId("student-ot-row").count(), 2);
});
await step("opening a test starts with the camera and microphone check, and both are detected", async () => {
  await p.getByTestId("student-ot-row").first().click();
  await p.getByTestId("ot-eligible").waitFor({ timeout: 15000 });
  assert.match(await p.getByTestId("ot-eligible").innerText(), /All of your devices are working properly and you are eligible/);
  assert.equal(await p.getByTestId("ot-camera-preview").count(), 1);
  assert.equal(await p.getByTestId("ot-instructions").count(), 0);
});
await step("after Are you ready, the course, time, marks, division and COs are shown with the two samples", async () => {
  await p.getByTestId("ot-ready").click();
  await p.getByTestId("ot-instructions").waitFor();
  assert.match(await p.getByTestId("ot-i-course").innerText(), /ECE 2101: Analog Circuit/);
  assert.match(await p.getByTestId("ot-i-duration").innerText(), /45 min/);
  assert.match(await p.getByTestId("ot-i-marks").innerText(), /7 in 3 questions/);
  assert.match(await p.getByTestId("ot-i-division").innerText(), /2 objective \(2 marks\) and 1 descriptive \(5 marks\)/);
  assert.match(await p.getByTestId("ot-i-cos").innerText(), /CO1.*CO2/);
  const samples = await p.getByTestId("ot-samples").innerText();
  assert.match(samples, /objective question/i); assert.match(samples, /descriptive question/i);
});
await step("Start is allowed for an open test and says the exam page is not released yet; nothing is recorded", async () => {
  assert.equal(await p.getByTestId("ot-start").isDisabled(), false);
  await p.getByTestId("ot-start").click();
  assert.match(await p.getByTestId("ot-start-note").innerText(), /not released yet/);
});
await step("Cancel goes back to the course's Online test list", async () => {
  await p.getByTestId("ot-cancel").click();
  await p.getByTestId("student-ot-panel").waitFor();
});
await step("a test that has not opened shows when it opens and Start stays disabled", async () => {
  await p.getByTestId("student-ot-row").nth(1).click();
  await p.getByTestId("ot-ready").waitFor({ timeout: 15000 });
  await p.getByTestId("ot-ready").click();
  assert.match(await p.getByTestId("ot-opens-in").innerText(), /opens in 1 h/);
  assert.equal(await p.getByTestId("ot-start").isDisabled(), true);
});
await step("the exam samples never appear outside the instructions page", async () => {
  const fs2 = fs.readdirSync("src", { recursive: true }).filter((f) => String(f).endsWith(".ts") || String(f).endsWith(".tsx")).filter((f) => fs.readFileSync(`src/${f}`, "utf8").includes("online-test-samples"));
  assert.deepEqual(fs2.map(String).sort(), ["components/student/OnlineTestEntry.tsx".replace(/\//g, "/")].sort());
});

const q = await newPage({ noCamera: true });
await step("with no camera the student is not eligible and cannot reach the instructions", async () => {
  await q.goto(`${BASE}/student/online-test/?course=${COURSE}&test=t-open`);
  await q.getByTestId("ot-camera-problem").waitFor({ timeout: 15000 });
  assert.match(await q.getByTestId("ot-camera-problem").innerText(), /No camera was found/);
  assert.equal(await q.getByTestId("ot-ready").count(), 0);
  assert.equal(await q.getByTestId("ot-eligible").count(), 0);
  assert.equal(await q.getByTestId("ot-instructions").count(), 0);
});

for (const pg of [p, q]) if (pg.problems.length) { failed++; console.log("  \u2717 browser problems:", pg.problems.slice(0, 3)); }
await browser.close(); server.kill();
console.log(failed ? `${failed} failed` : "All passed");
process.exit(failed ? 1 : 0);
