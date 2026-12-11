/**
 * Real-browser test: after a one-time-code sign-in, the app asks the user to set a password
 * (if none is set yet); "Not now" lasts for that sign-in; the top-bar button changes it later;
 * Google and password sign-ins are not asked.
 *
 * The live-site code path needs Supabase, so this builds a copy of the site pointed at a fake
 * project (https://mockproj.supabase.co) and answers its requests in the browser. The normal
 * build in out/ is left as it was.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const PORT = 4193;
const BASE = `http://localhost:${PORT}`;
const SB = "https://mockproj.supabase.co";
const SITE = "/tmp/ts-supabase-site";
const SHOTS = process.env.SHOTS;

// Build the Supabase-mode copy, then restore out/.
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

const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT), SITE], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const USER_ID = "11111111-1111-4111-8111-111111111111";
const EMAIL = "susovan.mandal@institute.edu";

/** A fresh browser tab signed in with the given method, with a fake Supabase behind it. */
async function signedIn(method, metadata = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await ctx.newPage();
  const now = Math.floor(Date.now() / 1000);
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({
    sub: USER_ID, email: EMAIL, role: "authenticated", aud: "authenticated", exp: now + 3600, iat: now, aal: "aal1",
    amr: [{ method, timestamp: now }], session_id: "s1",
  })}.sig`;
  const state = { metadata: { ...metadata }, updates: [], checks: [], calls: [] };
  const user = () => ({ id: USER_ID, aud: "authenticated", role: "authenticated", email: EMAIL, user_metadata: state.metadata, app_metadata: { provider: "email" } });
  await page.route(`${SB}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const send = (body, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (url.pathname === "/auth/v1/user" && req.method() === "GET") return send(user());
    if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
      const b = JSON.parse(req.postData() ?? "{}");
      state.checks.push(b);
      if (b.password !== "Signals#2026") return send({ code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" }, 400);
      return send({ access_token: jwt, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: "r2", user: user() });
    }
    if (url.pathname === "/auth/v1/user" && req.method() === "PUT") {
      const body = JSON.parse(req.postData() ?? "{}");
      state.updates.push(body);
      if (body.password === "Password1") return send({ code: "weak_password", message: "Password is known to be weak and easy to guess" }, 422);
      if (body.data) state.metadata = { ...state.metadata, ...body.data };
      return send(user());
    }
    if (url.pathname === "/functions/v1/account") {
      // The server's checks, as the real function makes them.
      const b = JSON.parse(req.postData() ?? "{}");
      state.calls.push(b);
      if (state.metadata.password_set === true) {
        if (!b.current) return send({ ok: false, reason: "wrong_current", message: "Enter your current password." });
        if (b.current !== "Signals#2026" && b.current !== "Temp-Pass-77") return send({ ok: false, reason: "wrong_current", message: "The current password is not correct." });
        if (b.current === b.next) return send({ ok: false, reason: "same", message: "Choose a password different from your current one." });
      }
      if (b.next === "Password1") return send({ ok: false, reason: "weak", message: "That password is too easy to guess. Try a longer one with letters, numbers and symbols." });
      state.metadata = { ...state.metadata, password_set: true, must_change_password: false };
      state.saved = b.next;
      return send({ ok: true });
    }
    if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "refresh_token")
      return send({ access_token: jwt, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: "r3", user: user() });
    if (url.pathname === "/rest/v1/profiles") return send({ email: EMAIL, full_name: "Dr. Susovan Mandal", role: "teacher" });
    if (url.pathname.startsWith("/rest/v1/rpc/")) return send(null);
    if (url.pathname.startsWith("/rest/v1/")) return send([]);
    return send({});
  });
  await page.goto(`${BASE}/login/`);
  await page.evaluate(
    ([key, session]) => localStorage.setItem(key, JSON.stringify(session)),
    ["sb-mockproj-auth-token", { access_token: jwt, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: "r1", user: user() }],
  );
  return { page, state, ctx };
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

console.log("Set a password after a one-time-code sign-in, in Chrome");

