/**
 * Real-browser test of Study Materials (3.19), teacher side, on the production build and headers:
 * multi-file upload with progress, text extraction (PDF, PPTX), refusal of other files, links and
 * notes, search inside files, visibility, the in-app viewer, new versions, and the lesson plan link.
 * Requires: npm run build. SHOTS=dir saves screenshots.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const PORT = 4186;
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.SHOTS;
const fx = (f) => path.resolve("tests/fixtures", f);
const buf = (f, mimeType) => ({ name: f, mimeType, buffer: fs.readFileSync(fx(f)) });

const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1366, height: 1000 } });
const problems = [];
page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("response", (r) => r.status() >= 400 && problems.push(`${r.status()} ${new URL(r.url()).pathname}`));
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

console.log("Study materials in Chrome");
await page.goto(`${BASE}/login/`);
await page.evaluate(() => {
  localStorage.clear();
  indexedDB.deleteDatabase("ts_materials");
  localStorage.setItem("ts_demo_session", JSON.stringify({ email: "t@heritageit.edu.in", fullName: "Dr. Pilot Faculty", role: "teacher" }));
});
await page.goto(`${BASE}/course/?id=course-ece-501`);
await page.getByRole("button", { name: "Study materials" }).click();
await page.getByRole("heading", { name: "Study materials" }).waitFor();

await step("SM-1: topics come from the syllabus, grouped by module", async () => {
  await page.getByRole("heading", { name: "Module 1: Discrete-Time Signals & Systems" }).waitFor();
  await page.getByText("Z-transform, ROC, and inverse Z-transform").waitFor();
});

await step("SM-4/7: upload a PDF and slides into a topic; text is read; a program file is refused", async () => {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload files to Z-transform, ROC, and inverse Z-transform" }).click();
  await (await chooser).setFiles([
    buf("syllabus-text.pdf", "application/pdf"),
    buf("slides.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"),
    { name: "setup.exe", mimeType: "application/octet-stream", buffer: Buffer.from("MZ\x90\x00 not a document") }]);
  await page.getByText("This file type is not accepted").waitFor();
  await page.getByRole("button", { name: /^syllabus text/i }).waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: /^slides/i }).waitFor();
  assert.match(await page.getByRole("button", { name: /^slides/i }).innerText(), /PPTX/);
});

await step("SM-10: new uploads are hidden by default", async () => {
  await page.getByText("2 items, 0 visible to students").waitFor();
});

await step("SM-3: add a link and a note to a topic", async () => {
  await page.getByRole("button", { name: "Add a link to Sampling theorem, aliasing, and LTI system properties" }).click();
  await page.getByLabel("Web address").fill("https://nptel.ac.in/courses/117102060");
  await page.getByLabel("Title").fill("NPTEL: Digital Signal Processing");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("button", { name: "Write a note for FIR filter design using windowing methods" }).click();
  await page.getByLabel("Title").fill("Window choice cheat sheet");
  await page.getByRole("textbox", { name: "Note" }).fill("Hamming: first sidelobe -43 dB. Main lobe width 8π/N. Use $|H(e^{jω})| < 0.01$ in the stopband.");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByText("4 items, 0 visible to students").waitFor();
});

await step("a javascript: link is refused", async () => {
  await page.getByRole("button", { name: "Add a link to Sampling theorem, aliasing, and LTI system properties" }).click();
  await page.getByLabel("Web address").fill("javascript:alert(1)");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByText("Enter a web address starting with https://").waitFor();
  await page.getByRole("button", { name: "Cancel" }).click();
});

await step("a YouTube link shows its thumbnail and takes the video's own title", async () => {
  let asked = "";
  await page.route("https://www.youtube.com/oembed**", (route) => {
    asked = route.request().url();
    route.fulfill({
      status: 200,
      headers: { "content-type": "application/json", "access-control-allow-origin": "*" },
      body: JSON.stringify({ title: "Lecture 12: Z-Transform & ROC <explained>", author_name: "NPTEL" }),
    });
  });
  await page.route("https://i.ytimg.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64") }),
  );
  await page.getByRole("button", { name: "Add a link to Sampling theorem, aliasing, and LTI system properties" }).click();
  await page.getByLabel("Web address").fill("https://youtu.be/dQw4w9WgXcQ?si=xyz");
  const preview = page.getByRole("figure", { name: "YouTube video preview" });
  assert.equal(await preview.locator("img").getAttribute("src"), "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
  await preview.getByText("Lecture 12: Z-Transform & ROC <explained>").waitFor();
  assert.equal(await page.getByLabel("Title").inputValue(), "Lecture 12: Z-Transform & ROC <explained>");
  assert.match(asked, /url=https%3A%2F%2Fwww\.youtube\.com%2Fwatch%3Fv%3DdQw4w9WgXcQ/);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByText("Lecture 12: Z-Transform & ROC <explained>").waitFor();
  await page.getByText("5 items, 0 visible to students").waitFor();
  assert.equal(await page.locator('img[src="https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"]').count(), 1);
});

await step("a title the teacher typed is never overwritten", async () => {
  await page.getByRole("button", { name: "Add a link to Sampling theorem, aliasing, and LTI system properties" }).click();
  await page.getByLabel("Title").fill("My own title");
  await page.getByLabel("Web address").fill("https://www.youtube.com/watch?v=aaaaaaaaaaa");
  await page.getByRole("figure", { name: "YouTube video preview" }).getByText("Lecture 12").waitFor();
  assert.equal(await page.getByLabel("Title").inputValue(), "My own title");
  await page.getByRole("button", { name: "Cancel" }).click();
});

await step("SM-16: search finds text inside the PDF and the slides, and keeps maths symbols", async () => {
  await page.getByLabel("Search materials").fill("Digital Filter Design");
  await page.getByText(/1 match|2 matches/).waitFor();
  await page.getByLabel("Search materials").fill("convergence causal");
  await page.getByText("1 match").waitFor();
  await page.getByText(/\|z\| > r & causal/).waitFor();
  await page.getByLabel("Search materials").fill("sidelobe");
  await page.getByText("1 match").waitFor();
  await page.getByLabel("Search materials").fill("");
});

await step("SM-10/11: make the PDF visible from a date and block downloads", async () => {
  await page.getByRole("button", { name: /^syllabus text/i }).click();
  await page.getByLabel("Visibility").selectOption("scheduled");
  await page.getByLabel("Visible from").fill("2026-01-05T09:00");
  await page.getByLabel("Students can download it").uncheck();
  await page.getByText(/Visible since/).first().waitFor();
  await page.getByText("5 items, 1 visible to students").waitFor();
});

await step("SM-12 viewer: the PDF opens inside the app", async () => {
  await page.getByRole("button", { name: "Preview" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("iframe").waitFor();
  assert.match(await dialog.locator("iframe").getAttribute("src"), /^blob:/);
  await page.waitForTimeout(500);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/materials-viewer.png` });
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
});

await step("SM-9: replacing a file keeps the earlier version", async () => {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Replace with a new version" }).click();
  await (await chooser).setFiles(fx("syllabus-cid-cmap.pdf"));
  await page.getByText("Version 2, syllabus-cid-cmap.pdf").waitFor({ timeout: 20000 });
  await page.getByText("Version 1, syllabus-text.pdf").waitFor();
  await page.getByRole("button", { name: /^syllabus text/i }).click();
});
await page.mouse.move(0, 0);
if (SHOTS) await page.screenshot({ path: `${SHOTS}/materials.png`, fullPage: true });

await step("SM-13: the lesson plan shows the topic's materials", async () => {
  await page.getByRole("button", { name: "Lesson plan" }).click();
  await page.getByText(/2 study materials/).first().waitFor();
});

await step("materials survive a reload, with their files", async () => {
  await page.reload();
  await page.getByRole("button", { name: "Study materials" }).click();
  await page.getByRole("button", { name: /^slides/i }).click();
  await page.getByRole("button", { name: "Preview" }).click();
  await page.getByRole("dialog").getByText("This file type opens in its own app").waitFor();
  await page.keyboard.press("Escape");
});

await step("deleting an item removes it", async () => {
  await page.getByRole("button", { name: "Delete", exact: false }).last().click();
  await page.getByText("4 items, 1 visible to students").waitFor();
});

await step("no security-policy violations or page errors", async () => {
  assert.deepEqual(problems, [], problems.join("\n"));
});

await browser.close();
server.kill();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll study material checks passed");
process.exit(failed ? 1 : 0);
