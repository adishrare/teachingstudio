/** Migration 061: programme attainment, targets, candidate gaps, register, actions, impact, teacher proposals, University log. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip;
let db: Client;
let dropDb: (() => Promise<void>) | undefined;
const sql = (text: string, params: unknown[] = []) => db.query(text, params);
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
async function rpc(user: string, fn: string, args: unknown[] = [], aal = "aal2") {
  await sql("begin");
  try {
    await sql("set local role authenticated");
    await sql("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)", [user, JSON.stringify({ sub: user, aal })]);
    const r = (await sql(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args)).rows[0].r;
    await sql("commit");
    return r;
  } catch (e) { await sql("rollback"); throw e; }
}
const signUp = async (email: string) => (await sql("insert into auth.users (email, raw_user_meta_data) values ($1, '{}') returning id", [email])).rows[0].id as string;

d("Gap analysis and register (migration 061)", () => {
  let IA: string, HOD: string, T: string, T2: string, OTHER: string, COORD: string;
  let prog: string;
  const sems = new Map<string, string>();
  async function course(teacher: string, code: string, year: string, maps: [string, number][], published: [string, number][]) {
    const off = (await sql("insert into public.course_offerings (department, programme_id, academic_year, semester_no, course_code, section) values ('ECE', $1, $2, 5, $3, 'A') returning id", [prog, year, code])).rows[0].id;
    const key = teacher + year;
    if (!sems.has(key)) {
      const ay = (await sql("insert into public.academic_years (teacher_id, label) values ($1, $2) returning id", [teacher, year])).rows[0].id;
      sems.set(key, (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, $2, 'Odd', '2026-07-15') returning id", [ay, teacher])).rows[0].id);
    }
    const c = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study, section, offering_id) values ($1, $2, $3, $4, 5, 3, 'A', $5) returning id", [sems.get(key), teacher, `Course ${code}`, code, off])).rows[0].id as string;
    const co = (await sql("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO1', 'x', 3) returning id", [c])).rows[0].id;
    let n = 0;
    for (const [po, s] of maps) {
      const id = (await sql("insert into public.program_outcomes (course_id, code, statement, kind, sort_order) values ($1, $2, 'p', 'PO', $3) returning id", [c, po, ++n])).rows[0].id;
      await sql("insert into public.co_po_maps (co_id, po_id, course_id, strength) values ($1, $2, $3, $4)", [co, id, c, s]);
    }
    if (published.length) expect(await rpc(teacher, "publish_course_attainment", [c, JSON.stringify(published.map(([code, level]) => ({ code, level, mapped: 1 })))])).toMatchObject({ ok: true });
    return c;
  }
  beforeAll(async () => {
    const f = await freshDatabase(); db = f.db; dropDb = f.drop;
    await sql("create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null)");
    IA = await signUp("ia@i.edu"); HOD = await signUp("hod@i.edu"); T = await signUp("t@i.edu"); T2 = await signUp("t2@i.edu"); OTHER = await signUp("other@i.edu"); COORD = await signUp("coord@i.edu");
    await sql("update public.profiles set department = 'ECE', role = 'teacher' where id in ($1, $2, $3, $4)", [HOD, IA, T, T2]);
    await sql("update public.profiles set department = 'CSE', role = 'teacher' where id in ($1, $2)", [OTHER, COORD]);
    await sql("select public.adm_provision('ia@i.edu', 'institute_admin')");
    await sql("select public.adm_provision('hod@i.edu', 'dept_admin', 'ECE')");
    await sql("select public.adm_provision('other@i.edu', 'dept_admin', 'CSE')");
    await rpc(IA, "adm_appoint_coordinator", ["coord@i.edu", null]);
    prog = ((await rpc(IA, "adm_programme_save", [null, "ECE", "B.Tech ECE", "BTECE", "UG", "R22"])) as R).id;
    await rpc(IA, "adm_outcomes_save", [prog, JSON.stringify([{ code: "PO1", statement: "a" }, { code: "PO2", statement: "b" }, { code: "PO3", statement: "c" }])]);
    // 2026-2027: PO1 high, PO2 low (below 2), PO3 unpublished
    await course(T, "EC501", "2026-2027", [["PO1", 3], ["PO2", 2]], [["PO1", 2.6], ["PO2", 1.2]]);
    await course(T, "EC502", "2026-2027", [["PO1", 2], ["PO2", 1]], [["PO1", 2.4], ["PO2", 1.4]]);
    // 2027-2028 for impact
    await course(T, "EC501", "2027-2028", [["PO1", 3], ["PO2", 2]], [["PO1", 2.7], ["PO2", 2.3]]);
  });
  afterAll(async () => { await db?.end(); await dropDb?.(); });

  it("a teacher publishes only their own, linked courses", async () => {
    const c = (await sql("select id from public.courses where code = 'EC501' limit 1")).rows[0].id;
    expect(await rpc(T2, "publish_course_attainment", [c, "[]"])).toMatchObject({ ok: false, error: "not_yours" });
    expect(await rpc(T, "publish_course_attainment", [c, JSON.stringify([{ code: "PO1", level: 5 }])])).toMatchObject({ ok: true, published: 0 });
    const c2 = await course(T, "EC999", "2026-2027", [], []);
    await sql("update public.courses set offering_id = null where id = $1", [c2]);
    expect(await rpc(T, "publish_course_attainment", [c2, "[]"])).toMatchObject({ ok: false, error: "unlinked" });
    // restore the first course's levels
    await rpc(T, "publish_course_attainment", [c, JSON.stringify([{ code: "PO1", level: 2.6, mapped: 1 }, { code: "PO2", level: 1.2, mapped: 1 }])]);
  });

  it("programme attainment: mean of course levels, then weighted with the surveys that have enough responses", async () => {
    let a = (await rpc(HOD, "adm_attainment", [prog, "2026-2027"])) as R;
    const by = (x: R) => Object.fromEntries(x.outcomes.map((o: R) => [o.code, o]));
    expect(by(a).PO1).toMatchObject({ direct: 2.5, courses: 2, combined: 2.5 });
    expect(by(a).PO2).toMatchObject({ direct: 1.3, combined: 1.3 });
    expect(by(a).PO3).toMatchObject({ direct: null, combined: null });
    // 12 exit responses rating PO2 = 3 (enough), 3 alumni responses (low response, shown not combined)
    const ex = (await sql("insert into public.surveys (programme_id, kind, academic_year, title, final_semester, outcomes, status) values ($1, 'exit', '2026-2027', 'e', 8, '[{\"code\":\"PO2\",\"kind\":\"PO\",\"statement\":\"b\"}]', 'closed') returning id", [prog])).rows[0].id;
    for (let i = 0; i < 12; i++) await sql("insert into public.survey_responses (survey_id, ratings) values ($1, '{\"PO2\": 3}')", [ex]);
    const al = (await sql("insert into public.surveys (programme_id, kind, academic_year, title, outcomes, status) values ($1, 'alumni', '2026-2027', 'a', '[]', 'closed') returning id", [prog])).rows[0].id;
    for (let i = 0; i < 3; i++) await sql("insert into public.survey_responses (survey_id, ratings) values ($1, '{\"PO2\": 1}')", [al]);
    a = (await rpc(COORD, "adm_attainment", [prog, "2026-2027"])) as R;
    expect(by(a).PO2.exit).toMatchObject({ mean: 3, n: 12, low: false });
    expect(by(a).PO2.alumni).toMatchObject({ mean: 1, n: 3, low: true });
    expect(by(a).PO2.combined).toBe(1.51);   // (1.3 x 70 + 3 x 10) / 80 = 1.5125; the low-response alumni survey is left out
  });

  it("targets: direct per outcome, or the mean capped; only the head of the department writes", async () => {
    expect(await rpc(COORD, "adm_targets_save", [prog, "2026-2027", "direct", 2, "{}"])).toMatchObject({ denied: expect.any(String) });
    expect(await rpc(OTHER, "adm_targets_save", [prog, "2026-2027", "direct", 2, "{}"])).toMatchObject({ denied: "department" });
    expect(await rpc(HOD, "adm_targets_save", [prog, "2026-2027", "bad", 2, "{}"])).toMatchObject({ ok: false, error: "invalid" });
    await rpc(HOD, "adm_targets_save", [prog, "2026-2027", "direct", 2, JSON.stringify({ PO1: 2, PO2: 2, PO3: 2, PO9: 3, PO3x: "x" })]);
    const a = (await rpc(HOD, "adm_attainment", [prog, "2026-2027"])) as R;
    expect(a.outcomes.map((o: R) => [o.code, o.target, o.below])).toEqual([["PO1", 2, false], ["PO2", 2, true], ["PO3", 2, false]]);
  });

  it("candidate gaps with evidence from attainment, coverage, surveys and feedback; a rejected one is not proposed again", async () => {
    expect(await rpc(COORD, "adm_gaps_refresh", [prog, "2026-2027"])).toMatchObject({ denied: expect.any(String) });
    await rpc(HOD, "adm_feedback_save", [prog, null, "2026-11-20", "Board of Studies", "Dr A", "Add embedded systems content", ["PO2"]]);
    await rpc(HOD, "adm_feedback_save", [prog, null, "2025-11-20", "Industry panel", "", "Old point in another year", ["PO1"]]);
    const r = (await rpc(HOD, "adm_gaps_refresh", [prog, "2026-2027"])) as R;
    expect(r.ok).toBe(true);
    const list = (await rpc(HOD, "adm_gaps", [prog, "2026-2027"])) as R[];
    const keys = list.map((g) => `${g.source}:${g.poCodes.join("+")}`).sort();
    expect(keys).toContain("attainment:PO2");
    expect(keys).toContain("coverage:PO3");
    expect(keys).toContain("feedback:PO2");
    expect(keys).not.toContain("feedback:PO1");
    expect(keys).toContain("survey:PO2");        // the exit survey rated PO2 at 3, so only the alumni one (low response) is below 2; shown with its flag
    const att = list.find((g) => g.source === "attainment")!;
    expect(att).toMatchObject({ decision: "candidate", seq: expect.any(Number), evidence: { target: 2 } });
    expect(att.evidence.attainment.combined).toBe(1.51);
    expect(await rpc(HOD, "adm_gaps_refresh", [prog, "2026-2027"])).toMatchObject({ ok: true, new: 0 });   // nothing duplicated
    // decisions need a reason, and a class when confirming
    expect(await rpc(HOD, "adm_gap_decide", [att.id, "confirm", "", "delivery"])).toMatchObject({ ok: false, error: "reason" });
    expect(await rpc(HOD, "adm_gap_decide", [att.id, "confirm", "Taught but not attained", null])).toMatchObject({ ok: false, error: "type" });
    expect(await rpc(HOD, "adm_gap_decide", [att.id, "confirm", "Taught but not attained", "delivery"])).toEqual({ ok: true });
    const cov = list.find((g) => g.source === "coverage")!;
    expect(await rpc(HOD, "adm_gap_decide", [cov.id, "reject", "No course is meant to cover PO3 in this year", null])).toEqual({ ok: true });
    await rpc(HOD, "adm_gaps_refresh", [prog, "2026-2027"]);
    const after = (await rpc(HOD, "adm_gaps", [prog, "2026-2027"])) as R[];
    expect(after.find((g) => g.id === cov.id)).toMatchObject({ decision: "rejected", reason: "No course is meant to cover PO3 in this year" });
    expect(after.filter((g) => g.source === "coverage" && g.poCodes.includes("PO3"))).toHaveLength(1);   // not proposed again
  });

  it("the register: fields, actions with attendance counted from the roster, and the following year's impact", async () => {
    await sql("insert into public.student_roster (department, institute_roll_no, name, programme_code, semester_no) values ('ECE', 'R1', 'a', 'BTECE', 5), ('ECE', 'R2', 'b', 'BTECE', 5), ('ECE', 'R3', 'c', 'BTECE', 5), ('ECE', 'R4', 'd', 'BTECE', 5), ('CSE', 'C1', 'e', 'BTECE', 5), ('ECE', 'R7', 'f', 'BTECE', 7)");
    const g = ((await rpc(HOD, "adm_gaps", [prog, "2026-2027"])) as R[]).find((x) => x.source === "attainment")!;
    expect(await rpc(HOD, "adm_gap_save", [prog, g.id, null, "PO2 is not attained in Analog Circuits", "delivery", ["PO2", "PO9"], "Dr T", "2027-03-31", "in_progress"])).toMatchObject({ ok: true });
    const act = (await rpc(HOD, "adm_gap_action_save", [g.id, null, "workshop", "Workshop on op-amp design", "2027-01-15", "Dr R. Sen", "Professor, IIT", ["PO2"], 5, ["r1", " R2 ", "R2", "C1", "R7", "nobody"]])) as R;
    expect(act.ok).toBe(true);
    let got = ((await rpc(HOD, "adm_gaps", [prog, "2026-2027"])) as R[]).find((x) => x.id === g.id)!;
    expect(got).toMatchObject({ statement: "PO2 is not attained in Analog Circuits", type: "delivery", poCodes: ["PO2"], owner: "Dr T", status: "in_progress" });
    // semester 5 students of the programme in ECE: 4. Present among them: R1, R2 (C1 is another department, R7 another semester): 2 -> 50%
    expect(got.actions[0]).toMatchObject({ kind: "workshop", resourcePerson: "Dr R. Sen", attendance: { present: 2, total: 4, percent: 50 } });
    // impact: 2027-2028 PO2 is 2.3 and the next year has no target yet
    expect(got.impact).toMatchObject({ year: "2027-2028", targetMet: null });
    expect(got.impact.outcomes[0]).toMatchObject({ code: "PO2", next: { combined: 2.3 } });
    await rpc(HOD, "adm_targets_save", [prog, "2027-2028", "mean_cap", 2, "{}"]);
    got = ((await rpc(COORD, "adm_gaps", [prog, "2026-2027"])) as R[]).find((x) => x.id === g.id)!;
    expect(got.impact.outcomes[0].target).toBe(2);        // mean of 2.7 and 2.3 is 2.5, capped at 2
    expect(got.impact.targetMet).toBe(true);
    expect(await rpc(HOD, "adm_gap_action_save", [g.id, null, "workshop", "", null, "", "", [], null, []])).toMatchObject({ ok: false, error: "invalid" });
    expect(await rpc(COORD, "adm_gap_action_save", [g.id, null, "workshop", "x", null, "", "", [], null, []])).toMatchObject({ denied: expect.any(String) });
    expect(await rpc(HOD, "adm_gap_action_delete", [act.id])).toEqual({ ok: true });
    // a gap in use cannot be deleted
    expect(await rpc(HOD, "adm_gap_delete", [g.id])).toMatchObject({ ok: false, error: "in_use" });
    // a gap the admin adds is confirmed at once
    expect(await rpc(HOD, "adm_gap_save", [prog, null, "2026-2027", "No exposure to PCB design", "curricular", ["PO5", "PO3"], "", null, "open"])).toMatchObject({ ok: true });
    expect(await rpc(HOD, "adm_gap_save", [prog, null, "2026", "x", null, [], "", null, "open"])).toMatchObject({ ok: false, error: "year" });
  });

  it("teachers propose gaps from their own courses; they wait as candidates", async () => {
    const c = (await sql("select id from public.courses where code = 'EC502'")).rows[0].id;
    expect(await rpc(T2, "gap_propose", [c, "Students lack practice in simulation", ["PO2"]])).toMatchObject({ ok: false, error: "not_yours" });
    expect(await rpc(T, "gap_propose", [c, "", ["PO2"]])).toMatchObject({ ok: false, error: "invalid" });
    expect(await rpc(T, "gap_propose", [c, "Students lack practice in simulation", ["PO2", "PO8"]])).toEqual({ ok: true });
    const g = ((await rpc(HOD, "adm_gaps", [prog, "2026-2027"])) as R[]).find((x) => x.source === "teacher")!;
    expect(g).toMatchObject({ decision: "candidate", poCodes: ["PO2"], evidence: { course: { code: "EC502" } } });
    await expect(rpc(T, "adm_gaps", [prog, "2026-2027"])).resolves.toMatchObject({ denied: expect.any(String) });
  });

  it("the University suggestions log, and the survey rules", async () => {
    const u = (await rpc(HOD, "adm_univ_save", [prog, null, "2026-12-01", "letter", "HITK/BoS/12", "Add an embedded systems elective", "Letter scan in the office file", "", null])) as R;
    expect(u.ok).toBe(true);
    expect(await rpc(HOD, "adm_univ_save", [prog, u.id, "2026-12-01", "letter", "HITK/BoS/12", "Add an embedded systems elective", "", "Referred to the BoS", "2027-02-10"])).toMatchObject({ ok: true });
    expect(await rpc(HOD, "adm_univ_save", [prog, null, "2026-12-01", "fax", "", "x", "", "", null])).toMatchObject({ ok: false, error: "invalid" });
    expect(((await rpc(COORD, "adm_univ", [prog])) as R[])[0]).toMatchObject({ referenceNo: "HITK/BoS/12", response: "Referred to the BoS", responseOn: "2027-02-10" });
    expect(await rpc(OTHER, "adm_univ", [prog])).toMatchObject({ denied: "department" });
    expect(await rpc(COORD, "adm_univ_delete", [u.id])).toMatchObject({ denied: expect.any(String) });
    expect(await rpc(HOD, "adm_univ_delete", [u.id])).toEqual({ ok: true });
    expect(await rpc(HOD, "adm_gap_rules_save", ["ECE", 2.5, 50, 20, 15, 15])).toEqual({ ok: true });
    expect(await rpc(HOD, "adm_gap_rules_save", ["ECE", 2.5, 0, 0, 0, 0])).toMatchObject({ ok: false, error: "range" });
    expect(await rpc(COORD, "adm_gap_rules", ["ECE"])).toMatchObject({ surveyThreshold: 2.5, wDirect: 50 });
    expect(await rpc(COORD, "adm_gap_rules_save", ["ECE", 2, 70, 10, 10, 10])).toMatchObject({ denied: expect.any(String) });
  });
});

d("SAR templates, facts, export log and the teacher's view (migration 062)", () => {
  let IA: string, HOD: string, T: string, T2: string, OTHER: string, COORD: string;
  let prog: string, course: string;
  beforeAll(async () => {
    const f = await freshDatabase(); db = f.db; dropDb = f.drop;
    await sql("create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null)");
    IA = await signUp("ia@i.edu"); HOD = await signUp("hod@i.edu"); T = await signUp("t@i.edu"); T2 = await signUp("t2@i.edu"); OTHER = await signUp("other@i.edu"); COORD = await signUp("coord@i.edu");
    await sql("update public.profiles set department = 'ECE', role = 'teacher' where id in ($1, $2, $3, $4)", [HOD, IA, T, T2]);
    await sql("update public.profiles set department = 'CSE', role = 'teacher' where id in ($1, $2)", [OTHER, COORD]);
    await sql("select public.adm_provision('ia@i.edu', 'institute_admin')");
    await sql("select public.adm_provision('hod@i.edu', 'dept_admin', 'ECE')");
    await sql("select public.adm_provision('other@i.edu', 'dept_admin', 'CSE')");
    await rpc(IA, "adm_appoint_coordinator", ["coord@i.edu", null]);
    prog = ((await rpc(IA, "adm_programme_save", [null, "ECE", "B.Tech ECE", "BTECE", "UG", "R22"])) as R).id;
    await rpc(IA, "adm_outcomes_save", [prog, JSON.stringify([{ code: "PO1", statement: "a" }, { code: "PO2", statement: "b" }])]);
    const off = (await sql("insert into public.course_offerings (department, programme_id, academic_year, semester_no, course_code, section) values ('ECE', $1, '2026-2027', 5, 'EC501', 'A') returning id", [prog])).rows[0].id;
    const ay = (await sql("insert into public.academic_years (teacher_id, label) values ($1, '2026-2027') returning id", [T])).rows[0].id;
    const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, $2, 'Odd', '2026-07-15') returning id", [ay, T])).rows[0].id;
    course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study, section, offering_id) values ($1, $2, 'Analog', 'EC501', 5, 3, 'A', $3) returning id", [sem, T, off])).rows[0].id;
    const co = (await sql("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO1', 'x', 3) returning id", [course])).rows[0].id;
    const po = (await sql("insert into public.program_outcomes (course_id, code, statement, kind, sort_order) values ($1, 'PO2', 'p', 'PO', 1) returning id", [course])).rows[0].id;
    await sql("insert into public.co_po_maps (co_id, po_id, course_id, strength) values ($1, $2, $3, 2)", [co, po, course]);
    await rpc(HOD, "adm_gap_save", [prog, null, "2026-2027", "PO2 gap", "delivery", ["PO2"], "", null, "open"]);
    await rpc(HOD, "adm_gap_save", [prog, null, "2026-2027", "PO1 gap", "curricular", ["PO1"], "", null, "open"]);
  });
  afterAll(async () => { await db?.end(); await dropDb?.(); });

  it("the template starts at the default, every save raises the version, unknown parts are dropped", async () => {
    const t0 = (await rpc(COORD, "adm_sar_template", ["ECE"])) as R;
    expect(t0.version).toBe(0);
    expect(t0.columns.map((c: R) => c.key)).toEqual(["sno", "gap", "action", "date", "resource", "present", "relevance"]);
    expect(await rpc(COORD, "adm_sar_template_save", ["ECE", "{}", "", "[]"])).toMatchObject({ denied: expect.any(String) });
    expect(await rpc(OTHER, "adm_sar_template", ["ECE"])).toMatchObject({ denied: "department" });
    const r = (await rpc(HOD, "adm_sar_template_save", ["ECE", JSON.stringify({ gaps: "List of curricular gaps", bogus: "x" }), "Our process for {programme}.", JSON.stringify([{ key: "gap", label: "Identified gap", show: true }, { key: "date", label: "When", show: false }, { key: "evil", label: "x" }, { key: "gap", label: "dup" }])])) as R;
    expect(r).toEqual({ ok: true, version: 1 });
    const t1 = (await rpc(COORD, "adm_sar_template", ["ECE"])) as R;
    expect(t1).toMatchObject({ version: 1, processText: "Our process for {programme}." });
    expect(t1.headings.gaps).toBe("List of curricular gaps");
    expect(t1.headings.bogus).toBeUndefined();
    expect(t1.headings.process).toContain("Process used");        // untouched headings keep the default
    expect(t1.columns).toEqual([{ key: "gap", label: "Identified gap", show: true }, { key: "date", label: "When", show: false }]);
    expect(await rpc(HOD, "adm_sar_template_save", ["ECE", "{}", "", "[]"])).toEqual({ ok: true, version: 2 });
  });

  it("facts for the export, and each export is logged", async () => {
    await sql("update public.institute_profile set university_name = 'Maulana Abul Kalam Azad University of Technology', university_short = 'MAKAUT'");
    const f = (await rpc(COORD, "adm_sar_facts", [prog, "2026-2027"])) as R;
    expect(f).toMatchObject({ ok: true, programme: { code: "BTECE" }, university: { short: "MAKAUT" } });
    expect(typeof f.weakOutcomes).toBe("number");
    expect(await rpc(OTHER, "adm_sar_facts", [prog, "2026-2027"])).toMatchObject({ denied: "department" });
    expect(await rpc(COORD, "adm_sar_export_log", [prog, "2026-2027", "docx", 2])).toEqual({ ok: true });
    const n = (await sql("select count(*)::int n from public.admin_audit_log where action = 'sar_export'")).rows[0].n;
    expect(n).toBe(1);
  });

  it("a teacher sees, for their own course, its matrix row and the confirmed gaps on its outcomes", async () => {
    const v = (await rpc(T, "course_gap_view", [course])) as R;
    expect(v).toMatchObject({ ok: true, linked: true, year: "2026-2027" });
    expect(v.row).toMatchObject({ code: "EC501", cells: { PO2: 2 } });
    expect(v.gaps.map((g: R) => g.statement)).toEqual(["PO2 gap"]);
    expect(await rpc(T2, "course_gap_view", [course])).toMatchObject({ ok: false, error: "not_yours" });
  });
});
