/** Real-browser test: copying check, slow/fast lists, remedies, highlight comments, and the dashboard counts. */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { openSection } from "./sidebar.mjs";

const PORT = 4205;
const BASE = `http://localhost:${PORT}`;
const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1366, height: 1400 } });
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));
let failed = 0;
async function step(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); }
  catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message.split("\n").slice(0, 6).join("\n    ")}`); }
}
console.log("Assignments: copying check, learners, remedies, highlights");
await page.goto(`${BASE}/login/`);
await page.evaluate(() => {
  localStorage.clear();
  localStorage.setItem("ts_demo_session", JSON.stringify({ email: "t@institute.edu.in", fullName: "Dr. Pilot Faculty", role: "teacher" }));
});
await page.goto(`${BASE}/dashboard/`);
await page.waitForTimeout(800);

const SAME = "The transfer function of a first order low pass filter is obtained by applying Kirchhoff voltage law to the series resistor and capacitor loop then taking the Laplace transform of every term and dividing the output by the input to get one over one plus s R C";
const OTHER = "To find the response of an RC network one writes the node equations and uses the Laplace domain and solves for the ratio which gives a pole at minus one over R C with a gain of unity at DC for the circuit shown here";
const seeded = await page.evaluate(([SAME, OTHER]) => {
  const s = JSON.parse(localStorage.getItem("ts_workspace_state_v1"));
  const counts = {};
  for (const x of s.students) counts[x.courseId] = (counts[x.courseId] ?? 0) + 1;
  const courseId = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
  const studs = s.students.filter((x) => x.courseId === courseId).slice(0, 3);
  const co = s.courseOutcomes.find((c) => c.courseId === courseId);
  const mkQ = (id) => ({ id, prompt: "Derive the transfer function of the RC filter.", coId: co.id, bloomLevel: 4, verb: "derive", marks: 10, modelAnswer: "KVL then Laplace" });
  const mkA = (id, title, due, st) => ({ id, courseId, title, mode: "written", instructions: "", releaseAt: "2026-01-01T10:00", dueAt: due, allowLate: false, latePenaltyPct: 0, deliveryType: "all", state: st, questions: [mkQ(id + "q")] });
  const target = mkA("e2e-a0", "E2E closed", "2026-02-01T10:00", "under_evaluation");
  const pub = ["e2e-p1", "e2e-p2", "e2e-p3"].map((id, i) => mkA(id, `E2E published ${i + 1}`, `2026-03-0${i + 1}T10:00`, "results_published"));
  const subs = [];
  const evs = [];
  const texts = [SAME, SAME.replace("first order", "1st order"), OTHER];
  studs.forEach((st, i) => subs.push({ id: `e2e-s0-${i}`, assignmentId: "e2e-a0", questionId: "e2e-a0q", studentId: st.id, answerText: texts[i], status: "submitted", pasteAttempts: 0, savedAt: "" }));
  for (const a of pub) studs.forEach((st, i) => {
    const id = `${a.id}-${i}`;
    subs.push({ id, assignmentId: a.id, questionId: a.questions[0].id, studentId: st.id, answerText: "answer", status: "submitted", pasteAttempts: 0, savedAt: "" });
    evs.push({ submissionId: id, marks: i === 0 ? 1 : 9, comment: "", proposedBy: "teacher", acceptedAt: "t" });
  });
  s.assignments.push(target, ...pub);
  s.assignmentSubmissions.push(...subs);
  s.assignmentEvaluations.push(...evs);
  localStorage.setItem("ts_workspace_state_v1", JSON.stringify(s));
  return { courseId, slow: studs[0].name, a: studs[0].name, b: studs[1].name };
}, [SAME, OTHER]);
await page.goto(`${BASE}/course/?id=${seeded.courseId}`);
await openSection(page, "Assignments");
const openResults = async () => {
  const card = page.locator("div").filter({ hasText: "E2E closed" }).filter({ has: page.getByRole("button", { name: /Results/ }) }).last();
  await card.getByRole("button", { name: /Results/ }).click();
};

await step("the copying check flags the two near-identical answers and not the independent one", async () => {
  await openResults();
  await page.getByRole("region", { name: "Copying check" }).waitFor();
  await page.getByText(/1 pair flagged/).waitFor();
  const body = await page.getByRole("region", { name: "Copying check" }).innerText();
  assert.match(body, new RegExp(seeded.a));
  assert.match(body, new RegExp(seeded.b));
  assert.match(body, /no mark is changed/);
});
await step("opening a flag shows both answers with the shared passage highlighted", async () => {
  await page.getByRole("button", { name: /similar/ }).first().click();
  await page.locator("mark").first().waitFor();
  assert.ok((await page.locator("mark").count()) >= 2);
});
await step("slow and fast learners are listed from the published assignments", async () => {
  const sec = page.getByRole("region", { name: "Slow and fast learners" });
  await sec.waitFor();
  assert.match(await sec.innerText(), new RegExp(`Slow in assignments only: 1[\\s\\S]*${seeded.slow}`));
});
await step("remedies are offered for the slow learner and fail kindly offline", async () => {
  const sec = page.getByRole("region", { name: "Remedies for slow learners" });
  await sec.getByText(seeded.slow).first().waitFor();
  await sec.getByRole("button", { name: "Draft remedies with AI" }).click();
  await sec.getByText(/needs the online system/).waitFor();
});
await step("a drafted remedy can go as an assignment, a retest or study notes, none labelled remedial", async () => {
  const slowId = await page.evaluate((name) => JSON.parse(localStorage.getItem("ts_workspace_state_v1")).students.find((x) => x.name === name).id, seeded.slow);
  // The AI is offline in this demo, so a draft is put where the page keeps its drafts for the session.
  await page.evaluate(([courseId, slowId]) => {
    const topic = JSON.parse(localStorage.getItem("ts_workspace_state_v1")).topics.find((t) => t.courseId === courseId && t.kind !== "lab");
    sessionStorage.setItem(`ts_remedy_drafts_${courseId}`, JSON.stringify({
      [slowId]: { i: 0, idea: "Apply Kirchhoff voltage law before taking the Laplace transform", practice: [
        { q: "Write the loop equation of a series RC circuit and transform it.", bl: 3, m: 4, a: "v = iR + (1/C) integral i dt" },
        { q: "Find the pole of the RC low pass transfer function.", bl: 3, m: 3, a: "s = -1/RC" },
      ], revisit: topic ? [topic.id] : [] },
    }));
  }, [seeded.courseId, slowId]);
  await page.goto(`${BASE}/course/?id=${seeded.courseId}`);
  await openSection(page, "Assignments");
  await openResults();
  const sec = page.getByRole("region", { name: "Remedies for slow learners" });
  await sec.getByText("Apply Kirchhoff voltage law").waitFor();
  await sec.getByRole("button", { name: `Send as assignment to ${seeded.slow}` }).click();
  await sec.getByText("Sent as an assignment").waitFor();
  await sec.getByRole("button", { name: `Set as retest to ${seeded.slow}` }).click();
  await sec.getByText("Retest set").waitFor();
  await sec.getByRole("button", { name: `Send as study notes to ${seeded.slow}` }).click();
  await sec.getByText("Notes sent").waitFor();
  await page.waitForTimeout(500);
  const s = await page.evaluate(() => JSON.parse(localStorage.getItem("ts_workspace_state_v1")));
  const a = s.assignments.find((x) => x.mode === "remedial");
  assert.match(a.title, /^Practice: CO/);
  assert.deepEqual(s.assignmentTargets.filter((t) => t.assignmentId === a.id).map((t) => t.studentId), [slowId]);
  const t = s.tests.find((x) => x.forStudentIds?.length);
  assert.match(t.name, /^Practice test: CO/);
  assert.deepEqual(t.forStudentIds, [slowId]);
  assert.equal(t.fullMarks, 7);
  const n = s.materials.find((x) => x.audience?.length);
  assert.match(n.title, /^Revision notes: CO/);
  assert.deepEqual(n.audience, [slowId]);
  assert.equal(n.visibility, "visible");
  for (const text of [a.title, a.instructions, t.name, n.title, n.noteText]) assert.doesNotMatch(text, /remedial/i);
});
await step("the retest shows in Tests for that student only and the notes in Study materials", async () => {
  await openSection(page, "Tests");
  await page.getByRole("tab", { name: /Practice test: CO/ }).click();
  await page.getByText(/retest for 1 student, not counted in the class average/).waitFor();
  assert.match(await page.getByText(/Appeared:/).innerText(), /Appeared: 1/);
  await openSection(page, "Study materials");
  await page.getByText(/Revision notes: CO/).first().waitFor();
  await page.getByText(/Visible to 1 student/).first().waitFor();
});
await step("a comment can be attached to highlighted text and is kept with the evaluation", async () => {
  await page.goto(`${BASE}/course/?id=${seeded.courseId}`);
  await openSection(page, "Assignments");
  const card = page.locator("div").filter({ hasText: "E2E closed" }).filter({ has: page.getByRole("button", { name: "Evaluate" }) }).last();
  await card.getByRole("button", { name: "Evaluate" }).click();
  await page.getByRole("button", { name: /^(submitted|AI:)/ }).first().click();
  await page.getByText(/Comment on parts of this answer/).click();
  const box = page.getByTestId("highlight-text");
  await box.waitFor();
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="highlight-text"]');
    const node = el.firstChild.firstChild;
    const r = document.createRange();
    r.setStart(node, 4);
    r.setEnd(node, 12);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await page.getByLabel("Comment on the selected text").fill("Name the law you are using");
  await page.getByRole("button", { name: "Comment on selection" }).click();
  await page.getByRole("list", { name: "Comments on this answer" }).waitFor();
  await page.waitForTimeout(500);
  const hl = await page.evaluate(() => JSON.parse(localStorage.getItem("ts_workspace_state_v1")).assignmentEvaluations.filter((e) => e.highlights?.length));
  assert.equal(hl.length, 1);
  assert.equal(hl[0].highlights[0].comment, "Name the law you are using");
  assert.equal(hl[0].highlights[0].end - hl[0].highlights[0].start, 8);
});
await step("an empty comment or no selection is refused with a reason", async () => {
  await page.getByLabel("Comment on the selected text").fill("");
  await page.getByRole("button", { name: "Comment on selection" }).click();
  await page.getByRole("alert").filter({ hasText: /Select some|Write the comment/ }).waitFor();
});
await step("the course dashboard counts slow and fast learners", async () => {
  await page.goto(`${BASE}/course/?id=${seeded.courseId}`);
  await page.getByText("Slow learners").first().waitFor();
  assert.match(await page.locator("body").innerText(), /consistently slow/);
});
await step("no security-policy violations or page errors", async () => {
  assert.deepEqual(problems, [], problems.join("\n"));
});
await browser.close();
server.kill();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll assignment 3b checks passed");
process.exit(failed ? 1 : 0);
