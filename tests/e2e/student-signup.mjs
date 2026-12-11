/**
 * Real-browser test: a student registers with both roll numbers, gets a polite message when they do
 * not match, follows the mailed link, receives a 6-digit code and signs in. The live-site code needs
 * Supabase, so this uses a copy of the site pointed at a fake project and answers its requests.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const PORT = 4197;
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

async function newPage(handle) {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 800 } });
  const page = await ctx.newPage();
  const seen = { functions: [], otp: [], verify: [] };
  await page.route(`${SB}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const send = (body, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (url.pathname === "/functions/v1/student-access") {
      const body = JSON.parse(req.postData() ?? "{}");
      seen.functions.push(body);
      return send(handle(body));
    }
    if (url.pathname === "/auth/v1/otp") {
      seen.otp.push(JSON.parse(req.postData() ?? "{}"));
      return send({});
    }
    if (url.pathname === "/auth/v1/verify") {
      const body = JSON.parse(req.postData() ?? "{}");
      seen.verify.push(body);
      const now = Math.floor(Date.now() / 1000);
      const id = "22222222-2222-4222-8222-222222222222";
      const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: id, email: body.email, role: "authenticated", aud: "authenticated", exp: now + 3600, iat: now, amr: [{ method: "otp", timestamp: now }], session_id: "s" })}.sig`;
      const user = { id, aud: "authenticated", role: "authenticated", email: body.email, user_metadata: {}, app_metadata: {} };
      return send({ access_token: jwt, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: "r", user });
    }
    if (url.pathname === "/auth/v1/user") return send({ id: "22222222-2222-4222-8222-222222222222", email: "riya@institute.edu.in", role: "authenticated", user_metadata: {}, app_metadata: {} });
    if (url.pathname === "/rest/v1/profiles") return send({ email: "riya@institute.edu.in", full_name: "Riya Sen", role: "student" });
    if (url.pathname.startsWith("/rest/v1/rpc/")) return send(null);
    if (url.pathname.startsWith("/rest/v1/")) return send([]);
    return send({});
  });
  return { page, seen };
}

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

console.log("Student registration, in Chrome");

await step("the sign-in page points new students to registration", async () => {
  const { page } = await newPage(() => ({}));
  await page.goto(`${BASE}/login/`);
  await page.getByRole("link", { name: "Register with your roll numbers" }).click();
  await page.waitForURL(/student-signup/);
});

await step("wrong roll numbers get a polite message; a different email shows the masked one on record; a match says the link was sent", async () => {
  let n = 0;
  const { page, seen } = await newPage(() => {
    n++;
    if (n === 1) return { ok: false, reason: "not_found", message: "We could not find these roll numbers. Please check both numbers and try again." };
    if (n === 2) return { ok: false, reason: "email_mismatch", message: "That is not the email your institute has for you.", hint: "r***@institute.edu.in" };
    return { ok: true, sentTo: "r***@institute.edu.in" };
  });
  await page.goto(`${BASE}/student-signup/`);
  await page.getByLabel("College (institute) roll number").fill("HIT21ECE9999");
  await page.getByLabel("University roll number").fill("211234567890");
  await page.getByLabel("Email", { exact: true }).fill("riya@gmail.com");
  await page.getByRole("button", { name: "Send me the link" }).click();
  await page.getByRole("alert").getByText(/could not find these roll numbers/).waitFor();
  await page.getByRole("button", { name: "Send me the link" }).click();
  await page.getByRole("alert").getByText("The email on record looks like r***@institute.edu.in.").waitFor();
  await page.getByRole("button", { name: "Send me the link" }).click();
  await page.getByRole("status").getByText(/We have sent a link to r\*\*\*@institute.edu.in/).waitFor();
  assert.deepEqual(seen.functions[0], { action: "start", instituteRollNo: "HIT21ECE9999", universityRollNo: "211234567890", email: "riya@gmail.com" });
});

await step("the mailed link confirms the email, asks for a code, and the code signs the student in", async () => {
  const token = "A".repeat(43);
  const { page, seen } = await newPage((b) => (b.action === "verify" && b.token === token ? { ok: true, email: "riya@institute.edu.in" } : { ok: false, message: "bad" }));
  await page.goto(`${BASE}/student-verify/?token=${token}`);
  await page.getByText(/Your email is confirmed/).waitFor();
  assert.equal(seen.otp[0].email, "riya@institute.edu.in");
  assert.equal(seen.otp[0].create_user, false);
  await page.getByLabel("6-digit code").fill("123456");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/student\/?$/);
  await page.getByText("You are not enrolled in any course yet.").waitFor();
  assert.deepEqual([seen.verify[0].email, seen.verify[0].token, seen.verify[0].type], ["riya@institute.edu.in", "123456", "email"]);
});

await step("a used or expired link says so and offers to register again", async () => {
  const { page } = await newPage(() => ({ ok: false, reason: "invalid_link", message: "This link is not valid any more. Please register again to get a new link." }));
  await page.goto(`${BASE}/student-verify/?token=${"B".repeat(43)}`);
  await page.getByRole("alert").getByText(/not valid any more/).waitFor();
  await page.getByRole("link", { name: "Register again" }).click();
  await page.waitForURL(/student-signup/);
});

await browser.close();
server.kill();
if (failed) {
  console.log(`${failed} step(s) failed`);
  process.exit(1);
}
console.log("All steps passed");
