/**
 * Real-browser test of lecture recording and AI class notes (CA-19, CA-20, SM-19 to SM-31), on a copy of
 * the site pointed at a fake Supabase project whose tables, audio bucket and "class-notes" function are
 * answered here. Chrome's fake microphone supplies the audio, so recording, the level meter and part
 * uploads are real.
 *
 * Checks: microphones are listed (Bluetooth ones marked); a lecture records in parts that upload while
 * recording; it is transcribed part by part (a per-minute limit waits and continues); the transcript
 * can be corrected; the AI note is asked for with the chosen slides and instruction; the note shows
 * equations, callouts, a graph, a diagram, a slide page and source chips; it is approved and published
 * in Study Materials; the style card can be drafted and saved; an upload works; no CSP violations.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { openSection } from "./sidebar.mjs";

const PORT = 4196;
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
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome",
  headless: true,
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
});

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const USER_ID = "11111111-1111-4111-8111-111111111111";
const EMAIL = "susovan.mandal@institute.edu";
const COURSE = "22222222-2222-4222-8222-222222222222";
const T1 = "33333333-3333-4333-8333-333333333331";
const T2 = "33333333-3333-4333-8333-333333333332"; // a topic with no study material yet
const CO2 = "44444444-4444-4444-8444-444444444442";
const MAT = "3fa2c9d1-5555-4555-8555-555555555555";
const PDF = fs.readFileSync(new URL("../fixtures/syllabus-text.pdf", import.meta.url));
// The lecture's slides: page 2 has a stem plot (a picture) and a pole-zero diagram (drawn shapes).
const SLIDES = fs.readFileSync(new URL("../fixtures/z-slides-figures.pdf", import.meta.url));

const db = {
  academic_years: [{ id: "a1", teacher_id: USER_ID, label: "2026-2027", created_at: "2026-07-01" }],
  semesters: [{ id: "s1", academic_year_id: "a1", teacher_id: USER_ID, name: "Odd", commencement_date: "2026-07-15", duration_weeks: 16, status: "active", created_at: "2026-07-01" }],
  courses: [{ id: COURSE, semester_id: "s1", teacher_id: USER_ID, name: "Digital Signal Processing", code: "EC501", semester_number: 5, year_of_study: 3, course_type: "theory", weekly_schedule: [], theory_credits: 3, created_at: "2026-07-02" }],
  course_outcomes: [{ id: CO2, course_id: COURSE, code: "CO2", statement: "Apply the Z-transform to LTI systems", bloom_level: 3, target_level: 2 }],
  topics: [
    { id: T1, course_id: COURSE, module_name: "Module 1", title: "Z-transform and ROC", lecture_hours: 3, sort_order: 1, co_ids: [CO2] },
    { id: T2, course_id: COURSE, module_name: "Module 1", title: "Inverse Z-transform", lecture_hours: 2, sort_order: 2, co_ids: [CO2] },
  ],
  materials: [
    {
      id: MAT, course_id: COURSE, kind: "file", title: "Z slides", topic_ids: [T1], url: null, note_text: null,
      versions: [{ version: 1, storagePath: `${COURSE}/${MAT}/v1-z.pdf`, fileName: "z.pdf", mimeType: "application/pdf", size: SLIDES.length, uploadedAt: "2026-07-20", scanned: false, pageCount: 2 }],
      current_version: 1, visibility: "hidden", visible_from: null, allow_download: true, sort_order: 1, created_at: "2026-07-20",
    },
  ],
  material_texts: [{ material_id: MAT, version: 1, pages: ["Z-transform definition", "ROC of causal sequences: |z| > r"] }],
  lecture_recordings: [],
  lecture_segments: [],
  class_notes: [],
  teaching_styles: [],
};
const audio = new Map(); // storage path → bytes
const uploads = new Map(); // materials bucket: path → bytes
const removed = []; // app-storage paths removed (bucket/path)
// A fake Google: the teacher's Drive (drive.file: only files Wingfold Edu made)
const drive = { connected: false, folders: [], files: new Map(), shared: new Set(), trashed: new Set(), downloads: [], n: 0 };
const fnCalls = [];
let lastFigures = [];
const writes = [];
let rateLimitOnce = true;

const NOTE_TEXT = `# The Z-transform and its ROC
*2026-12-08 · EC501 · Topics: Z-transform and ROC · COs: CO2*

## After this lecture you should be able to
- Find the Z-transform of a right-sided sequence.

## Definition {src: m3fa2c-p1; 0:02}
The Z-transform of $x(n)$ is

$$
X(z) = \\sum_{n=-\\infty}^{\\infty} x(n) z^{-n}
$$

> [!emphasis]
> The ROC never contains a pole.

> [!ai]
> The geometric-series step was skipped in class: $\\sum a^n z^{-n} = \\frac{1}{1-az^{-1}}$ for $|z|>|a|$.

\`\`\`slide
{"page": "m3fa2c-p2", "caption": "The ROC of a causal sequence"}
\`\`\`

\`\`\`plot
{"title": "x(n) = 0.5^n u(n)", "x": {"label": "n", "min": -2, "max": 8}, "y": {"label": "x(n)"}, "curves": [{"expr": "0.5^x u(x)", "label": "0.5^n u(n)"}]}
\`\`\`

\`\`\`mermaid
flowchart LR
  A[x of n] --> B[Z-transform] --> C[X of z with ROC]
\`\`\`

\`\`\`figure
{"description": "Pole-zero plot with the ROC shaded outside |z| = 0.5", "source": "0:20"}
\`\`\`

## Summary
A right-sided sequence has its ROC outside the outermost pole.

## Practice questions
1. Find the ROC of $x(n) = 2^n u(n)$. **[CO2 · BL3]**
`;

const filters = (url) => {
  const out = [];
  for (const [k, v] of url.searchParams) if (v.startsWith("eq.")) out.push([k, v.slice(3)]);
  return out;
};
const match = (row, fs) => fs.every(([k, v]) => String(row[k]) === v);

const savedProfiles = [];
const page = await (async () => {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 1000 }, permissions: ["microphone"] });
  const p = await ctx.newPage();
  const now = Math.floor(Date.now() / 1000);
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER_ID, email: EMAIL, role: "authenticated", aud: "authenticated", exp: now + 3600, iat: now, amr: [{ method: "password", timestamp: now }], session_id: "s1" })}.sig`;
  const user = { id: USER_ID, aud: "authenticated", role: "authenticated", email: EMAIL, user_metadata: { password_set: true }, app_metadata: { provider: "email" } };
  // Google's consent page: the teacher allows access and Google returns to Wingfold Edu with a code.
  await ctx.route("https://accounts.google.com/**", (route) => {
    const u = new URL(route.request().url());
    assert.equal(u.searchParams.get("scope"), "https://www.googleapis.com/auth/drive.file");
    assert.equal(u.searchParams.get("client_id"), "cid.apps.googleusercontent.com");
    const back = `${u.searchParams.get("redirect_uri")}?code=code-123&state=${encodeURIComponent(u.searchParams.get("state"))}`;
    return route.fulfill({ status: 302, headers: { location: back } });
  });
  // Google Drive's API
  await ctx.route("https://www.googleapis.com/**", async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const cors = { "access-control-allow-origin": "*", "access-control-expose-headers": "Location" };
    const ok = (body, extra = {}) => route.fulfill({ status: 200, contentType: "application/json", headers: { ...cors, ...extra }, body: JSON.stringify(body) });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 200, headers: { ...cors, "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    const authed = req.headers()["authorization"] === "Bearer ya29.test";
    const m = u.pathname.match(/^\/(upload\/)?drive\/v3\/files(?:\/([^/]+))?(\/permissions|\/copy)?$/);
    if (!m) return route.fulfill({ status: 404, headers: cors, body: "" });
    const [, upload, id, sub] = m;
    if (!upload && !id && req.method() === "GET") {
      assert.ok(authed);
      const key = u.searchParams.get("q").match(/value='([^']+)'/)[1];
      const f = drive.folders.find((x) => x.key === key);
      return ok({ files: f ? [{ id: f.id }] : [] });
    }
    if (!upload && !id && req.method() === "POST") {
      const b = JSON.parse(req.postData());
      const f = { id: `fold-${++drive.n}`, key: b.appProperties.eduloom, name: b.name, parent: b.parents?.[0] ?? null };
      drive.folders.push(f);
      return ok({ id: f.id });
    }
    if (upload && req.method() === "POST") {
      assert.ok(authed);
      const meta = JSON.parse(req.postData());
      const uid = `u${++drive.n}`;
      drive.files.set(uid, { meta, bytes: null });
      return ok({}, { location: `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=${uid}` });
    }
    if (upload && req.method() === "PUT") {
      const uid = u.searchParams.get("upload_id");
      const f = drive.files.get(uid);
      drive.files.delete(uid);
      const fid = `drv-${++drive.n}`;
      drive.files.set(fid, { ...f, bytes: req.postDataBuffer() });
      return ok({ id: fid });
    }
    if (sub === "/permissions") {
      assert.deepEqual(JSON.parse(req.postData()), { role: "reader", type: "anyone", allowFileDiscovery: false });
      drive.shared.add(decodeURIComponent(id));
      return ok({ id: "perm" });
    }
    if (id && req.method() === "PATCH") {
      drive.trashed.add(decodeURIComponent(id));
      return ok({ id });
    }
    if (id && req.method() === "GET" && u.searchParams.get("alt") === "media") {
      const f = drive.files.get(decodeURIComponent(id));
      drive.downloads.push({ id: decodeURIComponent(id), authed, key: u.searchParams.get("key") });
      return f ? route.fulfill({ status: 200, headers: cors, contentType: "application/octet-stream", body: f.bytes }) : route.fulfill({ status: 404, headers: cors, body: "" });
    }
    return route.fulfill({ status: 400, headers: cors, body: "" });
  });

  await p.route(`${SB}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const hdr = { "access-control-allow-origin": "*", "access-control-expose-headers": "*" };
    const send = (body, status = 200) => route.fulfill({ status, contentType: "application/json", headers: hdr, body: JSON.stringify(body) });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 200, headers: { ...hdr, "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (url.pathname === "/auth/v1/user") return send(user);

    // Storage: the materials PDF and the lecture audio bucket
    if (url.pathname.startsWith("/storage/v1/object/")) {
      const rest = decodeURIComponent(url.pathname.slice("/storage/v1/object/".length));
      if ((rest === "materials" || rest === "lectures") && req.method() === "DELETE") {
        for (const pth of JSON.parse(req.postData()).prefixes) {
          removed.push(`${rest}/${pth}`);
          if (rest === "lectures") audio.delete(pth);
        }
        return send([]);
      }
      if (rest.startsWith("materials/")) {
        if (req.method() === "POST") {
          uploads.set(rest.slice("materials/".length), req.postDataBuffer());
          return send({ Key: rest });
        }
        const up = uploads.get(rest.slice("materials/".length));
        return route.fulfill({ status: 200, contentType: "application/pdf", headers: hdr, body: up ?? (rest.endsWith("-z.pdf") ? SLIDES : PDF) });
      }
      if (rest === "lectures" && req.method() === "DELETE") {
        for (const pth of JSON.parse(req.postData()).prefixes) audio.delete(pth);
        return send([]);
      }
      const pth = rest.replace(/^lectures\//, "");
      if (req.method() === "POST") {
        assert.ok(pth.startsWith(`${COURSE}/`), `audio path must start with the course id: ${pth}`);
        audio.set(pth, req.postDataBuffer());
        return send({ Key: `lectures/${pth}` });
      }
      const bytes = audio.get(pth);
      return bytes ? route.fulfill({ status: 200, contentType: "audio/webm", headers: hdr, body: bytes }) : send({ error: "not found" }, 400);
    }

    if (url.pathname === "/functions/v1/drive") {
      const body = JSON.parse(req.postData() ?? "{}");
      if (body.task === "status") return send({ ok: true, configured: true, connected: drive.connected, email: drive.connected ? "dt@gmail.com" : "", clientId: "cid.apps.googleusercontent.com", apiKey: "AIzaTEST" });
      if (body.task === "connect") {
        assert.equal(body.code, "code-123");
        assert.equal(body.redirectUri, `${BASE}/drive-callback/`);
        drive.connected = true;
        return send({ ok: true, email: "dt@gmail.com" });
      }
      if (body.task === "token") return drive.connected ? send({ ok: true, access_token: "ya29.test", expires_in: 3600 }) : send({ ok: false, error: "not_connected" }, 409);
      if (body.task === "disconnect") {
        drive.connected = false;
        return send({ ok: true });
      }
      return send({ ok: false, error: "bad_request" }, 400);
    }

    // The Edge Function
    if (url.pathname === "/functions/v1/class-notes") {
      const body = JSON.parse(req.postData() ?? "{}");
      fnCalls.push(body);
      assert.equal(req.headers()["authorization"], `Bearer ${jwt}`);
      if (body.task === "providers") return send({ ok: true, free: true, paid: true });
      if (body.task === "paid-chunk") {
        const o = Number(body.offset);
        return send({ ok: true, transcript: [{ s: o, e: o + Number(body.duration), t: `Paid piece at ${Math.round(o)} s.` }], language: "en-IN" });
      }
      if (body.task === "transcribe") {
        if (rateLimitOnce && body.idx === 1) {
          rateLimitOnce = false;
          return send({ ok: false, error: "rate_limited", retryAfter: 5, detail: "Groq Whisper 429" }, 429);
        }
        const seg = db.lecture_segments.find((s) => s.recording_id === body.recordingId && s.idx === body.idx);
        const o = Number(seg.offset_s);
        seg.transcript = [
          { s: o, e: o + 1.5, t: body.idx === 0 ? "Good morning. Today the zee transform." : "For a right-sided sequence the ROC is outside the pole." },
          { s: o + 1.5, e: o + 2.5, t: body.idx === 0 ? "This is important: the ROC never contains a pole." : "Remember this.", ...(body.idx === 1 ? { u: 1 } : {}) },
        ];
        seg.detected_language = "english";
        return send({ ok: true, cached: false, transcript: seg.transcript, usage: { calls: 1, input: 0, cached: 0, output: 0, audioSeconds: 4 } });
      }
      if (body.task === "note") {
        await new Promise((r) => setTimeout(r, 800));
        // As the function does: the AI names a figure of the page; its box is written into the note.
        // (A later note on the same slides keeps the figure's box, as a teacher's saved note would.)
        if (body.figures?.["m3fa2c-p2"]) lastFigures = body.figures["m3fa2c-p2"];
        const fig = lastFigures.find((f) => f.kind === "drawing");
        const NOTE = fig ? NOTE_TEXT.replace('{"page": "m3fa2c-p2", "caption": "The ROC of a causal sequence"}', JSON.stringify({ page: "m3fa2c-p2", figure: fig.n, caption: "The ROC of a causal sequence", box: fig.box })) : NOTE_TEXT;
        const row = {
          id: `99999999-9999-4999-8999-${body.recordingId.slice(-12)}`, course_id: COURSE, recording_id: body.recordingId, topic_ids: body.topicIds, material_ids: body.materialIds,
          instruction: body.instruction, draft_md: NOTE, approved_md: null, status: "draft", model: "gemini-flash-latest", material_item_id: null,
          created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
        };
        db.class_notes = [row, ...db.class_notes.filter((n) => n.id !== row.id)];
        return send({ ok: true, noteId: row.id, markdown: NOTE, warnings: [], namesRemoved: 0, model: "gemini-flash-latest", usage: { calls: 1, input: 9000, cached: 2048, output: 3000 } });
      }
      if (body.task === "style") return send({ ok: true, card: "Introducing a topic: starts with an everyday example, then the definition.", changes: [] });
      return send({ ok: false, error: "bad_request" }, 400);
    }

    if (url.pathname === "/rest/v1/profiles") {
      if (req.method() === "PATCH") savedProfiles.push(JSON.parse(req.postData() ?? "{}"));
      return send({
        id: USER_ID, email: EMAIL, full_name: "Dr. Susovan Mandal", role: "teacher",
        researcher_ids: { orcid: "0000-0002-1825-0097" },
        publications: [{ title: "Valley Hall edge states in photonic crystals", year: 2019, venue: "Optics Express" }],
      });
    }
    if (url.pathname === "/functions/v1/publications") {
      const body = JSON.parse(req.postData() ?? "{}");
      assert.deepEqual(body, { task: "orcid", orcid: "0000-0002-1825-0097" });
      return send({
        ok: true,
        works: [
          { title: "Sharp bends in valley photonic crystal waveguides", year: 2025, authors: "S. Mandal, A. Sen", venue: "Optics Letters", doi: "10.1364/ol.50.000123", type: "Journal article" },
          { title: "Bandgap tuning in metamaterials", year: 2022, authors: "S. Mandal", venue: "Proc. IEEE AEMC", type: "Conference paper" },
          { title: "Valley-Hall edge states in photonic crystals.", year: 2019, venue: "Optics Express", doi: "10.1364/oe.27.000001", type: "Journal article" },
        ],
      });
    }
    if (url.pathname.startsWith("/rest/v1/rpc/")) return send(null);
    if (url.pathname.startsWith("/rest/v1/")) {
      const table = url.pathname.slice("/rest/v1/".length);
      const single = (req.headers()["accept"] ?? "").includes("vnd.pgrst.object");
      const m = req.method();
      const fs_ = filters(url);
      const body = req.postData() ? JSON.parse(req.postData()) : null;
      const lectureTable = ["lecture_recordings", "lecture_segments", "class_notes", "teaching_styles"].includes(table);
      if (m !== "GET" && m !== "HEAD") writes.push({ table, method: m, body, filters: fs_ });
      if (!lectureTable) {
        if (m !== "GET" && m !== "HEAD") return route.fulfill({ status: 201, headers: { ...hdr, "content-type": "application/json" }, body: "[]" });
        return send(db[table] ?? []);
      }
      const rows = db[table];
      if (m === "GET") {
        let out = rows.filter((r) => match(r, fs_));
        if (table === "lecture_recordings") {
          out = out.map((r) => ({ ...r, lecture_segments: db.lecture_segments.filter((s) => s.recording_id === r.id) }));
          out.sort((a, b) => b.created_at.localeCompare(a.created_at));
        }
        return send(single ? out[0] : out);
      }
      if (m === "POST") {
        const list = Array.isArray(body) ? body : [body];
        const made = list.map((b) => {
          const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), lecture_date: "2026-12-08", topic_ids: [], language: "auto", source: "recorded", title: "", ...b };
          const key = table === "lecture_segments" ? (r) => r.recording_id === row.recording_id && r.idx === row.idx : table === "teaching_styles" ? (r) => r.teacher_id === row.teacher_id : (r) => r.id === row.id;
          const i = rows.findIndex(key);
          if (i >= 0) rows[i] = { ...rows[i], ...row };
          else rows.push(row);
          return row;
        });
        return send(single ? made[0] : made, 201);
      }
      if (m === "PATCH") {
        for (const r of rows) if (match(r, fs_)) Object.assign(r, body);
        return send([], 200);
      }
      if (m === "DELETE") {
        db[table] = rows.filter((r) => !match(r, fs_));
        if (table === "lecture_recordings") db.lecture_segments = db.lecture_segments.filter((s) => db.lecture_recordings.some((r) => r.id === s.recording_id));
        return send([], 200);
      }
    }
    return send({});
  });
  await p.goto(`${BASE}/login/`);
  await p.evaluate(
    ([key, session]) => {
      localStorage.setItem(key, JSON.stringify(session));
      sessionStorage.setItem("ts_test_segment_seconds", "2");
    },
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

console.log("Lecture recording and AI class notes, in Chrome (fake Supabase, fake microphone)");

await step("the microphones are listed; the lecture records in parts that upload while recording", async () => {
  await page.goto(`${BASE}/course/?id=${COURSE}`);
  await openSection(page, "Lectures and class notes");
  await page.getByRole("heading", { name: "Lectures and class notes" }).waitFor();
  await page.getByRole("button", { name: "Add a lecture" }).click();
  await page.getByLabel("Lecture title").fill("The Z-transform");
  await page.getByRole("checkbox", { name: "Z-transform and ROC" }).check();
  await page.getByRole("button", { name: "Find microphones" }).click();
  await page.waitForFunction(() => {
    const sel = [...document.querySelectorAll("label")].find((l) => l.textContent.startsWith("Microphone"))?.querySelector("select");
    return sel && sel.options.length > 1;
  }, null, { timeout: 10000 });
  const options = await page.getByLabel("Microphone").locator("option").allInnerTexts();
  assert.ok(options.length >= 2, `microphones: ${options}`);
  await page.getByRole("button", { name: "Start recording" }).click();
  await page.getByText("Recording", { exact: true }).waitFor();
  await page.getByRole("meter", { name: "Microphone level" }).waitFor();
  // Parts of 2 s (test setting): the first part is uploaded while recording goes on.
  await page.getByText(/Part 1: saved/).waitFor({ timeout: 15000 });
  await page.getByRole("button", { name: "Pause" }).click();
  await page.getByText("Paused", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Resume" }).click();
  await page.waitForTimeout(1500);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/lecture-recording.png` });
  await page.getByRole("button", { name: "End lecture" }).click();
  await page.getByText(/Lecture saved: \d+ parts?/).waitFor({ timeout: 15000 });
  const rec = db.lecture_recordings[0];
  assert.equal(rec.title, "The Z-transform");
  assert.deepEqual(rec.topic_ids, [T1]);
  const segs = db.lecture_segments.filter((s) => s.recording_id === rec.id).sort((a, b) => a.idx - b.idx);
  assert.ok(segs.length >= 2, `parts: ${segs.length}`);
  assert.equal(Number(segs[0].offset_s), 0);
  assert.ok(Number(segs[1].offset_s) >= 1.9, `part 2 starts at ${segs[1].offset_s}`);
  for (const s of segs) {
    assert.ok(audio.get(s.storage_path)?.length > 500, `audio stored for part ${s.idx}`);
    assert.match(s.mime, /^audio\/(webm|ogg|mp4)$/);
  }
});

await step("transcription runs in the background on cleaned audio, part by part; a per-minute limit waits and continues", async () => {
  await page.getByRole("button", { name: "Transcribe now" }).click();
  // The rate-limit wait is shown in the panel and in the indicator on every page.
  await page.getByText(/The AI allows only a few requests a minute\. Continuing in \d+ s/).first().waitFor({ timeout: 20000 });
  await page.getByRole("link", { name: /^AI working in the background/ }).waitFor();
  await page.getByText(/Transcribed\. Check the transcript/).waitFor({ timeout: 30000 });
  const t = fnCalls.filter((c) => c.task === "transcribe");
  assert.deepEqual(t.slice(0, 3).map((c) => c.idx), [0, 1, 1]);
  assert.equal(t[0].courseId, COURSE);
  // Each part was cleaned here, uploaded next to the original as MP3, sent, then removed.
  const rec = db.lecture_recordings[0];
  assert.equal(t[0].cleanPath, `${COURSE}/${rec.id}/clean-0.mp3`);
  assert.equal(t[1].cleanPath, `${COURSE}/${rec.id}/clean-1.mp3`);
  assert.equal([...audio.keys()].some((k) => k.includes("/clean-")), false, "cleaned copies are removed");
  // Free transcription never touches the paid service.
  assert.equal(fnCalls.some((c) => c.task === "paid-chunk"), false);
  await page.getByLabel("Transcript: ready").waitFor();
  await page.getByRole("status").filter({ hasText: "Transcript ready" }).getByRole("button", { name: "Dismiss" }).click();
});

await step("the transcript is corrected: a mis-heard term is replaced everywhere", async () => {
  await page.getByRole("button", { name: "Transcript", exact: true }).click();
  const area = page.getByLabel("Transcript text");
  assert.match(await area.inputValue(), /^\[0:00\] Good morning\. Today the zee transform\./);
  assert.match(await area.inputValue(), /\[\d:\d\d \?\] Remember this\./);
  await page.getByLabel("Mis-heard word").fill("zee transform");
  await page.getByLabel("Correct word").fill("Z-transform");
  await page.getByRole("button", { name: "Replace everywhere" }).click();
  await page.getByText("Replaced 1 time.").waitFor();
  await page.getByRole("button", { name: "Save transcript" }).click();
  await page.getByText(/Transcript saved\./).waitFor();
  const s0 = db.lecture_segments.find((s) => s.idx === 0);
  assert.equal(s0.transcript[0].t, "Good morning. Today the Z-transform.");
  assert.equal(s0.edited, true);
});

await step("the AI note is asked for with the lecture's slides and the teacher's instruction", async () => {
  await page.getByRole("button", { name: "Write class note" }).click();
  assert.equal(await page.getByRole("checkbox", { name: "Z slides" }).isChecked(), true);
  await page.getByLabel("Instruction (optional)").fill("Keep it to 3 pages");
  await page.getByRole("button", { name: "Write with AI" }).click();
  // The dialog closes at once; the teacher goes elsewhere while the note is written.
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await openSection(page, "Study materials");
  const done = page.getByRole("status").filter({ hasText: "Class note ready" });
  await done.waitFor({ timeout: 20000 });
  const { figures, ...n } = fnCalls.find((c) => c.task === "note");
  assert.deepEqual({ ...n }, { task: "note", courseId: COURSE, recordingId: db.lecture_recordings[0].id, materialIds: [MAT], topicIds: [T1], instruction: "Keep it to 3 pages" });
  // The figures on the slides were found in the browser: on page 2 the stem plot (a picture) and the
  // pole-zero diagram (drawn), with its labels and caption; page 1 has text only (its logo is too small).
  assert.deepEqual(Object.keys(figures), ["m3fa2c-p2"], JSON.stringify(figures));
  const p2 = figures["m3fa2c-p2"];
  assert.deepEqual(p2.map((f) => f.kind).sort(), ["drawing", "image"], JSON.stringify(p2));
  const pz = p2.find((f) => f.kind === "drawing");
  assert.match(pz.words, /Re\(z\)/);
  assert.match(pz.words, /Fig\. 1 ROC of a causal sequence/);
  assert.ok(pz.box[0] > 0.45 && pz.box[2] > 0.9 && pz.box[3] > 0.8, `pole-zero box ${pz.box}`);
  const stem = p2.find((f) => f.kind === "image");
  assert.ok(stem.box[0] < 0.1 && stem.box[2] < 0.5, `stem plot box ${stem.box}`);
  // Its topic already has study material, so no PDF is added.
  await page.waitForTimeout(500);
  assert.equal(uploads.size, 0);
  await done.getByRole("link", { name: "Open the lecture" }).click();
  await page.getByRole("heading", { name: "Lectures and class notes" }).waitFor();
  await page.getByRole("button", { name: "The Z-transform and its ROC" }).click();
  await page.getByRole("dialog", { name: /^Class note: The Z-transform and its ROC/ }).waitFor({ timeout: 15000 });
});

await step("the note shows equations, callouts, a graph, a diagram, a slide page, a placeholder and source chips", async () => {
  const preview = page.locator(".note-prose");
  await preview.locator(".katex-display").first().waitFor();
  assert.ok((await preview.locator(".katex").count()) >= 3);
  await preview.getByText("The teacher emphasised").waitFor();
  await preview.getByText("Added by AI: check this").waitFor();
  await preview.getByRole("img", { name: /x\(n\) = 0\.5\^n u\(n\)/ }).waitFor();
  await preview.locator(".note-diagram svg").first().waitFor({ timeout: 15000 });
  const labels = await preview.locator(".note-diagram svg").first().textContent();
  assert.match(labels, /x of n/);
  assert.match(labels, /X of z with ROC/);
  const roc = preview.getByRole("img", { name: "The ROC of a causal sequence" });
  await roc.waitFor({ timeout: 15000 });
  // Only the figure, cut out of the slide (a square diagram, not a 16:9 slide), sharp enough for print.
  const size = await roc.evaluate((i) => (i.complete ? { w: i.naturalWidth, h: i.naturalHeight } : null));
  assert.ok(size && size.w >= 1200 && size.w / size.h < 1.4, `figure size ${JSON.stringify(size)}`);
  // Book layout: numbered sections, equations and figures.
  await preview.locator(".note-secno", { hasText: /^1$/ }).first().waitFor();
  await preview.locator(".note-eqno", { hasText: "(1.1)" }).waitFor();
  await preview.locator(".note-figlabel", { hasText: "Figure 1.1" }).waitFor();
  await preview.locator(".note-figlabel", { hasText: "Figure 1.2" }).waitFor();
  await preview.locator(".note-h-outcomes").waitFor();
  await preview.getByText("Figure to add").waitFor();
  await preview.getByRole("button", { name: "▶ 0:02" }).waitFor();
  await preview.getByText("Slide 1").waitFor();
  await page.getByText(/check 1 “Added by AI” box, 0 unclear passages and 1 figure to add/).waitFor();
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/lecture-note.png` });
    await page.getByRole("tab", { name: "Preview" }).click();
    await preview.getByRole("img", { name: /x\(n\) = 0\.5\^n u\(n\)/ }).scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/lecture-figures.png` });
    await page.getByRole("tab", { name: "Side by side" }).click();
  }
  // A time chip plays the lecture from that moment.
  await preview.getByRole("button", { name: "▶ 0:02" }).click();
  await page.waitForFunction(() => {
    const a = document.querySelector("audio");
    return a && a.src.startsWith("blob:");
  });
});

await step("each slide figure shows its source; the teacher rewords, changes or removes it", async () => {
  const preview = page.locator(".note-prose");
  await preview.locator(".note-source", { hasText: /^Source: .+, slide 2$/ }).waitFor();
  const area = page.getByLabel("Note text (Markdown)");
  const before = await area.inputValue();
  const labelsBefore = await preview.locator(".note-figlabel").count();
  await page.getByRole("button", { name: /Figures from your slides \(1\)/ }).click();
  const caption = page.getByLabel("Caption");
  await caption.fill("The region of convergence of a causal sequence");
  await caption.blur();
  await preview.getByText("The region of convergence of a causal sequence").waitFor();
  assert.match(await area.inputValue(), /"caption":"The region of convergence of a causal sequence"/);
  // Choosing "Whole slide" shows the page; the figure's box is dropped from the note.
  const pick = page.getByLabel("Figure shown");
  await pick.waitFor();
  await page.waitForFunction(() => !document.querySelector("select[disabled]"));
  await pick.selectOption("page");
  assert.doesNotMatch(await area.inputValue(), /"box"/);
  await page.getByRole("button", { name: "Remove" }).click();
  await page.getByRole("button", { name: /Figures from your slides/ }).waitFor({ state: "detached" });
  assert.doesNotMatch(await area.inputValue(), /```slide/);
  // The other figures are renumbered: one label fewer.
  await page.waitForFunction((n) => document.querySelectorAll(".note-prose .note-figlabel").length === n, labelsBefore - 1);
  // Put the note back as it was for the steps that follow.
  await area.fill(before);
  await page.waitForFunction((n) => document.querySelectorAll(".note-prose .note-figlabel").length === n, labelsBefore);
});

await step("the teacher edits, approves and publishes the note to Study Materials", async () => {
  const area = page.getByLabel("Note text (Markdown)");
  await area.fill((await area.inputValue()).replace("The ROC never contains a pole.", "Remember: the ROC never contains a pole."));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("Saved.", { exact: true }).waitFor();
  assert.match(db.class_notes[0].approved_md, /Remember: the ROC never contains a pole\./);
  assert.match(db.class_notes[0].draft_md, /> The ROC never contains a pole\./); // the AI draft is kept (SM-30)
  await page.getByRole("button", { name: "Approve and publish" }).click();
  await page.getByText(/Approved and published in Study Materials/).waitFor();
  assert.equal(db.class_notes[0].status, "approved");
  await page.waitForTimeout(1500);
  const mat = writes.filter((w) => w.table === "materials" && w.method === "POST").flatMap((w) => (Array.isArray(w.body) ? w.body : [w.body])).find((m) => m.kind === "note");
  assert.ok(mat, "a note material was written");
  assert.equal(mat.title, "Class note: The Z-transform and its ROC");
  assert.equal(mat.visibility, "visible");
  assert.deepEqual(mat.topic_ids, [T1]);
  assert.ok(mat.note_text.startsWith("<!-- eduloom:class-note -->\n# The Z-transform"));
  assert.equal(db.class_notes[0].material_item_id, mat.id);
  await page.getByRole("button", { name: "Close" }).first().click();
  await openSection(page, "Study materials");
  await page.getByText("Class note: The Z-transform and its ROC").first().waitFor();
});

await step("the style card is drafted from the lectures and saved", async () => {
  await openSection(page, "Lectures and class notes");
  await page.getByRole("button", { name: "My teaching style" }).click();
  await page.getByRole("button", { name: "Draft it from my lectures" }).click();
  await page.getByText("Proposed style card").waitFor();
  await page.getByRole("button", { name: "Use this" }).click();
  assert.match(await page.getByLabel("Style card").inputValue(), /starts with an everyday example/);
  await page.getByLabel("Depth").selectOption("detailed");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("Saved. Every new note will follow it.").waitFor();
  const st = db.teaching_styles[0];
  assert.equal(st.teacher_id, USER_ID);
  assert.match(st.card, /everyday example/);
  assert.equal(st.prefs.depth, "detailed");
  await page.getByRole("button", { name: "Close", exact: true }).last().click();
});

await step("a recording from another device is uploaded as a lecture", async () => {
  await page.getByRole("button", { name: "Add a lecture" }).click();
  await page.getByRole("tab", { name: "Upload a recording" }).click();
  await page.getByLabel("Lecture title").fill("Uploaded lecture");
  // A one-second WAV file stands in for a phone recording.
  const wav = Buffer.alloc(44 + 16000 * 2);
  wav.write("RIFF", 0); wav.writeUInt32LE(36 + 32000, 4); wav.write("WAVE", 8); wav.write("fmt ", 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(32000, 40);
  await page.getByLabel("Recording file").setInputFiles({ name: "lecture.wav", mimeType: "audio/wav", buffer: wav });
  await page.getByText(/Lecture saved: 1 part/).waitFor({ timeout: 15000 });
  const rec = db.lecture_recordings.find((r) => r.title === "Uploaded lecture");
  assert.equal(rec.source, "uploaded");
  const seg = db.lecture_segments.find((s) => s.recording_id === rec.id);
  assert.equal(seg.mime, "audio/wav");
  assert.ok(Math.abs(Number(seg.duration_s) - 1) < 0.1, `duration ${seg.duration_s}`);
  await page.getByRole("button", { name: "Later" }).click();
});

await step("a note on a topic with no study material is added there as a hidden PDF", async () => {
  // The uploaded lecture, on the topic "Inverse Z-transform", which has no material yet
  const rec = db.lecture_recordings.find((r) => r.title === "Uploaded lecture");
  rec.topic_ids = [T2];
  await openSection(page, "Study materials");
  await openSection(page, "Lectures and class notes");
  const card = page.getByRole("listitem").filter({ hasText: "Uploaded lecture" });
  await card.getByRole("button", { name: "Write class note" }).click();
  await page.getByRole("button", { name: "Transcribe and write with AI" }).click();
  const done = page.getByRole("status").filter({ hasText: "Class note ready" });
  await done.waitFor({ timeout: 30000 });
  await done.getByText(/Added to Study Materials as a PDF, hidden from students/).waitFor();
  const [path, bytes] = [...uploads.entries()][0];
  assert.match(path, new RegExp(`^${COURSE}/`));
  assert.equal(bytes.slice(0, 5).toString(), "%PDF-");
  await page.waitForTimeout(1500);
  const mat = writes.filter((w) => w.table === "materials" && w.method === "POST").flatMap((w) => (Array.isArray(w.body) ? w.body : [w.body])).find((m) => m.kind === "file" && m.topic_ids?.includes(T2));
  assert.ok(mat, "a PDF material was written");
  assert.deepEqual(mat.topic_ids, [T2]);
  assert.equal(mat.visibility, "hidden");
  assert.match(mat.title, /^Class note: /);
  assert.match(mat.versions[0].fileName, /\(99999999\)\.pdf$/);
  assert.equal(mat.versions[0].mimeType, "application/pdf");
  if (SHOTS) fs.writeFileSync(`${SHOTS}/class-note.pdf`, bytes);
  await done.getByRole("button", { name: "Dismiss" }).click();
});

await step("paid transcription runs only when chosen, in pieces of at most 28 s", async () => {
  const card = page.getByRole("listitem").filter({ hasText: "Uploaded lecture" });
  await page.getByText(/Paid transcription: set up, used only when you choose it/).waitFor();
  assert.equal(fnCalls.some((c) => c.task === "paid-chunk"), false);
  await card.getByRole("button", { name: "Transcribe again (paid)" }).click();
  await page.getByText(/Transcribed\. Check the transcript/).first().waitFor({ timeout: 30000 });
  const pieces = fnCalls.filter((c) => c.task === "paid-chunk");
  assert.ok(pieces.length >= 1);
  for (const c of pieces) {
    assert.ok(c.duration > 0 && c.duration <= 28.001, `piece of ${c.duration} s`);
    assert.ok(Buffer.from(c.audio, "base64").length > 100, "audio sent");
  }
  const rec = db.lecture_recordings.find((r) => r.title === "Uploaded lecture");
  const seg = db.lecture_segments.find((s) => s.recording_id === rec.id);
  assert.match(seg.transcript[0].t, /^Paid piece at 0 s\.$/);
  assert.equal(seg.edited, false);
  await page.getByRole("status").filter({ hasText: "Transcript ready" }).getByRole("button", { name: "Dismiss" }).click();
});

await step("a long recording over 24 MB is compressed here to MP3 in 10-minute parts", async () => {
  await page.getByRole("button", { name: "Add a lecture" }).click();
  await page.getByRole("tab", { name: "Upload a recording" }).click();
  await page.getByLabel("Lecture title").fill("Long lecture");
  // 13.5 minutes of a 440 Hz tone, 16 kHz mono 16-bit WAV: 25.9 MB, over Groq's limit.
  const seconds = 810;
  const n = 16000 * seconds;
  const wav = Buffer.alloc(44 + n * 2);
  wav.write("RIFF", 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write("WAVE", 8); wav.write("fmt ", 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / 16000)), 44 + i * 2);
  assert.ok(wav.length > 24 * 1024 * 1024);
  await page.getByLabel("Recording file").setInputFiles({ name: "long.wav", mimeType: "audio/wav", buffer: wav });
  await page.getByText(/Compressing part \d of 2/).first().waitFor({ timeout: 30000 });
  await page.getByText(/Lecture saved: 2 parts/).waitFor({ timeout: 120000 });
  const rec = db.lecture_recordings.find((r) => r.title === "Long lecture");
  const segs = db.lecture_segments.filter((s) => s.recording_id === rec.id).sort((a, b) => a.idx - b.idx);
  assert.deepEqual(segs.map((x) => [x.mime, Number(x.offset_s), Math.round(Number(x.duration_s))]), [["audio/mpeg", 0, 600], ["audio/mpeg", 600, 210]]);
  for (const x of segs) {
    const bytes = audio.get(x.storage_path);
    assert.ok(bytes.length < 3 * 1024 * 1024, `part ${x.idx} is ${bytes.length} bytes`);
    assert.ok(bytes[0] === 0xff || bytes.slice(0, 3).toString() === "ID3", "an MP3 frame");
  }
  await page.getByRole("button", { name: "Later" }).click();
});

await step("deleting a lecture needs the two-step confirmation and removes its audio", async () => {
  const rec = db.lecture_recordings.find((r) => r.title === "Uploaded lecture");
  const pth = db.lecture_segments.find((s) => s.recording_id === rec.id).storage_path;
  const card = page.getByRole("listitem").filter({ hasText: "Uploaded lecture" });
  await card.getByRole("button", { name: "Delete", exact: true }).first().click();
  await page.getByRole("button", { name: "OK, Continue" }).click();
  const code = (await page.getByRole("dialog").innerText()).match(/DEL-[A-Z0-9]+-[A-Z0-9]{4}/)[0];
  await page.getByRole("textbox").last().fill(code);
  await page.getByRole("button", { name: "Delete" }).last().click();
  await page.waitForFunction(() => !document.body.innerText.includes("Uploaded lecture"));
  assert.equal(db.lecture_recordings.some((r) => r.title === "Uploaded lecture"), false);
  assert.equal(audio.has(pth), false);
});

await step("a class taught from the app: Start presentation starts it, slides are timed, End class ends it", async () => {
  await openSection(page, "Study materials");
  await page.getByRole("button", { name: "Start presentation: Z slides" }).click();
  const setup = page.getByRole("dialog", { name: "Start presentation" });
  if (SHOTS) await setup.getByRole("button", { name: "Start presentation" }).waitFor().then(() => page.screenshot({ path: `${SHOTS}/class-start.png` }));
  assert.equal(await setup.getByRole("checkbox", { name: "Z-transform and ROC" }).isChecked(), true); // the file's topic
  assert.equal(await setup.getByRole("checkbox", { name: /Record the lecture audio/ }).isChecked(), true);
  const before = db.lecture_recordings.length;
  const today = await page.evaluate(() => new Date().toLocaleDateString("en-CA"));
  await setup.getByRole("button", { name: "Start presentation" }).click();
  const show = page.getByRole("dialog", { name: "Presenting Z slides" });
  await show.getByRole("img", { name: "Slide 1 of 2" }).waitFor({ timeout: 15000 });
  await page.waitForFunction(() => document.querySelector("canvas[data-page='1']")?.width > 300);
  assert.equal(db.lecture_recordings.length, before + 1); // the recording started with the class
  await page.waitForTimeout(2600); // slide 1 is taught, not flipped past
  await page.keyboard.press("ArrowRight"); // a presentation clicker sends the same key
  await show.getByRole("img", { name: "Slide 2 of 2" }).waitFor();
  await page.waitForFunction(() => document.querySelector("canvas[data-page='2']"));
  await page.keyboard.press("b");
  await show.getByLabel("Blackboard").waitFor();
  await page.keyboard.press("b"); // the same key brings the slide back, without moving
  await show.getByLabel("Blackboard").waitFor({ state: "detached" });
  await show.getByRole("img", { name: "Slide 2 of 2" }).waitFor();
  await page.keyboard.press("l");
  await page.mouse.move(400, 300);
  await show.getByRole("button", { name: /Laser/ }).waitFor();
  assert.equal(await show.getByRole("button", { name: /Laser/ }).getAttribute("aria-pressed"), "true");
  await page.keyboard.press("l"); // laser off
  // Boards and pens: choose a board, write with a coloured pen, undo, keep the writing, go back to the slides.
  await page.mouse.move(600, 700);
  await show.getByRole("button", { name: /Board/ }).click();
  await page.getByRole("menuitemradio", { name: "Green board" }).click();
  await show.getByLabel("Green board").waitFor();
  const pens = show.getByRole("toolbar", { name: "Pens" });
  await pens.getByRole("button", { name: "Yellow pen" }).click();
  const inkCanvas = show.locator("canvas[data-sketch='board:green']");
  const inkPixels = () => inkCanvas.evaluate((c) => {
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
    return n;
  });
  const inkColour = () => inkCanvas.evaluate((c) => {
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 200) return [d[i - 3], d[i - 2], d[i - 1]];
    return null;
  });
  assert.equal(await inkPixels(), 0, "the board starts empty");
  await page.mouse.move(300, 300);
  await page.mouse.down();
  await page.mouse.move(520, 380, { steps: 8 });
  await page.mouse.up();
  assert.ok((await inkPixels()) > 200, "the pen wrote on the board");
  const [r, g, b] = await inkColour();
  assert.ok(r > 200 && g > 180 && b < 100, `yellow ink, got ${r},${g},${b}`);
  await pens.getByRole("button", { name: "Undo" }).click();
  assert.equal(await inkPixels(), 0, "undo took the line away");
  await page.mouse.move(300, 300);
  await page.mouse.down();
  await page.mouse.move(520, 380, { steps: 8 });
  await page.mouse.up();
  await pens.getByRole("button", { name: "Red pen" }).click();
  await page.mouse.move(300, 450);
  await page.mouse.down();
  await page.mouse.move(520, 450, { steps: 5 });
  await page.mouse.up();
  const written = await inkPixels();
  assert.equal(await show.getByRole("img", { name: "Slide 2 of 2" }).count(), 1, "writing never moves to the next slide");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/presenter-board.png` });
  await pens.getByRole("button", { name: "Slides" }).click();
  await show.getByLabel("Green board").waitFor({ state: "detached" });
  await show.getByRole("img", { name: "Slide 2 of 2" }).waitFor();
  await page.mouse.move(600, 700);
  await show.getByRole("button", { name: /Board/ }).click();
  await page.getByRole("menuitemradio", { name: "Green board" }).click();
  const kept = await inkPixels();
  assert.ok(Math.abs(kept - written) < written * 0.03, `the board kept its writing (${kept} vs ${written})`);
  await pens.getByRole("button", { name: "Clear" }).click();
  assert.equal(await inkPixels(), 0, "clear wipes the board");
  await pens.getByRole("button", { name: "Slides" }).click();
  // A pen on the slide itself: writing does not turn the page.
  await page.keyboard.press("d");
  const slideInk = show.locator("canvas[data-sketch='slide:2']");
  await page.mouse.move(400, 300);
  await page.mouse.down();
  await page.mouse.move(600, 350, { steps: 5 });
  await page.mouse.up();
  assert.ok(await slideInk.evaluate((c) => c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v)), "the pen wrote on the slide");
  await show.getByRole("img", { name: "Slide 2 of 2" }).waitFor();
  await page.keyboard.press("d");
  await page.waitForTimeout(2500); // a recording part (2 s in tests) is uploaded during the class
  await page.mouse.move(420, 320);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/presenter.png` });
  await show.getByRole("button", { name: "End class" }).click();
  await page.getByRole("alertdialog", { name: "End the class?" }).getByRole("button", { name: "End class" }).click();
  const ended = page.getByRole("region", { name: "Class ended" });
  await ended.waitFor({ timeout: 20000 });
  await ended.getByText(/2 slides shown/).waitFor();
  await ended.getByText(/Marked as covered on .*: Z-transform and ROC/).waitFor();
  await ended.getByText(/Recording saved: \d+ parts?/).waitFor();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/class-ended.png` });
  const rec = db.lecture_recordings[db.lecture_recordings.length - 1];
  assert.equal(rec.material_id, MAT);
  assert.ok(rec.started_at && rec.ended_at, "start and end of the class kept");
  assert.deepEqual(rec.slide_log.map((m) => m.page), [1, 2]);
  assert.equal(rec.slide_log[0].t, 0);
  assert.ok(rec.slide_log[1].t >= 2, `slide 2 at ${rec.slide_log[1].t} s`);
  assert.ok(db.lecture_segments.some((x) => x.recording_id === rec.id), "audio parts uploaded");
  // The lesson plan: the topic is covered on the class's date.
  await page.waitForTimeout(1500);
  const topicWrite = writes.filter((w) => w.table === "topics" && w.method !== "DELETE").flatMap((w) => (Array.isArray(w.body) ? w.body : [w.body])).find((t) => t?.id === T1 && t.actual_date === today);
  assert.ok(topicWrite, `the topic was marked as covered on ${today}`);
  // The note can be written at once; the presented slides are among its sources.
  const calls = fnCalls.length;
  await ended.getByRole("button", { name: "Write the class note now" }).click();
  await page.getByRole("status").filter({ hasText: "Class note ready" }).last().waitFor({ timeout: 30000 });
  const req = fnCalls.slice(calls).find((c) => c.task === "note");
  assert.equal(req.recordingId, rec.id);
  assert.ok(req.materialIds.includes(MAT));
  assert.ok(req.figures["m3fa2c-p2"]?.length >= 2, "figures of the presented slides found");
});

await step("Google Drive: connect the teacher's own Drive, move existing files, new recordings go there", async () => {
  await page.goto(`${BASE}/profile/`);
  await page.getByRole("heading", { name: /Google Drive storage/ }).waitFor();
  await page.getByRole("button", { name: "Connect Google Drive" }).click();
  await page.getByText(/Connected as dt@gmail\.com/).waitFor({ timeout: 15000 });

  // Move: the study material (shared by link) and every lecture part (never shared)
  const oldAudio = db.lecture_segments.map((x) => x.storage_path);
  await page.getByRole("button", { name: /^Move my files to Drive/ }).click();
  await page.getByText(/^Moved \d+ files? to your Drive\./).waitFor({ timeout: 60000 });
  const byName = (n) => [...drive.files.values()].find((f) => f.meta.name === n);
  const fileId = (n) => [...drive.files.entries()].find(([, f]) => f.meta.name === n)?.[0];
  assert.ok(byName("z.pdf"), "the PDF slides were copied to Drive");
  assert.equal(byName("z.pdf").bytes.slice(0, 5).toString(), "%PDF-");
  assert.ok(drive.shared.has(fileId("z.pdf")), "study materials are shared by link");
  // Folders: Wingfold Edu / EC501 Digital Signal Processing / Study materials | Lecture audio
  const folder = (key) => drive.folders.find((f) => f.key === key);
  assert.equal(folder("root").name, "Wingfold Edu");
  assert.equal(folder(`course:${COURSE}`).name, "EC501 Digital Signal Processing");
  assert.equal(folder(`course:${COURSE}`).parent, folder("root").id);
  assert.equal(byName("z.pdf").meta.parents[0], folder(`course:${COURSE}:materials`).id);
  // Lecture audio: in Drive, never shared, and the lecture now points there
  for (const sgm of db.lecture_segments) assert.match(sgm.storage_path, /^gdrive:drv-/);
  const audioIds = db.lecture_segments.map((x) => x.storage_path.slice(7));
  for (const id of audioIds) {
    assert.equal(drive.shared.has(id), false, "lecture audio is not shared");
    assert.equal(drive.files.get(id).meta.parents[0], folder(`course:${COURSE}:audio`).id);
  }
  // The new material path was saved, and only then were the old copies removed
  await page.waitForTimeout(1200);
  const matWrites = writes.filter((w) => w.table === "materials" && (w.method === "POST" || w.method === "PATCH")).flatMap((w) => (Array.isArray(w.body) ? w.body : [w.body]));
  assert.ok(matWrites.some((mm) => mm.id === MAT && mm.versions?.[0]?.storagePath === `gdrive:${fileId("z.pdf")}`), "the material now points to Drive");
  assert.ok(removed.includes(`materials/${COURSE}/${MAT}/v1-z.pdf`), "old material copy removed");
  for (const pth of oldAudio.filter(Boolean)) assert.ok(removed.includes(`lectures/${pth}`), `old audio removed: ${pth}`);

  // Running it again finds nothing left to move
  await page.getByRole("button", { name: /^Move my files to Drive/ }).click();
  await page.getByText("Everything is already in your Drive.").waitFor({ timeout: 30000 });

  // A lecture recording plays from Drive with the teacher's token
  await page.goto(`${BASE}/course/?id=${COURSE}&section=lectures`);
  await page.getByText(/New recordings are saved in your Google Drive/).waitFor();
  const card = page.getByRole("listitem").filter({ hasText: "Long lecture" });
  await card.getByRole("button", { name: "Listen" }).click();
  await page.locator("audio").first().waitFor({ state: "attached" });
  await page.evaluate(() => document.querySelector("audio").dispatchEvent(new Event("play")));
  await page.waitForFunction(() => document.querySelector("audio")?.src?.startsWith("blob:"), null, { timeout: 15000 });
  assert.ok(drive.downloads.some((d) => audioIds.includes(d.id) && d.authed), "audio read from Drive with the teacher's token");

  // A new upload goes straight to Drive
  await page.getByRole("button", { name: "Add a lecture" }).click();
  await page.getByRole("tab", { name: "Upload a recording" }).click();
  await page.getByLabel("Lecture title").fill("Drive lecture");
  const wav = Buffer.alloc(44 + 16000 * 2);
  wav.write("RIFF", 0); wav.writeUInt32LE(36 + 32000, 4); wav.write("WAVE", 8); wav.write("fmt ", 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(32000, 40);
  await page.getByLabel("Recording file").setInputFiles({ name: "drive.wav", mimeType: "audio/wav", buffer: wav });
  await page.getByText(/Lecture saved: 1 part/).waitFor({ timeout: 15000 });
  const rec = db.lecture_recordings.find((r) => r.title === "Drive lecture");
  const seg = db.lecture_segments.find((x) => x.recording_id === rec.id);
  assert.match(seg.storage_path, /^gdrive:drv-/);
  assert.equal(drive.shared.has(seg.storage_path.slice(7)), false);
  assert.match(drive.files.get(seg.storage_path.slice(7)).meta.name, /Drive lecture - part 1\.wav$/);
  await page.getByRole("button", { name: "Later" }).click();
});

await step("ORCID: works on the teacher's record are offered, the listed one is marked, the ticked ones are added and saved", async () => {
  await page.goto(`${BASE}/profile/`);
  await page.getByText("List of Publications (1)").waitFor();
  await page.getByRole("button", { name: "Import from ORCID" }).click();
  const box = page.getByRole("group", { name: "Works on your ORCID record" });
  await box.getByText("Found 3 works on your ORCID record; 2 are not in your list yet.").waitFor();
  await box.getByText("(already in your list)").waitFor();
  const listed = box.getByRole("checkbox", { name: /Valley-Hall edge states/ });
  assert.equal(await listed.isDisabled(), true);
  await box.getByRole("checkbox", { name: /Bandgap tuning/ }).uncheck();
  if (SHOTS) await box.screenshot({ path: `${SHOTS}/orcid-import.png` });
  await box.getByRole("button", { name: "Add 1 publication" }).click();
  await page.getByText("Added 1 publication. Click Save Profile to keep them.").waitFor();
  await page.getByText("List of Publications (2)").waitFor();
  await page.getByRole("button", { name: "Save Profile" }).first().click();
  for (let i = 0; i < 50 && !savedProfiles.some((r) => (r.publications ?? []).length === 2); i++) await page.waitForTimeout(100);
  const saved = savedProfiles.find((r) => (r.publications ?? []).length === 2);
  assert.ok(saved, "the profile was saved with 2 publications");
  assert.deepEqual(saved.publications[0], { title: "Sharp bends in valley photonic crystal waveguides", year: 2025, authors: "S. Mandal, A. Sen", venue: "Optics Letters", doi: "10.1364/ol.50.000123", type: "Journal article" });
});

await step("no security-policy violations or page errors", async () => {
  assert.deepEqual(problems, [], problems.join("\n"));
});

await browser.close();
server.kill();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll lecture and class note checks passed");
process.exit(failed ? 1 : 0);
