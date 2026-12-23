/**
 * Real-browser test of syllabus upload (3.10) against the production build and headers:
 * normal text PDF, PDF that needs CMaps, scanned PDF (OCR), and the garbled-text guard.
 * Requires: npm run build, then this script (it starts the static server itself).
 * CHROME_PATH may point to a Chrome/Chromium binary (default /usr/bin/google-chrome).
 */
import { spawn } from "node:child_process";
import path from "node:path";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { openSection } from "./sidebar.mjs";

const PORT = 4173;
const BASE = `http://localhost:${PORT}`;
const fx = (f) => path.resolve("tests/fixtures", f);

const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "inherit" });
await new Promise((r) => setTimeout(r, 800));

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage();
const problems = [];
page.on("console", (m) => {
  const t = m.text();
  if (/Content Security Policy|Refused to/i.test(t)) problems.push(t);
});
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("response", (r) => {
  if (r.status() >= 400) problems.push(`${r.status()} ${new URL(r.url()).pathname}`);
});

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

async function openSyllabus() {
  await page.goto(`${BASE}/login/`);
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem("ts_demo_session", JSON.stringify({ email: "t@institute.edu.in", fullName: "Test Teacher", role: "teacher" }));
  });
  await page.goto(`${BASE}/course/?id=course-ece-501`);
  await openSection(page, "Syllabus");
  // The demo course already has topics, so the import area opens on request.
  await page.getByRole("button", { name: /Add from a syllabus file/ }).click();
  await page.getByLabel("Syllabus text").waitFor();
}

const textarea = () => page.locator("textarea").first();
const upload = (f) => page.locator('input[type="file"]').first().setInputFiles(fx(f));

console.log("Syllabus upload in Chrome with production headers");
await openSyllabus();

await step("text PDF: readable text appears for review; nothing saved yet", async () => {
  const before = await page.locator("tbody tr").count();
  await upload("syllabus-text.pdf");
  await page.getByText(/Text read from the file/).waitFor({ timeout: 20000 });
  const v = await textarea().inputValue();
  assert.match(v, /Module 1: Discrete-Time Signals/);
  assert.match(v, /CO2: Design FIR and IIR/);
  assert.equal(await page.locator("tbody tr").count(), before);
});

await step("extract creates topics and COs from the reviewed text", async () => {
  await page.getByRole("button", { name: /Extract without AI/ }).click();
  await page.getByText(/Extracted \d+ topic/).waitFor({ timeout: 10000 });
  await page.getByText("Sampling theorem").first().waitFor();
});

await step("PDF whose fonts need CMaps is read correctly (no ▯ boxes)", async () => {
  await upload("syllabus-cid-cmap.pdf");
  await page.getByText(/Text read from the file/).waitFor({ timeout: 20000 });
  const v = await textarea().inputValue();
  assert.match(v, /Z-transform and ROC/);
  assert.doesNotMatch(v, /[■-▯�]/);
});

await step("garbled text is refused and creates no topics", async () => {
  const before = await page.locator("tbody tr").count();
  await textarea().fill("▯▯▯▯ ▯▯▯ ▯▯▯▯▯▯ ▯▯ ▯▯▯▯ &amp; ▯▯▯▯▯▯▯");
  await page.getByRole("button", { name: /Extract without AI/ }).click();
  await page.getByText(/This text is unreadable/).waitFor();
  assert.equal(await page.locator("tbody tr").count(), before);
});

await step("scanned PDF asks for pages, then OCR reads them", async () => {
  await upload("syllabus-scanned.pdf");
  await page.getByText(/has no readable text/).waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: "Run OCR" }).click();
  await page.getByText(/OCR read pages 1–1/).waitFor({ timeout: 120000 });
  const v = await textarea().inputValue();
  assert.match(v, /Digital Filter Design/i);
  assert.match(v, /CO1/);
});

await step("clear all topics moves this course's topics to the Trash, and Undo brings them back", async () => {
  await page.getByRole("button", { name: /Clear all topics/ }).click();
  await page.getByText(/Theory syllabus: \d+ topics.* moved to the Trash/).first().waitFor();
  const toast = page.getByRole("status").filter({ hasText: "moved to the Trash" });
  await toast.getByText(/Theory syllabus: \d+ topics/).waitFor();
  await toast.getByRole("button", { name: "Undo" }).click();
  await page.getByRole("button", { name: /Clear all topics/ }).waitFor();
});

await step("no security-policy violations or missing files in the console", async () => {
  assert.deepEqual(problems, [], problems.join("\n"));
});

await browser.close();
server.kill();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll syllabus upload checks passed");
process.exit(failed ? 1 : 0);
