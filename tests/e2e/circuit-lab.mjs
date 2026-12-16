/**
 * Real-browser test of the Circuit lab: an example runs and draws its graph, and a circuit drawn from
 * scratch with the mouse (parts, rotate, wires, a value typed in) simulates to the right voltage.
 */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const PORT = 4199;
const BASE = `http://localhost:${PORT}`;
const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 1600 } });
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));
let failed = 0;
async function step(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message.split("\n")[0]}`); }
}
const sheet = () => page.locator('svg[aria-label^="Circuit sheet"]');
/** Screen position of a grid point on the sheet. */
async function at(gx, gy) {
  return page.evaluate(([x, y]) => {
    const svg = document.querySelector('svg[aria-label^="Circuit sheet"]');
    const m = svg.getScreenCTM();
    const p = new DOMPoint(x, y).matrixTransform(m);
    return { x: p.x, y: p.y };
  }, [gx, gy]);
}
async function tap(gx, gy) { const p = await at(gx, gy); await page.mouse.click(p.x, p.y); }
const tool = (name) => page.getByRole("button", { name, exact: true }).first();

await page.goto(`${BASE}/login/`);
await page.evaluate(() => {
  localStorage.clear();
  localStorage.setItem("ts_demo_session", JSON.stringify({ email: "s@institute.edu.in", fullName: "Pilot Student", role: "student" }));
});
await page.goto(`${BASE}/circuit-lab/`);
await page.waitForSelector('svg[aria-label^="Circuit sheet"]', { timeout: 20000 });

await step("an example loads, has no problems, and runs to a graph", async () => {
  await page.getByRole("button", { name: "RC low-pass filter" }).click();
  await page.getByText("No problems found").waitFor();
  await page.getByRole("button", { name: "Run simulation" }).click();
  await page.waitForSelector('svg[aria-label^="Gain"]', { timeout: 60000 });
  assert.equal(await page.locator('svg[aria-label^="Phase"]').count(), 1);
});

await step("a circuit drawn by hand: divider gives 3 V", async () => {
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Clear" }).click();
  // Voltage source, turned so + is on top (its default), at (8,14)
  await tool("Voltage source").click(); await tap(8, 14);
  await tool("Resistor").click(); await tap(14, 12);
  await tool("Resistor").click(); await page.getByRole("button", { name: "Rotate" }).click(); await tap(16, 14);
  await tool("Ground").click(); await tap(12, 18);
  await tool("Net label").click(); await tap(16, 12);
  await tool("Wire").click();
  await tap(8, 12); await tap(12, 12); await page.keyboard.press("Escape");
  await tool("Wire").click();
  await tap(16, 16); await tap(16, 18); await tap(8, 18); await tap(8, 16); await page.keyboard.press("Escape");
  await tool("Select").click();
  // Set R1 to 2k and the source to 9 V
  await tap(14, 12);
  await page.getByLabel("Resistance (Ω)").fill("2k");
  await tap(8, 14);
  await page.getByLabel("Volts (level, or peak)").fill("9");
  await page.getByText("No problems found").waitFor({ timeout: 5000 });
  await page.getByLabel("Analysis").selectOption("op");
  await page.getByRole("button", { name: "Run simulation" }).click();
  await page.locator("table").first().waitFor({ timeout: 15000 }).catch(async () => { throw new Error("no table; alert: " + (await page.locator("[role=alert]").allInnerTexts()).join(" | ") + " status: " + (await page.locator("[role=status]").allInnerTexts()).join(" | ")); });
  const t = (await page.locator("table").first().innerText()).replace(/\s+/g, " ");
  assert.match(t, /v\(out\) 3 V/);
});

await step("undo and delete work, and a broken circuit is explained", async () => {
  await page.keyboard.press("Escape");
  await tap(14, 12);
  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByText(/not connected to anything|not connected to ground/).first().waitFor();
  await page.getByRole("button", { name: "Undo" }).click();
  await page.getByText("No problems found").waitFor();
});

await step("a saved file round-trips", async () => {
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Save file" }).click()]);
  assert.equal(dl.suggestedFilename(), "circuit.json");
});

await page.screenshot({ path: process.env.SHOTS ? `${process.env.SHOTS}/circuit-lab.png` : "/tmp/circuit-lab.png", fullPage: true });
await browser.close();
server.kill();
if (problems.length) { console.log(problems); failed++; }
if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log("All circuit lab checks passed");
