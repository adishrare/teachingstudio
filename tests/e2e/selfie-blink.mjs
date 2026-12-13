/**
 * Real-browser test of blink detection, end to end: Chrome plays a video of a real face that blinks three times
 * (make it with tests/e2e/make-blink-video.py) as the fake camera, and the student registers their face. The page
 * must count two blinks and then capture the face. Runs on the production policy. Earlier: the face reader loads under
 * the same Content-Security-Policy the site is served with, using Chrome's fake camera. A fake camera shows no
 * face, so the page must reach "Place your face inside the oval." without any policy violation, with both the
 * 68-point reader and the MediaPipe face mesh (blink and head turn) loaded.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const PORT = 4198;
const BASE = `http://localhost:${PORT}`;
const SB = "https://mockproj.supabase.co";
const SITE = "/tmp/ts-selfie-site";
const VIDEO = process.env.BLINK_VIDEO ?? "/tmp/blinkvid/blink.y4m";
if (!fs.existsSync(VIDEO)) {
  console.log("SKIP: no blink video (run: python3 tests/e2e/make-blink-video.py /tmp/blinkvid)");
  process.exit(0);
}
const csp = JSON.parse(fs.readFileSync("vercel.json", "utf8")).headers[0].headers.find((h) => h.key === "Content-Security-Policy").value;

if (process.env.REBUILD || !fs.existsSync(`${SITE}/student/selfie`)) {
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
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome",
  headless: true,
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-video-capture=${VIDEO}`, "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const ID = "22222222-2222-4222-8222-222222222222";

try {
  const ctx = await browser.newContext({ viewport: { width: 420, height: 800 }, permissions: ["camera"] });
  const now = Math.floor(Date.now() / 1000);
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: ID, email: "riya@institute.edu.in", role: "authenticated", aud: "authenticated", exp: now + 3600, iat: now, session_id: "s" })}.sig`;
  const user = { id: ID, aud: "authenticated", role: "authenticated", email: "riya@institute.edu.in", user_metadata: {}, app_metadata: {} };
  const session = { access_token: jwt, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: "r", user };
  await ctx.addInitScript((s) => localStorage.setItem("sb-mockproj-auth-token", JSON.stringify(s)), session);
  await ctx.route(`${BASE}/**`, async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, headers: { ...res.headers(), "content-security-policy": csp } });
  });
  const page = await ctx.newPage();
  const problems = [];
  page.on("pageerror", (e) => problems.push(String(e)));
  let enrolled = false;
  await page.route(`${SB}/**`, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const send = (body) => route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (p === "/auth/v1/user") return send(user);
    if (p === "/rest/v1/profiles") return send({ email: "riya@institute.edu.in", full_name: "Riya Sen", role: "student" });
    if (p === "/rest/v1/rpc/face_my_status") return send({ enrolled });
    if (p === "/rest/v1/rpc/face_enrol") {
      enrolled = true;
      return send({ ok: true });
    }
    return send([]);
  });

  await page.goto(`${BASE}/student/selfie/`);
  await page.getByText("Before you register your face").waitFor({ timeout: 15000 });
  await page.getByLabel(/I agree to register/).check();
  await page.getByRole("button", { name: "Start" }).click();
  await page.getByText(/Blinks seen/).waitFor({ timeout: 90000 });
  const t0 = Date.now();
  const seen = [];
  const trace = [];
  const sample = setInterval(async () => {
    const f = await page.evaluate(() => window.__lastFace).catch(() => null);
    if (f) trace.push([Date.now() - t0, f.faces, f.eyeClosed === undefined ? "u" : f.eyeClosed === null ? "n" : Math.round(f.eyeClosed * 100), Math.round((f.widthRatio ?? 0) * 100)]);
  }, 50);
  const watch = setInterval(async () => {
    const t = await page.locator("text=/Blinks seen: \\d of \\d/").first().textContent().catch(() => null);
    const n = t ? Number(/Blinks seen: (\d)/.exec(t)?.[1]) : null;
    if (n !== null && seen[seen.length - 1]?.n !== n) seen.push({ n, ms: Date.now() - t0 });
  }, 100);
  // Two blinks in the video are enough; then the face is captured and saved.
  try {
    await page.getByText("Your face is registered.").first().waitFor({ timeout: 60000 });
  } catch (e) {
    clearInterval(watch);
    clearInterval(sample);
    console.log("blink progress so far:", JSON.stringify(seen));
    console.log("trace [ms, faces, eyeClosed%, width%]:", JSON.stringify(trace.slice(0, 120)));
    console.log("page says:", (await page.locator("main").innerText()).replace(/\n+/g, " | ").slice(0, 400));
    await page.screenshot({ path: "/tmp/blink-e2e-fail.png" });
    throw e;
  }
  clearInterval(watch);
  console.log("blink progress (count, ms after the camera opened):", JSON.stringify(seen));
  assert.ok(seen.some((x) => x.n === 2), "two blinks were counted");
  assert.deepEqual(problems, [], "no page errors: " + problems.join("\n"));
  console.log("PASS: a face that blinks is detected and registered (" + (Date.now() - t0) + " ms from the camera opening)");
} finally {
  await browser.close();
  server.kill();
}
