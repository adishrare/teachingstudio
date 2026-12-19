/**
 * Real-browser test of Creative Design with a fake Supabase project that behaves like migration 079 (in memory):
 * a student shares an idea with a sponsor, parts and a tagged teacher; the group page lists the members and the supervisor;
 * another student asks to join and the lead accepts; a teacher sees the project as its supervisor.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const PORT = 4202;
const BASE = `http://localhost:${PORT}`;
const SB = "https://mockproj.supabase.co";
const SITE = "/tmp/ts-supabase-site";
if (process.env.REBUILD || !fs.existsSync(`${SITE}/creative`)) {
  fs.rmSync(SITE, { recursive: true, force: true });
  const hadOut = fs.existsSync("out");
  if (hadOut) fs.renameSync("out", "out.keep");
  const b = spawnSync("npx", ["next", "build"], { env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: SB, NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-test-key-for-browser-tests-only" }, encoding: "utf8" });
  if (b.status !== 0) { console.log(b.stdout.slice(-2000), b.stderr.slice(-2000)); if (hadOut && !fs.existsSync("out")) fs.renameSync("out.keep", "out"); process.exit(1); }
  fs.renameSync("out", SITE);
  if (hadOut) fs.renameSync("out.keep", "out");
}
const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT), SITE], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");

const PEOPLE = {
  riya: { id: "22222222-2222-4222-8222-222222222222", email: "riya@institute.edu.in", name: "Riya Sen", type: "student", department: "ECE" },
  arun: { id: "44444444-4444-4444-8444-444444444444", email: "arun@institute.edu.in", name: "Arun Das", type: "student", department: "CSE" },
  dr: { id: "55555555-5555-4555-8555-555555555555", email: "dr@institute.edu.in", name: "Dr. Mandal", type: "teacher", department: "ECE" },
};
const COURSE = "33333333-3333-4333-8333-333333333333";
// The database, in memory.
const db = { projects: [], needs: {}, last: null };
const roleOf = (p, uid) => (p.members.find((m) => m.userId === uid && m.role === "lead") ? "lead" : p.sups.includes(uid) ? "supervisor" : p.members.find((m) => m.userId === uid && m.status === "joined") ? "member" : p.members.find((m) => m.userId === uid) ? "requested" : null);
const rowOf = (p, uid) => ({ id: p.id, title: p.title, summary: p.summary, description: p.description, field: p.field, department: p.department, sponsorType: p.sponsorType, sponsorName: p.sponsorName,
  visibility: p.visibility, status: p.status, months: p.months, createdAt: "2026-12-20T00:00:00Z", updatedAt: "2026-12-20T00:00:00Z", createdBy: "Riya Sen", myRole: roleOf(p, uid),
  memberCount: p.members.filter((m) => m.status === "joined").length, supervisors: p.sups.map((s) => Object.values(PEOPLE).find((x) => x.id === s).name) });

async function newPage(who) {
  const me = PEOPLE[who];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  const now = Math.floor(Date.now() / 1000);
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: me.id, email: me.email, role: "authenticated", aud: "authenticated", exp: now + 3600, iat: now, session_id: "s" })}.sig`;
  const user = { id: me.id, aud: "authenticated", role: "authenticated", email: me.email, user_metadata: {}, app_metadata: {} };
  const session = { access_token: jwt, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: "r", user };
  await ctx.addInitScript((s) => localStorage.setItem("sb-mockproj-auth-token", JSON.stringify(s)), session);
  const page = await ctx.newPage();
  page.calls = [];
  page.problems = [];
  page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && page.problems.push(m.text()));
  page.on("pageerror", (e) => page.problems.push(`pageerror: ${e.message}`));
  page.on("dialog", (d) => d.accept());
  await page.route(`${SB}/**`, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const send = (body, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (p === "/auth/v1/user") return send(user);
    if (p === "/rest/v1/profiles") return send({ email: me.email, full_name: me.name, role: me.type });
    if (p === "/rest/v1/students") return send(me.type === "student" ? [{ name: me.name, institute_roll_no: "R1", university_roll_no: "U1" }] : []);
    if (p === "/rest/v1/courses") return send([{ id: COURSE, name: "Analog Circuit", code: "ECE 2101", section: "B" }]);
    if (!p.startsWith("/rest/v1/rpc/")) return send([]);
    const fn = p.slice("/rest/v1/rpc/".length);
    const a = req.postDataJSON() ?? {};
    if (!fn.startsWith("creative_")) return send(null);
    page.calls.push({ fn, a });
    const proj = db.projects.find((x) => x.id === a.p_id);
    switch (fn) {
      case "creative_who": return send({ ok: true, role: me.type, name: me.name, department: me.department, pendingRequests: db.projects.reduce((n, x) => n + (["lead", "supervisor"].includes(roleOf(x, me.id)) ? x.members.filter((m) => m.status === "requested").length : 0), 0) });
      case "creative_teachers": return send({ ok: true, teachers: [{ id: PEOPLE.dr.id, name: "Dr. Mandal", department: "ECE" }] });
      case "creative_list": return send({ ok: true, projects: db.projects.filter((x) => (a.p_scope === "mine" ? roleOf(x, me.id) : !roleOf(x, me.id) && x.visibility === "institute")).map((x) => rowOf(x, me.id)) });
      case "creative_save": {
        if (a.p_sponsor_type === "industry" && !a.p_sponsor_name.trim()) return send({ ok: false, error: "sponsor_name" });
        const x = { id: `proj-${db.projects.length + 1}`, title: a.p_title, summary: a.p_summary, description: a.p_description, field: a.p_field, department: a.p_department, sponsorType: a.p_sponsor_type,
          sponsorName: a.p_sponsor_name, visibility: a.p_visibility, status: "open", months: a.p_months, sups: a.p_teachers, members: [{ userId: me.id, name: me.name, role: "lead", status: "joined", department: a.p_department, message: "" }] };
        db.projects.push(x); return send({ ok: true, id: x.id });
      }
      case "creative_needs_save": db.needs[a.p_id] = a.p_needs; return send({ ok: true });
      case "creative_get": {
        if (!proj) return send({ ok: false, error: "not_found" });
        const r = roleOf(proj, me.id); const mgr = ["lead", "supervisor"].includes(r);
        return send({ ok: true, project: rowOf(proj, me.id), me: { role: r, participant: !!r && r !== "requested", manager: mgr, type: me.type },
          members: proj.members.filter((m) => m.status === "joined" || mgr), supervisors: proj.sups.map((s) => ({ userId: s, name: Object.values(PEOPLE).find((x) => x.id === s).name, department: "ECE" })),
          needs: db.needs[a.p_id] ?? [], notes: [] });
      }
      case "creative_join": proj.members.push({ userId: me.id, name: me.name, role: "member", status: "requested", department: a.p_department, message: a.p_message }); return send({ ok: true });
      case "creative_respond": { const m = proj.members.find((x) => x.userId === a.p_user); if (a.p_accept) m.status = "joined"; else proj.members.splice(proj.members.indexOf(m), 1); return send({ ok: true }); }
      default: return send({ ok: true });
    }
  });
  return page;
}

let failed = 0;
async function step(name, fn) { try { await fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message.split("\n").slice(0, 2).join(" ")}`); } }
const all = [];
console.log("Creative design with a fake database, in Chrome");

const riya = await newPage("riya"); all.push(riya);
await step("a student's left panel has Creative design, and the page starts empty", async () => {
  await riya.goto(`${BASE}/student/course/?id=${COURSE}`);
  const link = riya.getByTestId("side-creative");
  await link.waitFor();
  await link.click();
  await riya.waitForURL(/creative\/?$/);
  await riya.getByTestId("creative-empty").waitFor();
});
await step("an industry sponsor must be named before the idea is shared", async () => {
  await riya.getByTestId("creative-new").click();
  await riya.getByTestId("cd-title").fill("Solar panel that follows the sun");
  await riya.getByTestId("cd-sponsor-industry").check();
  await riya.getByTestId("cd-save").click();
  await riya.getByTestId("creative-form").getByRole("alert").waitFor();
  assert.match(await riya.getByTestId("creative-form").getByRole("alert").innerText(), /company/i);
});
await step("the idea is shared with parts, a sponsor and a tagged teacher", async () => {
  await riya.getByTestId("cd-summary").fill("A two-axis tracker built on a servo pair");
  await riya.getByTestId("cd-sponsor-name").fill("Acme Solar Ltd");
  await riya.getByTestId("needs-add").click();
  await riya.getByPlaceholder("Servo motor").fill("Servo motor");
  await riya.getByTestId("cd-teachers").getByLabel("Dr. Mandal").check();
  await riya.getByTestId("cd-save").click();
  await riya.getByTestId("cd-heading").waitFor();
  assert.equal(await riya.getByTestId("cd-heading").innerText(), "Solar panel that follows the sun");
  assert.match(await riya.getByTestId("cd-sponsor").innerText(), /Industry sponsored: Acme Solar Ltd/);
  const save = riya.calls.find((c) => c.fn === "creative_save").a;
  assert.deepEqual(save.p_teachers, [PEOPLE.dr.id]);
  assert.equal(save.p_sponsor_type, "industry");
  assert.equal(db.needs["proj-1"][0].item, "Servo motor");
});
await step("the group page lists the member and the tagged teacher as supervisor", async () => {
  await riya.getByTestId("cd-tab-members").click();
  const list = await riya.getByTestId("cd-members").innerText();
  assert.match(list, /Riya Sen/); assert.match(list, /Group lead/); assert.match(list, /Dr\. Mandal/);
  await riya.getByTestId("cd-tab-needs").click();
  assert.match(await riya.getByTestId("cd-needs").innerText(), /0 of 1 arranged/);
});

const arun = await newPage("arun"); all.push(arun);
await step("a student from another department sees the open idea and asks to join", async () => {
  await arun.goto(`${BASE}/creative/`);
  await arun.getByTestId("creative-tab-open").click();
  await arun.getByTestId("creative-card").getByText("Solar panel that follows the sun").click();
  await arun.getByTestId("cd-join").waitFor();
  await arun.getByTestId("cd-join-send").click();
  await arun.getByTestId("cd-requested").waitFor();
  assert.equal(arun.calls.find((c) => c.fn === "creative_join").a.p_department, "CSE");
});
await step("the lead sees the request and accepts; the new member's name joins the list", async () => {
  await riya.goto(`${BASE}/creative/`);
  await riya.getByTestId("creative-pending").waitFor();
  await riya.getByTestId("creative-card").first().getByRole("link").click();
  await riya.getByTestId("cd-tab-members").click();
  await riya.getByTestId("cd-accept").click();
  await riya.getByTestId("cd-member-list").getByText("Arun Das").waitFor();
  assert.match(await riya.getByTestId("cd-member-list").innerText(), /CSE/);
});

const dr = await newPage("dr"); all.push(dr);
await step("the tagged teacher finds the project under Creative design and is its supervisor", async () => {
  await dr.goto(`${BASE}/creative/`);
  const card = dr.getByTestId("creative-card");
  await card.waitFor();
  assert.match(await card.innerText(), /Supervisor/);
  assert.equal(await dr.getByTestId("creative-new").count(), 0); // teachers do not share ideas, they supervise
});
await step("no security-policy violations or page errors", async () => assert.deepEqual(all.flatMap((p) => p.problems), []));
await browser.close(); server.kill();
if (failed) { console.log(`${failed} check(s) failed`); process.exit(1); }
console.log("All creative design (live) checks passed");
