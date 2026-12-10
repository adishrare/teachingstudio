/**
 * Real-browser test: a PDF made with the LaTeX animate package (an animation that only Adobe Acrobat
 * plays) runs inside the presenter. The fixture has three slides; slide 2 has a six-frame animation,
 * each frame a different colour, 6 frames a second, looping and starting by itself.
 * Requires: npm run build. SHOTS=dir saves screenshots.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { openSection } from "./sidebar.mjs";

const PORT = 4197;
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.SHOTS;

const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1366, height: 800 } });
const problems = [];
page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("response", (r) => r.status() >= 400 && problems.push(`${r.status()} ${new URL(r.url()).pathname}`));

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

console.log("Animated PDF slides in the presenter, in Chrome");
await page.goto(`${BASE}/login/`);
await page.evaluate(() => {
  localStorage.clear();
  indexedDB.deleteDatabase("ts_materials");
  localStorage.setItem("ts_demo_session", JSON.stringify({ email: "t@institute.edu.in", fullName: "Dr. Pilot Faculty", role: "teacher" }));
});
await page.goto(`${BASE}/course/?id=course-ece-501`);
await openSection(page, "Study materials");

const show = () => page.getByRole("dialog", { name: /^Presenting / });
const frame = () => page.locator("canvas[data-animation='anm0']").getAttribute("data-frame");
const colourAt = () =>
  page.locator("canvas[data-animation='anm0']").evaluate((c) => {
    const d = c.getContext("2d").getImageData(Math.floor(c.width * 0.1), Math.floor(c.height * 0.9), 1, 1).data;
    return [d[0], d[1], d[2], d[3]];
  });

await step("an animated PDF is uploaded and presented", async () => {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload files to Z-transform, ROC, and inverse Z-transform" }).click();
  await (await chooser).setFiles([{ name: "animated-slides.pdf", mimeType: "application/pdf", buffer: fs.readFileSync(path.resolve("tests/fixtures/animated-slides.pdf")) }]);
  await page.getByRole("button", { name: /Start presentation: animated slides/i }).click({ timeout: 20000 });
  const setup = page.getByRole("dialog");
  const rec = setup.getByRole("checkbox", { name: /Record/i });
  if (await rec.count()) await rec.first().uncheck().catch(() => undefined);
  await setup.getByRole("button", { name: "Start presentation" }).click();
  await show().getByRole("img", { name: /^Slide 1 of/ }).waitFor({ timeout: 20000 });
  assert.equal(await page.locator("canvas[data-animation]").count(), 0, "slide 1 has no animation");
});

await step("the animation of slide 2 starts by itself and runs through its frames at its own speed", async () => {
  await page.keyboard.press("ArrowRight");
  await page.locator("canvas[data-animation='anm0']").waitFor({ timeout: 20000 });
  const seen = new Set();
  const colours = new Set();
  const t0 = Date.now();
  while (Date.now() - t0 < 2200) {
    seen.add(await frame());
    colours.add((await colourAt()).join(","));
    await page.waitForTimeout(40);
  }
  assert.ok(seen.size >= 5, `frames seen: ${[...seen]}`);
  assert.ok(colours.size >= 4, `colours seen: ${colours.size}`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/presenter-animation.png` });
});

await step("A pauses it on the frame, and plays it again", async () => {
  await page.mouse.move(600, 500);
  await page.keyboard.press("a");
  await page.waitForTimeout(300);
  const held = await frame();
  await page.waitForTimeout(900);
  assert.equal(await frame(), held, "paused: the frame does not change");
  await show().getByRole("button", { name: /Animation/ }).click();
  const t0 = Date.now();
  let moved = false;
  while (Date.now() - t0 < 2000 && !moved) {
    moved = (await frame()) !== held;
    await page.waitForTimeout(40);
  }
  assert.ok(moved, "playing again");
});

await step("clicking the slide still turns the page, and the animation is gone on the next slide", async () => {
  await page.mouse.click(900, 400);
  await show().getByRole("img", { name: /^Slide 3 of/ }).waitFor();
  assert.equal(await page.locator("canvas[data-animation]").count(), 0);
  await page.keyboard.press("ArrowLeft");
  await page.locator("canvas[data-animation='anm0']").waitFor();
});

await step("no security-policy violations or page errors", async () => {
  assert.deepEqual(problems, []);
});

await browser.close();
server.kill();
if (failed) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nAll animated slide checks passed");
