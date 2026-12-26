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
  await page.getByRole("link", { name: "Open experiment: Particles of matter are very small" }).click();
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
await step("the catalogue shows the four experiments in order, the last two as coming soon", async () => {
  await page.goto(`${BASE}/virtual-lab/`);
  await page.getByTestId("exp-particles-spaces").waitFor();
  assert.equal(await page.getByText("Coming soon", { exact: true }).count(), 2);
  assert.ok((await page.getByTestId("exp-particles-motion").innerText()).includes("Coming soon"));
  assert.ok((await page.getByTestId("exp-particles-attract").innerText()).includes("Experiment 4 of 4"));
});
console.log("Virtual lab: spaces between particles");
await step("salt dissolves into the gaps: nothing at the bottom, the level barely rises", async () => {
  await page.getByRole("link", { name: "Open experiment: Particles of matter have spaces between them" }).click();
  await page.getByTestId("spaces-lab").waitFor();
  await page.getByRole("button", { name: "Add 5 g of salt" }).click();
  await page.getByTestId("lab-note").getByText(/dissolved and the salt disappeared/).waitFor({ timeout: 4000 });
  assert.equal(await page.getByTestId("dissolved-g").innerText(), "5 g");
  assert.equal(await page.getByTestId("extra-g").innerText(), "0 g");
  assert.equal(await page.getByTestId("rise").innerText(), "1.5 ml");
});
await step("zooming to the particle view shows water molecules and salt ions in the gaps", async () => {
  assert.equal(await page.getByTestId("zoom-times").innerText(), "1×");
  await page.getByRole("button", { name: "Particle view", exact: true }).click();
  await page.waitForTimeout(1400);
  assert.equal(await page.getByTestId("zoom-times").innerText(), "100 000 000×");
  assert.ok((await page.getByTestId("zoom-text").innerText()).includes("gaps"));
  assert.equal(await page.getByTestId("ion-Na").count() + await page.getByTestId("ion-Cl").count(), 2); // 5 g of 36 g: 14% of 12, rounded
  await page.getByRole("button", { name: "Show the empty spaces" }).click();
  assert.ok(await page.getByRole("button", { name: "Hide the empty spaces" }).isVisible());
});
await step("more salt fills the gaps; then the water is saturated and the rest stays at the bottom", async () => {
  await page.getByRole("button", { name: "10 g", exact: true }).click();
  for (let i = 0; i < 4; i++) {
    await page.getByRole("button", { name: /^Add 10 g of salt/ }).click();
    await page.getByRole("button", { name: /^Add 10 g of salt/ }).isEnabled();
    await page.waitForTimeout(1500);
  }
  assert.equal(await page.getByTestId("saturated").isVisible(), true);
  assert.equal(await page.getByTestId("dissolved-g").innerText(), "36 g");
  assert.equal(await page.getByTestId("extra-g").innerText(), "9 g");
  assert.equal(await page.getByTestId("percent").innerText(), "100%");
  assert.equal(await page.getByTestId("ion-Na").count() + await page.getByTestId("ion-Cl").count(), 12);
  assert.ok(await page.getByTestId("salt-pile").isVisible());
  await page.screenshot({ path: "/tmp/spaces-sat.png", fullPage: true });
});
await step("10 ml of water takes only 3.6 g, so a small amount saturates at once", async () => {
  await page.getByRole("button", { name: "Start again" }).click();
  await page.getByRole("button", { name: "10 ml", exact: true }).click();
  await page.getByRole("button", { name: "5 g", exact: true }).click();
  await page.getByRole("button", { name: "Add 5 g of salt" }).click();
  await page.getByTestId("lab-note").getByText(/Saturated/).waitFor({ timeout: 4000 });
  assert.equal(await page.getByTestId("dissolved-g").innerText(), "3.6 g");
  assert.equal(await page.getByTestId("extra-g").innerText(), "1.4 g");
  assert.ok(await page.getByTestId("salt-pile").isVisible());
  await page.screenshot({ path: process.env.SHOT ?? "/tmp/spaces.png", fullPage: true });
});
await step("no script or policy errors in experiment 2", async () => assert.deepEqual(problems, []));
await browser.close(); server.kill();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll virtual lab checks passed");
process.exit(failed ? 1 : 0);
