/**
 * Real-browser test: the course form follows the selected semester.
 * Editing a course and then selecting another semester must never leave the first course in the form
 * (saving it would move it into the wrong semester).
 */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const PORT = 4199;
const BASE = `http://localhost:${PORT}`;
const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 1200 } });
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
let failed = 0;
async function step(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message.split("\n").slice(0, 6).join("\n    ")}`); }
}

console.log("Course form follows the selected semester");
await page.goto(`${BASE}/login/`);
await page.evaluate(() => {
  localStorage.clear();
  localStorage.setItem("ts_demo_session", JSON.stringify({ email: "t@institute.edu.in", fullName: "Dr. Pilot Faculty", role: "teacher" }));
});
await page.goto(`${BASE}/dashboard/`);
await page.getByRole("button", { name: "Edit Odd semester" }).waitFor();

// Odd keeps its one demo course; add an Even semester with one course, and a Summer-like third with two.
await page.evaluate(() => {
  const key = "ts_workspace_state_v1";
  const s = JSON.parse(localStorage.getItem(key));
  const odd = s.semesters[0];
  const base = s.courses.find((c) => c.semesterId === odd.id);
  const mk = (id, semesterId, code, name) => ({ ...base, id, semesterId, code, name });
  s.semesters.push({ ...odd, id: "sem-even", name: "Even", status: "active" });
  s.courses.push(mk("c-even-1", "sem-even", "ECE 2101", "Analog Circuit"));
  localStorage.setItem(key, JSON.stringify(s));
});
await page.reload();
const form = page.locator("#course-form");

await step("editing an Odd course, then selecting Even (one course there) opens that Even course", async () => {
  await page.getByRole("button", { name: "Edit Odd semester" }).locator("xpath=ancestor::div[contains(@class,'cursor-pointer')]").click();
  await page.getByRole("button", { name: /^Edit / }).filter({ hasNotText: "semester" }).first().waitFor().catch(() => undefined);
  const oddName = await page.locator("div.group h3").first().innerText();
  await page.locator("div.group").first().getByRole("button", { name: /^Edit / }).click();
  await form.waitFor();
  assert.equal(await form.locator("input").nth(0).inputValue(), oddName);
  await page.getByText("Even Semester").first().click();
  await page.waitForFunction(() => document.querySelector("#course-form input")?.value === "Analog Circuit");
  assert.equal(await form.locator("input").nth(1).inputValue(), "ECE 2101");
});

await step("saving there keeps the course in the Even semester", async () => {
  await form.locator("input").nth(0).fill("Analog Circuit II");
  await form.getByRole("button", { name: "Save changes" }).click();
  await page.locator("div.group", { hasText: "Analog Circuit II" }).waitFor();
  const where = await page.evaluate(() => JSON.parse(localStorage.getItem("ts_workspace_state_v1")).courses.map((c) => [c.name, c.semesterId]));
  assert.ok(where.some(([n, s]) => n === "Analog Circuit II" && s === "sem-even"));
  assert.equal(where.filter(([, s]) => s === "sem-even").length, 1);
});

await step("with two courses in the other semester, it asks which one to edit", async () => {
  await page.evaluate(() => {
    const key = "ts_workspace_state_v1";
    const s = JSON.parse(localStorage.getItem(key));
    const base = s.courses.find((c) => c.id === "c-even-1");
    s.courses.push({ ...base, id: "c-even-2", code: "ECE 2102", name: "Digital Circuit" });
    localStorage.setItem(key, JSON.stringify(s));
  });
  await page.reload();
  await page.getByText("Odd Semester").first().click();
  await page.locator("div.group").first().getByRole("button", { name: /^Edit / }).click();
  await form.waitFor();
  await page.getByText("Even Semester").first().click();
  await page.getByTestId("course-picker").waitFor();
  assert.equal(await form.count(), 0, "no stale form is left");
  await page.getByTestId("course-picker").getByRole("button", { name: /Digital Circuit/ }).click();
  await form.waitFor();
  assert.equal(await form.locator("input").nth(0).inputValue(), "Digital Circuit");
});

await step("switching back to Odd (one course) opens that course", async () => {
  await page.getByText("Odd Semester").first().click();
  await page.waitForFunction(() => document.querySelector("#course-form input")?.value !== "Digital Circuit");
  assert.notEqual(await form.locator("input").nth(0).inputValue(), "Digital Circuit");
});

await step("no page errors", async () => assert.deepEqual(problems, [], problems.join("\n")));
await browser.close();
server.kill();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll course-form semester checks passed");
process.exit(failed ? 1 : 0);
