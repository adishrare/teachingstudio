/**
 * Real-browser test of AI questions for Continuous Assessment (3.15.4, 3.15.5), on a copy of the site
 * pointed at a fake Supabase project whose database and "ca-questions" function are answered here.
 * Checks: topics without material are disabled; the app asks for topic notes first (once per topic),
 * then for the questions with the count, Bloom's mix, COs and earlier stems; the drafts appear for
 * review with their tags and sources; they are saved as Draft (hidden from students); one question
 * can be regenerated; approval makes the set ready to start; the token use is shown.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { openSection } from "./sidebar.mjs";

const PORT = 4195;
const BASE = `http://localhost:${PORT}`;
const SB = "https://mockproj.supabase.co";
const SITE = "/tmp/ts-supabase-site";
const SHOTS = process.env.SHOTS;

if (!fs.existsSync(`${SITE}/index.html`) || process.env.REBUILD) {
  fs.rmSync(SITE, { recursive: true, force: true });
  const hadOut = fs.existsSync("out");
  if (hadOut) fs.renameSync("out", "out.keep");
  const b = spawnSync("npx", ["next", "build"], {
    env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: SB, NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-test-key-for-browser-tests-only" },
    encoding: "utf8",
  });
  if (b.status !== 0) {
    console.log(b.stdout.slice(-2000), b.stderr.slice(-2000));
    process.exit(1);
  }
  fs.renameSync("out", SITE);
  if (hadOut) fs.renameSync("out.keep", "out");
}

const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT), SITE], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const USER_ID = "11111111-1111-4111-8111-111111111111";
const EMAIL = "susovan.mandal@institute.edu";
const COURSE = "22222222-2222-4222-8222-222222222222";
const T1 = "33333333-3333-4333-8333-333333333331";
const T2 = "33333333-3333-4333-8333-333333333332";
const CO1 = "44444444-4444-4444-8444-444444444441";
const CO2 = "44444444-4444-4444-8444-444444444442";
const MAT = "3fa2c9d1-5555-4555-8555-555555555555";
const T3 = "33333333-3333-4333-8333-333333333333";
const VID = "7b1d0e2a-6666-4666-8666-666666666666";

const db = {
  academic_years: [{ id: "a1", teacher_id: USER_ID, label: "2026-2027", created_at: "2026-07-01" }],
  semesters: [{ id: "s1", academic_year_id: "a1", teacher_id: USER_ID, name: "Odd", commencement_date: "2026-07-15", duration_weeks: 16, status: "active", created_at: "2026-07-01" }],
  courses: [{ id: COURSE, semester_id: "s1", teacher_id: USER_ID, name: "Digital Signal Processing", code: "EC501", semester_number: 5, year_of_study: 3, course_type: "theory", weekly_schedule: [], theory_credits: 3, created_at: "2026-07-02" }],
  course_outcomes: [
    { id: CO1, course_id: COURSE, code: "CO1", statement: "Explain sampling and aliasing", bloom_level: 2, target_level: 2 },
    { id: CO2, course_id: COURSE, code: "CO2", statement: "Apply the Z-transform to LTI systems", bloom_level: 3, target_level: 2 },
  ],
  topics: [
    { id: T1, course_id: COURSE, module_name: "Module 1", title: "Z-transform and ROC", lecture_hours: 3, sort_order: 1, co_ids: [CO2] },
    { id: T2, course_id: COURSE, module_name: "Module 1", title: "FIR filters", lecture_hours: 3, sort_order: 2, co_ids: [CO1] },
    { id: T3, course_id: COURSE, module_name: "Module 2", title: "Lecture videos", lecture_hours: 3, sort_order: 3, co_ids: [CO2] },
  ],
  materials: [
    {
      id: MAT, course_id: COURSE, kind: "file", title: "Z slides", topic_ids: [T1], url: null, note_text: null,
      versions: [{ version: 1, storagePath: "p", fileName: "z.pdf", mimeType: "application/pdf", size: 1000, uploadedAt: "2026-07-20", scanned: false, pageCount: 2 }],
      current_version: 1, visibility: "hidden", visible_from: null, allow_download: true, sort_order: 1, created_at: "2026-07-20",
    },
  ],
  _video: [
    {
      id: VID, course_id: COURSE, kind: "link", title: "Lecture 7 (YouTube)", topic_ids: [T3], url: "https://youtu.be/dQw4w9WgXcQ", note_text: null,
      versions: [], current_version: 0, visibility: "hidden", visible_from: null, allow_download: true, sort_order: 2, created_at: "2026-07-21",
    },
  ],
  material_texts: [{ material_id: MAT, version: 1, pages: ["Z-transform definition", "ROC of causal sequences: |z| > r"] }],
};

const calls = [];
const writes = [];
let notesMade = false;
// The video topic: two parts, a per-minute limit in between, then done. Set "unreadable" to refuse it.
let videoCalls = 0;
let videoMode = "parts";

function item(i, co, bl) {
  return {
    q: `Question ${i}: for x[n] = (0.5)^n u[n], which statement about the ROC holds (${co}, level ${bl})?`,
    o: [`|z| > 0.5 (${i})`, `|z| < 0.5 (${i})`, `|z| > 2 (${i})`, `0 < |z| (${i})`],
    a: 0, e: "A right-sided sequence converges outside its outermost pole.", co, bl, v: bl <= 2 ? "explain" : "determine", t: bl <= 2 ? 30 : 45, s: "m3fa2c-p2",
  };
}

const page = await (async () => {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 1000 } });
  const p = await ctx.newPage();
  const now = Math.floor(Date.now() / 1000);
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER_ID, email: EMAIL, role: "authenticated", aud: "authenticated", exp: now + 3600, iat: now, amr: [{ method: "password", timestamp: now }], session_id: "s1" })}.sig`;
  const user = { id: USER_ID, aud: "authenticated", role: "authenticated", email: EMAIL, user_metadata: { password_set: true }, app_metadata: { provider: "email" } };
  await p.route(`${SB}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const send = (body, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (url.pathname === "/auth/v1/user") return send(user);
    if (url.pathname === "/functions/v1/ca-questions") {
      const body = JSON.parse(req.postData() ?? "{}");
      calls.push(body);
      assert.equal(req.headers()["authorization"], `Bearer ${jwt}`);
      if (body.task === "notes" && body.topicId === T3) {
        videoCalls++;
        await new Promise((r) => setTimeout(r, 1500)); // a real part takes far longer
        if (videoMode === "unreadable") return send({ ok: false, error: "no_readable_material", skipped: ["Lecture 7 (YouTube) (Gemini could not open it: it must be a Public video)"] }, 422);
        if (videoCalls === 1) return send({ ok: true, partial: true, done: 1, total: 3, fingerprint: "fv", skipped: [], usage: { calls: 1, input: 41000, cached: 0, output: 400 } });
        if (videoCalls === 2) return send({ ok: false, error: "rate_limited", retryAfter: 5, detail: "Gemini 429" }, 429);
        if (videoCalls === 3) return send({ ok: true, partial: true, done: 2, total: 3, fingerprint: "fv", skipped: [], usage: { calls: 1, input: 40000, cached: 0, output: 380 } });
        return send({ ok: true, notes: "[m7b1d0-t0] FIR: finite impulse response\n[m7b1d0-t15] Linear phase when h[n] is symmetric", cached: false, fingerprint: "fv", skipped: [], usage: { calls: 1, input: 30000, cached: 0, output: 300 } });
      }
      if (body.task === "notes") {
        const cached = notesMade;
        notesMade = true;
        return send({ ok: true, notes: "[m3fa2c-p2] ROC of a causal sequence: |z| > r", cached, fingerprint: "fp1", skipped: [], usage: cached ? { calls: 0, input: 0, cached: 0, output: 0 } : { calls: 1, input: 5200, cached: 0, output: 640 } });
      }
      if (body.task === "questions") {
        const n = body.count;
        const items = Array.from({ length: n }, (_, i) => (i < Math.floor(n * 0.4) ? item(i + 1 + calls.length * 100, "CO1", 2) : item(i + 1 + calls.length * 100, "CO2", 3)));
        return send({ ok: true, items, cached: false, shortBy: 0, failed: [], usage: { calls: 1, input: 3100, cached: 2048, output: 2900 } });
      }
      return send({ ok: false, error: "bad_request" }, 400);
    }
    if (url.pathname === "/rest/v1/profiles") return send({ id: USER_ID, email: EMAIL, full_name: "Dr. Susovan Mandal", role: "teacher" });
    if (url.pathname.startsWith("/rest/v1/rpc/")) return send(null);
    if (url.pathname.startsWith("/rest/v1/")) {
      const table = url.pathname.slice("/rest/v1/".length);
      if (req.method() !== "GET" && req.method() !== "HEAD") {
        writes.push({ table, method: req.method(), body: req.postData() ? JSON.parse(req.postData()) : null });
        return route.fulfill({ status: 201, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: "[]" });
      }
      if (table === "materials") return send([...db.materials, ...db._video]);
      return send(db[table] ?? []);
    }
    return send({});
  });
  await p.goto(`${BASE}/login/`);
  await p.evaluate(
    ([key, session]) => localStorage.setItem(key, JSON.stringify(session)),
    ["sb-mockproj-auth-token", { access_token: jwt, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: "r1", user }],
  );
  return p;
})();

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
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));
page.on("dialog", (d) => d.accept());

console.log("AI questions for Continuous Assessment, in Chrome (fake Supabase)");

await step("only topics with material can be chosen; COs default to the topic's mapping", async () => {
  await page.goto(`${BASE}/course/?id=${COURSE}`);
  await openSection(page, "Continuous assessment");
  await page.getByRole("button", { name: "Add Assessment" }).click();
  await page.getByRole("button", { name: /New assessment/ }).click();
  assert.equal(await page.getByRole("checkbox", { name: "FIR filters" }).isDisabled(), true);
  await page.getByText("· no material uploaded").waitFor();
  await page.getByRole("checkbox", { name: "Z-transform and ROC" }).check({ force: true });
  assert.equal(await page.getByRole("checkbox", { name: /^CO2/ }).isChecked(), true);
  assert.equal(await page.getByRole("checkbox", { name: /^CO1/ }).isChecked(), false);
  await page.getByRole("checkbox", { name: /^CO1/ }).check();
});

await step("generate: notes first, then the questions with count, mix and COs", async () => {
  await page.getByLabel("Title").fill("Z-transform check");
  await page.getByLabel("Number of questions (5–50)").fill("10");
  await page.getByRole("button", { name: "Generate questions with AI" }).click();
  await page.getByText(/10 questions drafted\. Review them, then Approve\./).waitFor();
  assert.deepEqual(calls.map((c) => c.task), ["notes", "questions"]);
  assert.equal(calls[0].topicId, T1);
  assert.equal(calls[0].courseId, COURSE);
  assert.deepEqual(
    { ...calls[1], avoid: undefined },
    { task: "questions", courseId: COURSE, topicIds: [T1], count: 10, maxLowPct: 40, coCodes: ["CO1", "CO2"], avoid: undefined },
  );
  await page.getByText("AI: 2 calls, 8,300 tokens read (2,048 of them reused from the AI service's cache), 3,540 written.").waitFor();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ca-ai-review.png`, fullPage: true });
});

await step("drafts show their tags, source and the live Bloom's mix", async () => {
  await page.getByRole("listitem", { name: "Question 10" }).waitFor();
  const q1 = page.getByRole("listitem", { name: "Question 1", exact: true });
  await q1.getByText(/Q1 · CO1 · BL2 \(LOCQ\) · explain · 30s/).waitFor();
  await q1.getByText("AI", { exact: true }).waitFor();
  await q1.getByText("Source: Z slides, p. 2.").waitFor();
  await page.getByText("BL1–2 40% (within 40%)").waitFor();
  await page.getByText("CO coverage: CO1 4, CO2 6").waitFor();
  await page.getByText("Draft: not visible to students").waitFor();
});

await step("the drafts are saved to the database as Draft, with the topic notes", async () => {
  await page.waitForTimeout(2500);
  const qRows = writes.filter((w) => w.table.startsWith("questions")).flatMap((w) => (Array.isArray(w.body) ? w.body : [w.body]));
  assert.equal(qRows.length >= 10, true, `saved ${qRows.length} question rows`);
  assert.equal(qRows.every((r) => r.status === "draft" && r.created_by === "ai"), true);
  const sess = writes.filter((w) => w.table.startsWith("ca_sessions")).flatMap((w) => w.body).at(-1);
  assert.equal(sess.state, "draft");
  assert.equal(sess.question_ids.length, 10);
  const notes = writes.filter((w) => w.table.startsWith("topic_notes")).flatMap((w) => w.body);
  assert.equal(notes.at(-1).topic_id, T1);
});

await step("regenerate one question: notes are reused, the request asks for 1 of the same CO and level", async () => {
  calls.length = 0;
  const before = await page.getByRole("listitem", { name: "Question 5", exact: true }).locator("p").first().innerText();
  await page.getByRole("button", { name: "Regenerate question 5" }).click();
  await page.getByText(/^Question regenerated\./).waitFor();
  assert.deepEqual(calls.map((c) => c.task), ["notes", "questions"]);
  assert.equal(calls[1].count, 1);
  assert.equal(calls[1].fresh, true);
  assert.deepEqual(calls[1].target, { co: "CO2", bl: 3 });
  assert.equal(calls[1].avoid.includes(before), true);
  const after = await page.getByRole("listitem", { name: "Question 5", exact: true }).locator("p").first().innerText();
  assert.notEqual(after, before);
  await page.getByText("10 questions", { exact: false }).first().waitFor();
});

await step("approve: the set is ready to start and stays hidden until then", async () => {
  await page.getByRole("button", { name: "Approve" }).click();
  await page.getByText("Approved: hidden until you start it").waitFor();
  await page.getByRole("button", { name: "Start / Projector" }).waitFor();
});

await step("a lecture video is read part by part; a per-minute limit waits and continues", async () => {
  await page.getByRole("button", { name: "Back to Sessions" }).click();
  await page.getByRole("button", { name: "Add Assessment" }).click();
  await page.getByRole("button", { name: /New assessment/ }).click();
  await page.getByLabel("Title").fill("Video check");
  await page.getByRole("checkbox", { name: "Lecture videos" }).check({ force: true });
  await page.getByLabel("Number of questions (5–50)").fill("5");
  calls.length = 0;
  await page.getByRole("button", { name: "Generate questions with AI" }).click();
  await page.getByText(/Reading the material of “Lecture videos”: part 2 of 3/).waitFor();
  await page.getByText(/Continuing in \d s/).waitFor();
  await page.getByText(/5 questions drafted/).waitFor({ timeout: 20000 });
  assert.equal(videoCalls, 4);
  assert.deepEqual(calls.map((c) => c.task), ["notes", "notes", "notes", "notes", "questions"]);
  const q1 = page.getByRole("listitem", { name: "Question 1", exact: true });
  await q1.waitFor();
});

await step("a video the AI cannot open is explained (Public videos only)", async () => {
  videoMode = "unreadable";
  await page.getByRole("button", { name: "Back to Sessions" }).click();
  await page.getByRole("button", { name: "Add Assessment" }).click();
  await page.getByRole("button", { name: /New assessment/ }).click();
  await page.getByRole("checkbox", { name: "Lecture videos" }).check({ force: true });
  await page.getByRole("button", { name: "Generate questions with AI" }).click();
  await page.getByRole("alert").getByText(/Lecture videos: Nothing in this topic could be read\. YouTube videos must be Public/).waitFor();
  await page.getByRole("alert").getByText(/Not read: Lecture 7 \(YouTube\)/).waitFor();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ca-ai-video-error.png` });
  await page.getByRole("button", { name: "Cancel" }).click();
});

await step("an AI failure is explained and nothing is created", async () => {
  const count = await page.getByRole("heading", { level: 3 }).count();
  await page.unroute(`${SB}/functions/v1/ca-questions`).catch(() => undefined);
  await page.route(`${SB}/functions/v1/ca-questions`, (route) =>
    route.fulfill({ status: 503, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ ok: false, error: "ai_not_configured" }) }),
  );
  await page.getByRole("button", { name: "Add Assessment" }).click();
  await page.getByRole("button", { name: /New assessment/ }).click();
  await page.getByRole("checkbox", { name: "Z-transform and ROC" }).check({ force: true });
  await page.getByRole("button", { name: "Generate questions with AI" }).click();
  await page.getByRole("alert").getByText(/AI is not set up yet/).waitFor();
  await page.getByRole("button", { name: "Cancel" }).click();
  assert.equal(await page.getByRole("heading", { level: 3 }).count(), count);
});

await step("Syllabus: COs are mapped to topics by AI, with the teacher's instruction, then changed by clicking", async () => {
  let sent = null;
  await page.route(`${SB}/functions/v1/syllabus-structure`, async (route) => {
    sent = JSON.parse(route.request().postData() ?? "{}");
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ ok: true, provider: "gemini", map: { 0: ["CO2"], 1: ["CO1", "CO2"], 2: ["CO2"] } }) });
  });
  await page.goto(`${BASE}/course/?id=${COURSE}`);
  await openSection(page, "Syllabus");
  await page.getByRole("button", { name: "Map COs with AI" }).click();
  await page.getByLabel("Instruction for the AI (optional)").fill("FIR filters serve both COs");
  await page.getByRole("button", { name: "Map 3 topics" }).click();
  await page.getByText(/COs mapped by AI for 3 of 3 topics/).waitFor();
  assert.equal(sent.task, "map-cos");
  assert.equal(sent.instruction, "FIR filters serve both COs");
  assert.deepEqual(sent.topics.map((t) => t.title), ["Z-transform and ROC", "FIR filters", "Lecture videos"]);
  assert.deepEqual(sent.cos.map((c) => c.code), ["CO1", "CO2"]);
  const fir = page.getByRole("row", { name: /FIR filters/ });
  assert.equal(await fir.getByRole("button", { name: "CO1" }).getAttribute("aria-pressed"), "true");
  assert.equal(await fir.getByRole("button", { name: "CO2" }).getAttribute("aria-pressed"), "true");
  await fir.getByRole("button", { name: "CO1" }).click();
  assert.equal(await fir.getByRole("button", { name: "CO1" }).getAttribute("aria-pressed"), "false");
  await page.getByRole("button", { name: "Undo AI mapping" }).click();
  assert.equal(await fir.getByRole("button", { name: "CO2" }).getAttribute("aria-pressed"), "false");
});

await step("no security-policy violations or page errors", async () => {
  assert.deepEqual(problems, [], problems.join("\n"));
});

await browser.close();
server.kill();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll AI question checks passed");
process.exit(failed ? 1 : 0);
