/**
 * Real-browser test of the FDP section (Participation, Speaker, Organized) on the production build:
 * the three entries under one "FDP" group, adding a record with a certificate, the list showing the
 * details, and the plain-word errors when something is missing.
 */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const PORT = 4199;
const BASE = `http://localhost:${PORT}`;
const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1366, height: 1000 } });
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));

let failed = 0;
async function step(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); }
  catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message.split("\n").slice(0, 6).join("\n    ")}`); }
}

console.log("FDP: participation, speaker, organized");
await page.goto(`${BASE}/login/`);
await page.evaluate(() => {
  localStorage.clear();
  localStorage.setItem("ts_demo_session", JSON.stringify({ email: "t@institute.edu.in", fullName: "Dr. Pilot Faculty", role: "teacher" }));
});
await page.goto(`${BASE}/dashboard/`);
await page.waitForTimeout(800);
const COURSE = await page.evaluate(() => JSON.parse(localStorage.getItem("ts_workspace_state_v1")).courses[0].id);

await step("FDP is not under a subject any more", async () => {
  await page.goto(`${BASE}/course/?id=${COURSE}`);
  await page.getByRole("navigation", { name: "Course sections" }).waitFor();
  assert.equal(await page.getByRole("navigation", { name: "Course sections" }).getByRole("button", { name: /FDP/ }).count(), 0);
});

await step("the dashboard has a Teaching profile panel beside the academic years, with the three FDP entries", async () => {
  await page.goto(`${BASE}/dashboard/`);
  const panel = page.getByTestId("teaching-profile-panel");
  await panel.waitFor();
  assert.equal(await panel.getByRole("link").count(), 0); // the category is a closed button until pressed
  const group = panel.getByTestId("tp-group-fdp");
  assert.equal(await group.getAttribute("aria-expanded"), "false");
  await group.click();
  assert.equal(await group.getAttribute("aria-expanded"), "true");
  for (const n of ["Participation", "Speaker", "Organized"]) assert.ok(await panel.getByRole("link", { name: new RegExp(n) }).isVisible(), n);
  const years = await page.getByRole("heading", { name: "Academic Years" }).boundingBox();
  const box = await panel.boundingBox();
  assert.ok(box.y > years.y && Math.abs(box.x - years.x) < 30, "it sits in the left column under the academic years");
  await page.getByTestId("tp-fdp-participation").click();
  await page.waitForURL(/teaching-profile/);
  await page.getByRole("heading", { name: "Participation" }).waitFor();
});

await step("Participation: adding without a certificate lists what is missing", async () => {
  await page.getByRole("button", { name: /Add an FDP/i }).click();
  await page.getByLabel("Name of the FDP").fill("AICTE ATAL FDP on Machine Learning");
  await page.getByRole("button", { name: /^Save/ }).click();
  const text = await page.locator("body").innerText();
  assert.match(text, /certificate/i);
});

await step("Participation: a record with dates and a certificate is saved and listed", async () => {
  await page.getByLabel("Sponsored by").fill("AICTE ATAL");
  await page.getByLabel(/Organised by/).fill("NIT Durgapur");
  await page.getByLabel(/Place where it took place/).fill("NIT Durgapur");
  await page.getByLabel("Start date").fill("2026-06-01");
  await page.getByLabel("End date").fill("2026-06-07");
  assert.equal(await page.getByLabel("Number of days").inputValue(), "7");
  await page.locator('input[type="file"]').setInputFiles({ name: "cert.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 test") });
  await page.getByRole("button", { name: /^Save/ }).click();
  await page.getByText("AICTE ATAL FDP on Machine Learning").first().waitFor();
  const text = await page.locator("body").innerText();
  assert.match(text, /7 days/);
  assert.match(text, /NIT Durgapur/);
});

await step("Speaker and Organized each start empty and keep their own records", async () => {
  await page.getByTestId("attr-fdp-speaker").click();
  assert.equal(await page.getByText("AICTE ATAL FDP on Machine Learning").count(), 0);
  await page.getByTestId("attr-fdp-organized").click();
  assert.equal(await page.getByText("AICTE ATAL FDP on Machine Learning").count(), 0);
  await page.getByTestId("attr-fdp-participation").click();
  await page.getByText("AICTE ATAL FDP on Machine Learning").first().waitFor();
});

await step("no security-policy violations or page errors", async () => {
  assert.deepEqual(problems, [], problems.join("\n"));
});

await browser.close();
server.kill();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll FDP checks passed");
process.exit(failed ? 1 : 0);
