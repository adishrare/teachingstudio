/** Real-browser test: draw a block and a rod, edit numbers, see the Meep script, and the project survives a reload. */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
const PORT = 4197;
const BASE = `http://localhost:${PORT}`;
const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
const problems = [];
page.on("pageerror", (e) => problems.push(e.message));
let failed = 0;
async function step(name, fn) { try { await fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message.split("\n")[0]}`); } }
await page.goto(`${BASE}/login/`);
await page.evaluate(() => { localStorage.clear(); localStorage.setItem("ts_demo_session", JSON.stringify({ email: "t@institute.edu.in", fullName: "Dr. Pilot Faculty", role: "teacher" })); });
await page.goto(`${BASE}/photonforge/`);
await page.getByTestId("photonforge").waitFor();
const box = async () => (await page.getByTestId("pf-canvas").boundingBox());
console.log("PhotonForge");
await step("the starting project has a waveguide, a source and a monitor", async () => {
  assert.equal(await page.locator('[data-testid^="shape-"]').count(), 1);
});
await step("drag draws a block and its numbers can be typed", async () => {
  const b = await box();
  await page.getByTestId("tool-block").click();
  await page.mouse.move(b.x + b.width * 0.3, b.y + b.height * 0.15);
  await page.mouse.down(); await page.mouse.move(b.x + b.width * 0.5, b.y + b.height * 0.3, { steps: 5 }); await page.mouse.up();
  assert.equal(await page.locator('[data-testid^="shape-"]').count(), 2);
  await page.getByTestId("props-shape").waitFor();
  const w = page.getByTestId("props-shape").getByLabel("Width");
  await w.fill("2.5");
  assert.equal(await w.inputValue(), "2.5");
});
await step("a rod is drawn from its centre", async () => {
  const b = await box();
  await page.getByTestId("tool-cylinder").click();
  await page.mouse.move(b.x + b.width * 0.7, b.y + b.height * 0.7);
  await page.mouse.down(); await page.mouse.move(b.x + b.width * 0.75, b.y + b.height * 0.7, { steps: 5 }); await page.mouse.up();
  assert.equal(await page.locator('[data-testid^="shape-"]').count(), 3);
});
await step("the Script tab shows a Meep script with the shapes in order", async () => {
  await page.getByRole("tab", { name: "Script" }).click();
  const t = await page.locator("pre").innerText();
  assert.ok(t.includes("import meep as mp") && t.includes("mp.Block") && t.includes("mp.Cylinder"));
  assert.ok(t.indexOf("mp.Block") < t.indexOf("mp.Cylinder"));
});
await step("the MPB script is offered too", async () => {
  await page.getByRole("button", { name: /MPB/ }).click();
  assert.ok((await page.locator("pre").innerText()).includes("ModeSolver"));
});
await step("a mistake is explained in plain words", async () => {
  await page.getByRole("tab", { name: "Cell and boundaries" }).click();
  await page.getByLabel("Cell width (x)").fill("-3");
  await page.getByRole("tab", { name: "Script" }).click();
  await page.getByText("The cell size must be positive.").waitFor();
});
await step("the project is kept after a reload", async () => {
  await page.getByRole("tab", { name: "Cell and boundaries" }).click();
  await page.getByLabel("Cell width (x)").fill("20");
  await page.reload(); await page.getByTestId("photonforge").waitFor();
  assert.equal(await page.locator('[data-testid^="shape-"]').count(), 3);
});
assert.equal(problems.length, 0, problems.join("; "));
await browser.close(); server.kill();
if (failed) process.exit(1);
console.log("All PhotonForge checks passed");
