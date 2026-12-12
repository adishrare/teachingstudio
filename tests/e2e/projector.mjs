/**
 * Real-browser test (demo mode, production build and headers):
 * Projector (CA-23 to CA-28): opens in full screen; when the countdown ends the question closes, the correct
 * answer shows for 3 s, and the next question opens by itself; Pause/Resume keeps the time left; after the
 * last question the report opens. Chrome's clock is fast-forwarded, so no real waiting.
 * Requires: npm run build. SHOTS=dir saves screenshots.
 */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { openSection } from "./sidebar.mjs";

const PORT = 4197;
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.SHOTS;

const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1366, height: 1000 } });
const problems = [];
page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("dialog", (d) => d.accept());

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
const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem("ts_workspace_state_v1") ?? "{}"));


console.log("Projector: full screen and automatic next question, in Chrome");
await page.clock.install();
await page.goto(`${BASE}/login/`);
await page.evaluate(() => {
  localStorage.clear();
  localStorage.setItem("ts_demo_session", JSON.stringify({ email: "t@institute.edu.in", fullName: "Dr. Pilot Faculty", role: "teacher" }));
});
await page.goto(`${BASE}/course/?id=course-ece-501`);
await openSection(page, "Continuous assessment");
const s0 = await stored();
const sess = s0.caSessions.find((x) => x.id === "ca-sess-demo");
const qs = sess.questionIds.map((id) => s0.questions.find((q) => q.id === id));
const proj = page.getByRole("region", { name: "Projector" });
const timer = proj.getByRole("timer", { name: "Time left" });

await step("Start / Projector opens the projector in full screen", async () => {
  await page.getByRole("button", { name: "Start / Projector" }).click();
  await proj.getByText("ARE YOU READY?").waitFor();
  assert.equal(await page.evaluate(() => Boolean(document.fullscreenElement)), true, "browser full screen");
  const box = await proj.boundingBox();
  assert.equal(Math.round(box.width), 1366);
  assert.equal(Math.round(box.height), 1000);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/projector-waiting.png` });
});

await step("question 1 counts down; at 0 the answer shows for 3 s, then question 2 opens by itself", async () => {
  await proj.getByRole("button", { name: "Start Question 1" }).click();
  await proj.getByText(`QUESTION 1 OF ${qs.length}`).waitFor();
  assert.equal((await timer.innerText()).trim(), `${qs[0].timeSec}s`);
  await page.clock.runFor((qs[0].timeSec - 5) * 1000);
  assert.equal((await timer.innerText()).trim(), "5s");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/projector-question.png` });
  await page.clock.runFor(5500);
  await proj.getByText("Time’s up").waitFor();
  const letter = String.fromCharCode(65 + qs[0].correctIndex);
  await proj.getByRole("status").getByText(new RegExp(`Correct answer: ${letter} · no answers`)).waitFor();
  await proj.getByText(/Next question in [1-3] s/).waitFor();
  assert.equal(await proj.locator("[data-share]").count(), qs[0].options.length, "each option shows the share of the class");
  assert.equal(await proj.locator('[data-correct="true"]').count(), 1);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/projector-reveal.png` });
  // no click: wait out the 3 s reveal
  await page.clock.runFor(3500);
  await proj.getByText(`QUESTION 2 OF ${qs.length}`).waitFor();
  assert.equal((await timer.innerText()).trim(), `${qs[1].timeSec}s`);
});

await step("Pause keeps the time left; Resume continues from there", async () => {
  await page.clock.runFor(10_000);
  await proj.getByRole("button", { name: "Pause" }).click();
  await page.clock.runFor(60_000);
  assert.equal((await timer.innerText()).trim(), "Paused");
  await proj.getByRole("button", { name: "Resume" }).click();
  await page.clock.runFor(300);
  const left = Number((await timer.innerText()).replace("s", ""));
  assert.ok(left >= qs[1].timeSec - 11 && left <= qs[1].timeSec - 9, `resumed with ${left}s`);
});

await step("with the answer reveal off, the next step follows at 0 straight away; after the last question the report opens", async () => {
  await proj.getByRole("checkbox", { name: "Show answer 3 s" }).uncheck();
  await page.clock.runFor(qs[1].timeSec * 1000);
  const last = qs.length === 2;
  if (!last) await proj.getByText(`QUESTION 3 OF ${qs.length}`).waitFor();
  for (let i = 2; i < qs.length; i++) await page.clock.runFor(qs[i].timeSec * 1000 + 500);
  await page.getByText(/Report|Results/).first().waitFor();
  assert.equal(await proj.count(), 0);
  assert.equal(await page.evaluate(() => Boolean(document.fullscreenElement)), false, "full screen ended");
  const s = await stored();
  assert.equal(s.caSessions.find((x) => x.id === "ca-sess-demo").state, "completed");
  assert.equal(await page.evaluate(() => localStorage.getItem("ts_ca_reveal")), "0");
});

await step("no security-policy violations or page errors", async () => {
  assert.deepEqual(problems, [], problems.join("\n"));
});

await browser.close();
server.kill();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll projector checks passed");
process.exit(failed ? 1 : 0);
