/** Real-browser test of the Virtual lab: the catalogue lists the experiment, and the dilution experiment runs to 15 beakers. */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
const PORT = 4199;
const BASE = `http://localhost:${PORT}`;
const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 1400 } });
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));
let failed = 0;
async function step(name, fn) { try { await fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message.split("\n")[0]}`); } }
await page.goto(`${BASE}/login/`);
await page.evaluate(() => { localStorage.clear(); localStorage.setItem("ts_demo_session", JSON.stringify({ email: "s@institute.edu.in", fullName: "Pilot Student", role: "student" })); });
console.log("Virtual lab");
await page.goto(`${BASE}/virtual-lab/`);
await step("the catalogue lists the particles experiment for classes 6 to 8", async () => {
  await page.getByTestId("exp-particles-small").waitFor();
  assert.ok((await page.getByTestId("exp-particles-small").innerText()).includes("Classes 6 to 8"));
  await page.getByRole("button", { name: "Classes 11 and 12" }).count(); // no such filter yet
});
await step("opening it shows beaker A and the dilute button is off until crystals are added", async () => {
  await page.getByRole("link", { name: "Open experiment" }).click();
  await page.getByTestId("beaker-A").waitFor();
  assert.ok(await page.getByRole("button", { name: "Dilute" }).isDisabled());
});
await step("adding 2 crystals turns beaker A deep purple", async () => {
  await page.getByRole("button", { name: "Add crystals to beaker A" }).click();
  await page.getByTestId("lab-note").getByText(/deep purple/).waitFor({ timeout: 4000 });
  await page.getByTestId("beaker-A").click();
  assert.equal(await page.getByTestId("sel-colour").innerText(), "Deep purple");
  assert.ok((await page.getByTestId("sel-particles").innerText()).includes("10"));
});
await step("each dilution adds the next beaker and the colour fades, up to 15", async () => {
  for (let i = 1; i < 15; i++) await page.getByRole("button", { name: /^Take 10 ml from/ }).click();
  assert.equal(await page.getByTestId("bench").locator("button").count(), 15);
  assert.ok(await page.getByRole("button", { name: "All 15 beakers used" }).isDisabled());
  await page.getByTestId("beaker-O").click();
  assert.equal(await page.getByTestId("sel-colour").innerText(), "Too faint to see");
  assert.ok((await page.getByTestId("look-closer").innerText()).includes("still there"));
  await page.getByTestId("beaker-C").click();
  assert.equal(await page.getByTestId("sel-colour").innerText(), "Pink");
  assert.ok(await page.getByTestId("conclusion").isVisible());
});
await step("remove last beaker and start again work", async () => {
  await page.getByRole("button", { name: "Remove last beaker" }).click();
  assert.equal(await page.getByTestId("bench").locator("button").count(), 14);
  await page.getByRole("button", { name: "Start again" }).click();
  assert.equal(await page.getByTestId("bench").locator("button").count(), 1);
  assert.ok(await page.getByRole("button", { name: "Add crystals to beaker A" }).isEnabled());
});
await step("no script or policy errors", async () => assert.deepEqual(problems, []));
await browser.close(); server.kill();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll virtual lab checks passed");
process.exit(failed ? 1 : 0);