await step("after an OTP sign-in with no password, the window asks; weak and mismatched passwords are refused; saving works", async () => {
  const { page, state, ctx } = await signedIn("otp");
  await page.goto(`${BASE}/dashboard/`);
  const dialog = page.getByRole("dialog", { name: "Set a password" });
  await dialog.waitFor();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/set-password.png` });
  await dialog.getByLabel("New password", { exact: true }).fill("short");
  await dialog.getByLabel("Re-enter new password").fill("short");
  await dialog.getByRole("button", { name: "Save password" }).click();
  await dialog.getByRole("alert").getByText("Use at least 8 characters.").waitFor();
  await dialog.getByLabel("New password", { exact: true }).fill("Filters2026");
  await dialog.getByLabel("Re-enter new password").fill("Filters2025");
  await dialog.getByRole("button", { name: "Save password" }).click();
  await dialog.getByText("The two passwords do not match.").waitFor();
  await dialog.getByLabel("New password", { exact: true }).fill("Password1");
  await dialog.getByLabel("Re-enter new password").fill("Password1");
  await dialog.getByRole("button", { name: "Save password" }).click();
  await dialog.getByText(/too easy to guess/).waitFor();
  await dialog.getByLabel("New password", { exact: true }).fill("Filters#2026");
  await dialog.getByLabel("Re-enter new password").fill("Filters#2026");
  await dialog.getByRole("button", { name: "Save password" }).click();
  await dialog.getByText("Password saved.").waitFor();
  await dialog.waitFor({ state: "detached", timeout: 5000 });
  assert.equal(state.saved, "Filters#2026");
  assert.equal(state.calls.at(-1).current, undefined, "no current password is sent when there is none");
  await page.reload();
  await page.getByRole("heading", { name: /Academic Years/ }).waitFor();
  await page.waitForTimeout(800);
  assert.equal(await page.getByRole("dialog").count(), 0, "not asked again once a password is set");
  await ctx.close();
});

await step("Not now: not asked again during this sign-in, even on another page", async () => {
  const { page, ctx } = await signedIn("otp");
  await page.goto(`${BASE}/dashboard/`);
  await page.getByRole("dialog", { name: "Set a password" }).getByRole("button", { name: "Not now" }).click();
  await page.goto(`${BASE}/profile/`);
  await page.waitForTimeout(1200);
  assert.equal(await page.getByRole("dialog").count(), 0);
  await ctx.close();
});

await step("the top-bar Password button asks for the current password, then the new one twice", async () => {
  const { page, state, ctx } = await signedIn("oauth", { password_set: true });
  await page.goto(`${BASE}/dashboard/`);
  await page.getByRole("button", { name: "Set or change password" }).click();
  const dialog = page.getByRole("dialog", { name: "Change your password" });
  await dialog.getByText(`For ${EMAIL}. Enter your current password, then the new one twice.`).waitFor();
  await dialog.getByLabel("New password", { exact: true }).fill("Signals#2027");
  await dialog.getByLabel("Re-enter new password").fill("Signals#2027");
  await dialog.getByRole("button", { name: "Save password" }).click();
  await dialog.getByText("Enter your current password.").waitFor();
  await dialog.getByLabel("Current password").fill("Wrong#2026");
  await dialog.getByRole("button", { name: "Save password" }).click();
  await dialog.getByText("The current password is not correct.").waitFor();
  assert.equal(state.saved, undefined, "nothing is changed after a wrong current password");
  assert.equal(state.calls.at(-1).current, "Wrong#2026", "the server, not the browser, checks it");
  await dialog.getByLabel("Current password").fill("Signals#2026");
  await dialog.getByLabel("New password", { exact: true }).fill("Signals#2026");
  await dialog.getByLabel("Re-enter new password").fill("Signals#2026");
  await dialog.getByRole("button", { name: "Save password" }).click();
  await dialog.getByText("Choose a password different from your current one.").waitFor();
  await dialog.getByLabel("New password", { exact: true }).fill("Signals#2027");
  await dialog.getByLabel("Re-enter new password").fill("Signals#2027");
  await dialog.getByRole("button", { name: "Save password" }).click();
  await dialog.getByText("Password saved.").waitFor();
  assert.equal(state.saved, "Signals#2027");
  await ctx.close();
});

await step("an account that has only used one-time codes sets a password from the button (no current one to ask)", async () => {
  const { page, state, ctx } = await signedIn("oauth");
  await page.goto(`${BASE}/dashboard/`);
  await page.getByRole("button", { name: "Set or change password" }).click();
  const dialog = page.getByRole("dialog", { name: "Set a password" });
  assert.equal(await dialog.getByLabel("Current password").count(), 0);
  await dialog.getByLabel("New password", { exact: true }).fill("Signals#2027");
  await dialog.getByLabel("Re-enter new password").fill("Signals#2027");
  await dialog.getByRole("button", { name: "Save password" }).click();
  await dialog.getByText("Password saved.").waitFor();
  assert.equal(state.saved, "Signals#2027");
  await ctx.close();
});

await step("after a teacher's reset, the student must choose their own password before going on", async () => {
  const { page, state, ctx } = await signedIn("password", { password_set: true, must_change_password: true });
  await page.goto(`${BASE}/dashboard/`);
  const dialog = page.getByRole("dialog", { name: "Change your password" });
  await dialog.getByText(/temporary password/).waitFor();
  assert.equal(await dialog.getByRole("button", { name: "Cancel" }).count(), 0, "cannot be skipped");
  await page.keyboard.press("Escape");
  assert.equal(await dialog.count(), 1, "Escape does not close it");
  await dialog.getByLabel("Current password").fill("Temp-Pass-77");
  await dialog.getByLabel("New password", { exact: true }).fill("Mine#2027x");
  await dialog.getByLabel("Re-enter new password").fill("Mine#2027x");
  await dialog.getByRole("button", { name: "Save password" }).click();
  await dialog.getByText("Password saved.").waitFor();
  assert.equal(state.saved, "Mine#2027x");
  await ctx.close();
});

await step("Google sign-in: not asked", async () => {
  const { page, ctx } = await signedIn("oauth");
  await page.goto(`${BASE}/dashboard/`);
  await page.getByRole("heading", { name: /Academic Years/ }).waitFor();
  await page.waitForTimeout(1200);
  assert.equal(await page.getByRole("dialog").count(), 0);
  await ctx.close();
});

await step("password sign-in: not asked, and the account is recorded as having a password", async () => {
  const { page, state, ctx } = await signedIn("password");
  await page.goto(`${BASE}/dashboard/`);
  await page.getByRole("heading", { name: /Academic Years/ }).waitFor();
  await page.waitForTimeout(1200);
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert.equal(state.updates.length, 1);
  assert.equal(state.updates[0].password, undefined, "the password itself is not touched");
  assert.deepEqual(state.updates[0].data, { password_set: true });
  await ctx.close();
});

await browser.close();
server.kill();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll password checks passed");
process.exit(failed ? 1 : 0);
