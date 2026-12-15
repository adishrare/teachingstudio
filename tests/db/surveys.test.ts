/** Migration 060: surveys and curriculum feedback. Runs only when TEST_DATABASE_URL is set. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip;
let db: Client;
let dropDb: (() => Promise<void>) | undefined;
const sql = (text: string, params: unknown[] = []) => db.query(text, params);
async function rpc(user: string | null, fn: string, args: unknown[] = [], aal = "aal2") {
  await sql("begin");
  try {
    await sql(`set local role ${user ? "authenticated" : "anon"}`);
    await sql("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)", [user ?? "", JSON.stringify(user ? { sub: user, aal } : {})]);
    const r = (await sql(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args)).rows[0].r;
    await sql("commit");
    return r;
  } catch (e) {
    await sql("rollback");
    throw e;
  }
}
const signUp = async (email: string) => (await sql("insert into auth.users (email, raw_user_meta_data) values ($1, '{}') returning id", [email])).rows[0].id as string;
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

d("Surveys and curriculum feedback (migration 060)", () => {
  let IA: string, HOD: string, OTHER: string, COORD: string, STU: string, STU2: string;
  let prog: string;
  beforeAll(async () => {
    const f = await freshDatabase();
    db = f.db; dropDb = f.drop;
    await sql("create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null)");
    IA = await signUp("ia@i.edu"); HOD = await signUp("hod@i.edu"); OTHER = await signUp("other@i.edu"); COORD = await signUp("coord@i.edu"); STU = await signUp("s1@i.edu"); STU2 = await signUp("s2@i.edu");
    await sql("update public.profiles set department = 'ECE', role = 'teacher' where id in ($1, $2)", [HOD, IA]);
    await sql("update public.profiles set department = 'CSE', role = 'teacher' where id in ($1, $2)", [OTHER, COORD]);
    await sql("update public.profiles set role = 'student' where id in ($1, $2)", [STU, STU2]);
    await sql("select public.adm_provision('ia@i.edu', 'institute_admin')");
    await sql("select public.adm_provision('hod@i.edu', 'dept_admin', 'ECE')");
    await sql("select public.adm_provision('other@i.edu', 'dept_admin', 'CSE')");
    await rpc(IA, "adm_appoint_coordinator", ["coord@i.edu", null]);
    prog = ((await rpc(IA, "adm_programme_save", [null, "ECE", "B.Tech ECE", "BTECE", "UG", "R22"])) as R).id;
    await rpc(IA, "adm_outcomes_save", [prog, JSON.stringify([{ code: "PO1", statement: "a" }, { code: "PO2", statement: "b" }, { code: "PSO1", statement: "d" }])]);
    // two students on the roster: one in semester 8, one in semester 6
    await sql("insert into public.student_roster (department, institute_roll_no, name, programme_code, semester_no) values ('ECE', 'R8', 'A', 'BTECE', 8), ('ECE', 'R6', 'B', 'BTECE', 6)");
    const teacher = HOD;
    await sql("insert into public.students (user_id, name, institute_roll_no, university_roll_no, email, created_by) values ($1, 'A', 'R8', 'U8', 's1@i.edu', $3), ($2, 'B', 'R6', 'U6', 's2@i.edu', $3)", [STU, STU2, teacher]);
  });
  afterAll(async () => { await db?.end(); await dropDb?.(); });

  const mk = async (kind: string, year = "2026-2027", q: string[] = ["What should improve?"]) => ((await rpc(HOD, "adm_survey_save", [prog, kind, year, `${kind} survey`, "Intro", kind === "exit" ? 8 : null, JSON.stringify(q)])) as R).id as string;

  it("creating, access and the programme outcomes it is built on", async () => {
    expect(await rpc(HOD, "adm_survey_save", [prog, "alumni", "2026", "x", "", null, "[]"])).toMatchObject({ ok: false, error: "invalid" });
    expect(await rpc(HOD, "adm_survey_save", [prog, "exit", "2026-2027", "x", "", null, "[]"])).toMatchObject({ ok: false, error: "invalid" });   // exit needs a final semester
    expect(await rpc(OTHER, "adm_survey_save", [prog, "alumni", "2026-2027", "x", "", null, "[]"])).toMatchObject({ denied: "department" });
    const id = await mk("alumni");
    const list = (await rpc(COORD, "adm_surveys", [prog])) as R[];
    expect(list.map((s) => s.id)).toContain(id);
    expect(list.find((s) => s.id === id)!.results.responses).toBe(0);
    expect(await rpc(COORD, "adm_survey_status", [id, "open"])).toMatchObject({ denied: expect.any(String) });
    expect(await rpc(OTHER, "adm_surveys", [prog])).toMatchObject({ denied: "department" });
  });

  it("alumni survey: consent needed, contacts encrypted, single-use link, anonymous answers, low response mark", async () => {
    const id = await mk("alumni");
    expect(await rpc(HOD, "adm_survey_invite_add", [id, "Asha", "TCS", "asha@x.com", false])).toMatchObject({ ok: false, error: "consent" });
    expect(await rpc(HOD, "adm_survey_invite_add", [id, "Asha", "TCS", "bad", true])).toMatchObject({ ok: false, error: "invalid" });
    const inv = (await rpc(HOD, "adm_survey_invite_add", [id, "Asha Roy", "TCS", "Asha@X.com", true])) as R;
    expect(inv.token).toHaveLength(48);
    expect(await rpc(HOD, "adm_survey_invite_add", [id, "Asha Roy", "TCS", "asha@x.com", true])).toMatchObject({ ok: false, error: "duplicate" });
    // stored encrypted, the token only as a hash
    const raw = (await sql("select name_enc, email_enc, token_hash from public.survey_invites where id = $1", [inv.id])).rows[0];
    expect(Buffer.from(raw.email_enc).includes(Buffer.from("asha@x.com"))).toBe(false);
    expect(raw.token_hash).not.toBe(inv.token);
    const seen = (await rpc(HOD, "adm_survey_invites", [id])) as R[];
    expect(seen[0]).toMatchObject({ name: "Asha Roy", org: "TCS", email: "asha@x.com", sentAt: null });
    expect(await rpc(COORD, "adm_survey_invites", [id])).toMatchObject({ denied: expect.any(String) });
    // not open yet
    expect(await rpc(null, "survey_public_get", [inv.token])).toMatchObject({ ok: false, error: "closed" });
    await rpc(HOD, "adm_survey_status", [id, "open"]);
    const pub = (await rpc(null, "survey_public_get", [inv.token])) as R;
    expect(pub).toMatchObject({ ok: true, kind: "alumni", programme: "B.Tech ECE" });
    expect(pub.outcomes.map((o: R) => o.code)).toEqual(["PO1", "PO2", "PSO1"]);
    expect(await rpc(null, "survey_public_get", ["x".repeat(48)])).toMatchObject({ ok: false, error: "link" });
    expect(await rpc(null, "survey_public_submit", [inv.token, JSON.stringify({ PO1: 4 }), "{}"])).toMatchObject({ ok: false, error: "invalid" });
    expect(await rpc(null, "survey_public_submit", [inv.token, JSON.stringify({ PO9: 2 }), "{}"])).toMatchObject({ ok: false, error: "invalid" });
    expect(await rpc(null, "survey_public_submit", [inv.token, JSON.stringify({ PO1: 3, PO2: 2 }), JSON.stringify({ q1: "More labs", zzz: "ignored" })])).toEqual({ ok: true });
    expect(await rpc(null, "survey_public_submit", [inv.token, JSON.stringify({ PO1: 1 }), "{}"])).toMatchObject({ ok: false, error: "answered" });
    expect(await rpc(null, "survey_public_get", [inv.token])).toMatchObject({ ok: false, error: "answered" });
    // the answer is not linked to the person
    const cols = (await sql("select column_name from information_schema.columns where table_name = 'survey_responses'")).rows.map((r) => r.column_name);
    expect(cols).not.toContain("invite_id");
    const res = ((await rpc(COORD, "adm_surveys", [prog])) as R[]).find((s) => s.id === id)!;
    expect(res).toMatchObject({ invited: 1, sent: 0 });
    expect(res.results).toMatchObject({ responses: 1, lowResponse: true, limit: 10 });
    expect(res.results.outcomes.find((o: R) => o.code === "PO1")).toMatchObject({ n: 1, mean: 3 });
    expect(res.results.outcomes.find((o: R) => o.code === "PSO1")).toMatchObject({ n: 0, mean: null });
    expect(res.results.comments).toHaveLength(1);
  });

  it("tracking: sent, reminders, relink, and the low-response limit is the department's", async () => {
    const id = await mk("employer");
    const a = (await rpc(HOD, "adm_survey_invite_add", [id, "E1", "Org", "e1@x.com", true])) as R;
    await rpc(HOD, "adm_survey_status", [id, "open"]);
    await rpc(HOD, "adm_survey_invite_mark", [a.id, "sent"]);
    await rpc(HOD, "adm_survey_invite_mark", [a.id, "reminded"]);
    await rpc(HOD, "adm_survey_invite_mark", [a.id, "reminded"]);
    const s = ((await rpc(HOD, "adm_surveys", [prog])) as R[]).find((x) => x.id === id)!;
    expect(s).toMatchObject({ invited: 1, sent: 1, reminders: 2 });
    const re = (await rpc(HOD, "adm_survey_invite_relink", [a.id])) as R;
    expect(await rpc(null, "survey_public_get", [a.token])).toMatchObject({ ok: false, error: "link" });
    expect(await rpc(null, "survey_public_get", [re.token])).toMatchObject({ ok: true });
    await rpc(null, "survey_public_submit", [re.token, JSON.stringify({ PO1: 2 }), "{}"]);
    expect(await rpc(HOD, "adm_survey_invite_relink", [a.id])).toMatchObject({ ok: false, error: "answered" });
    expect(await rpc(HOD, "adm_gap_settings_save", ["ECE", 3, 1.5, 2, 1, 1])).toEqual({ ok: true });
    const t = ((await rpc(HOD, "adm_surveys", [prog])) as R[]).find((x) => x.id === id)!;
    expect(t.results).toMatchObject({ responses: 1, lowResponse: false, limit: 1 });
    await rpc(HOD, "adm_gap_settings_save", ["ECE", 3, 1.5, 2, 1, 10]);
    // contacts are wiped only when closed
    expect(await rpc(HOD, "adm_survey_purge_contacts", [id])).toMatchObject({ ok: false, error: "open" });
    await rpc(HOD, "adm_survey_status", [id, "closed"]);
    expect(await rpc(HOD, "adm_survey_purge_contacts", [id])).toMatchObject({ ok: true, wiped: 1 });
    expect(((await rpc(HOD, "adm_survey_invites", [id])) as R[])[0]).toMatchObject({ name: null, email: null, hasLink: false });
    expect(await rpc(null, "survey_public_get", [re.token])).toMatchObject({ ok: false, error: "link" });
  });

  it("exit survey: only final-year students of the programme, once, anonymously, and not by link", async () => {
    const id = await mk("exit");
    expect(await rpc(HOD, "adm_survey_invite_add", [id, "x", "y", "x@y.com", true])).toMatchObject({ ok: false, error: "exit_in_app" });
    expect(await rpc(STU, "survey_my_open")).toEqual([]);                                   // not open yet
    await rpc(HOD, "adm_survey_status", [id, "open"]);
    expect(((await rpc(STU, "survey_my_open")) as R[]).map((x) => x.id)).toEqual([id]);     // semester 8
    expect(await rpc(STU2, "survey_my_open")).toEqual([]);                                  // semester 6
    await expect(rpc(null, "survey_my_open")).rejects.toThrow(/permission denied/);
    expect(await rpc(STU2, "survey_submit_exit", [id, JSON.stringify({ PO1: 2 }), "{}"])).toMatchObject({ ok: false, error: "not_open" });
    expect(await rpc(STU, "survey_submit_exit", [id, JSON.stringify({ PO1: 9 }), "{}"])).toMatchObject({ ok: false, error: "invalid" });
    expect(await rpc(STU, "survey_submit_exit", [id, JSON.stringify({ PO1: 3, PSO1: 1 }), "{}"])).toEqual({ ok: true });
    expect(await rpc(STU, "survey_submit_exit", [id, JSON.stringify({ PO1: 3 }), "{}"])).toMatchObject({ ok: false, error: "not_open" });
    expect(await rpc(STU, "survey_my_open")).toEqual([]);
    expect(((await sql("select count(*)::int n from public.survey_responses where survey_id = $1", [id])).rows[0]).n).toBe(1);
    expect(await rpc(HOD, "adm_survey_delete", [id])).toMatchObject({ ok: false, error: "has_responses" });
  });

  it("the tables are closed to direct access", async () => {
    await sql("begin");
    await sql("set local role authenticated");
    for (const t of ["surveys", "survey_invites", "survey_responses", "survey_key", "curriculum_feedback"]) {
      await expect(sql(`select 1 from public.${t}`)).rejects.toThrow(/permission denied/);
      await sql("rollback"); await sql("begin"); await sql("set local role authenticated");
    }
    await sql("rollback");
  });

  it("curriculum feedback: dated entries with the POs concerned", async () => {
    const r = (await rpc(HOD, "adm_feedback_save", [prog, null, "2026-11-20", "Board of Studies", "Dr A, Mr B", "Add a VLSI lab; more design problems", ["PO3", "PO1", "PSO1"]])) as R;
    expect(r.ok).toBe(true);
    let list = (await rpc(COORD, "adm_feedback", [prog])) as R[];
    expect(list[0]).toMatchObject({ forum: "Board of Studies", heldOn: "2026-11-20", poCodes: ["PO1", "PSO1"] });   // PO3 does not exist in the programme
    expect(await rpc(HOD, "adm_feedback_save", [prog, r.id, "2026-11-21", "Industry panel", "", "Updated", []])).toMatchObject({ ok: true });
    expect(await rpc(HOD, "adm_feedback_save", [prog, null, "2026-11-21", "", "", "x", []])).toMatchObject({ ok: false, error: "invalid" });
    expect(await rpc(COORD, "adm_feedback_save", [prog, null, "2026-11-21", "x", "", "x", []])).toMatchObject({ denied: expect.any(String) });
    list = (await rpc(HOD, "adm_feedback", [prog])) as R[];
    expect(list[0]).toMatchObject({ forum: "Industry panel", points: "Updated" });
    expect(await rpc(OTHER, "adm_feedback_delete", [r.id])).toMatchObject({ denied: "department" });
    expect(await rpc(HOD, "adm_feedback_delete", [r.id])).toEqual({ ok: true });
    expect(await rpc(HOD, "adm_feedback", [prog])).toEqual([]);
  });
});
