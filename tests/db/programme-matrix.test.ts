/** Migration 059: Programme Articulation Matrix. Runs only when TEST_DATABASE_URL is set. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip;
let db: Client;
let dropDb: (() => Promise<void>) | undefined;
const sql = (text: string, params: unknown[] = []) => db.query(text, params);
async function rpc(user: string, fn: string, args: unknown[] = [], aal = "aal2") {
  await sql("begin");
  try {
    await sql("set local role authenticated");
    await sql("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)", [user, JSON.stringify({ sub: user, aal })]);
    const r = (await sql(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args)).rows[0].r;
    await sql("commit");
    return r;
  } catch (e) {
    await sql("rollback");
    throw e;
  }
}
const signUp = async (email: string, name = "") => (await sql("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [email, JSON.stringify({ full_name: name })])).rows[0].id as string;

interface Matrix { ok: boolean; rows: { code: string; cos: number; cells: Record<string, number> }[]; coverage: { code: string; courses: number; mean: number | null; strong: number; blooms: number[]; weak: boolean; reasons: string[] }[]; doubtful: { code: string; reason: string; count?: number }[] }

d("Programme Articulation Matrix (migration 059)", () => {
  let IA: string, HOD: string, T: string, OTHER: string, COORD: string;
  let prog: string;
  const sems = new Map<string, string>();
  /** A course linked to a programme offering, with COs (bloom, [PO code, strength][]) */
  async function course(code: string, year: string, cos: { bloom: number; maps: [string, number][] }[], section = "A", sem = 5) {
    const off = (await sql("insert into public.course_offerings (department, programme_id, academic_year, semester_no, course_code, section) values ('ECE', $1, $2, $3, $4, $5) returning id", [prog, year, sem, code, section])).rows[0].id;
    if (!sems.has(year)) {
      const ay = (await sql("insert into public.academic_years (teacher_id, label) values ($1, $2) returning id", [T, year])).rows[0].id;
      sems.set(year, (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, $2, 'Odd', '2026-07-15') returning id", [ay, T])).rows[0].id);
    }
    const s = sems.get(year)!;
    const c = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study, section, offering_id) values ($1, $2, $3, $4, $5, 3, $6, $7) returning id", [s, T, `Course ${code}`, code, sem, section, off])).rows[0].id as string;
    const pos = new Map<string, string>();
    let n = 0;
    for (const [i, co] of cos.entries()) {
      const coId = (await sql("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, $2, 'x', $3) returning id", [c, `CO${i + 1}`, co.bloom])).rows[0].id;
      for (const [po, strength] of co.maps) {
        if (!pos.has(po)) pos.set(po, (await sql("insert into public.program_outcomes (course_id, code, statement, kind, sort_order) values ($1, $2, 'p', $3, $4) returning id", [c, po, po.startsWith("PSO") ? "PSO" : "PO", ++n])).rows[0].id);
        await sql("insert into public.co_po_maps (co_id, po_id, course_id, strength) values ($1, $2, $3, $4)", [coId, pos.get(po), c, strength]);
      }
    }
    return c;
  }
  beforeAll(async () => {
    const f = await freshDatabase();
    db = f.db;
    dropDb = f.drop;
    await sql("create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null)");
    IA = await signUp("ia@i.edu"); HOD = await signUp("hod@i.edu"); T = await signUp("t@i.edu", "Dr T"); OTHER = await signUp("other@i.edu"); COORD = await signUp("coord@i.edu");
    await sql("update public.profiles set department = 'ECE', role = 'teacher' where id in ($1, $2, $3)", [HOD, T, IA]);
    await sql("update public.profiles set department = 'CSE', role = 'teacher' where id in ($1, $2)", [OTHER, COORD]);
    await sql("select public.adm_provision('ia@i.edu', 'institute_admin')");
    await sql("select public.adm_provision('hod@i.edu', 'dept_admin', 'ECE')");
    await sql("select public.adm_provision('other@i.edu', 'dept_admin', 'CSE')");
    await rpc(IA, "adm_appoint_coordinator", ["coord@i.edu", null]);
    prog = ((await rpc(IA, "adm_programme_save", [null, "ECE", "B.Tech ECE", "BTECE", "UG", "R22"])) as { id: string }).id;
    await rpc(IA, "adm_outcomes_save", [prog, JSON.stringify([{ code: "PO1", statement: "a" }, { code: "PO2", statement: "b" }, { code: "PO3", statement: "c" }, { code: "PSO1", statement: "d" }])]);
    await course("EC501", "2026-2027", [{ bloom: 3, maps: [["PO1", 3], ["PO2", 2]] }, { bloom: 4, maps: [["PO1", 1]] }, { bloom: 2, maps: [] }]);   // one CO mapped to nothing
    await course("EC502", "2026-2027", [{ bloom: 5, maps: [["PO1", 2], ["PO2", 1]] }]);
    await course("EC503", "2026-2027", [{ bloom: 1, maps: [["PO1", 3], ["PO2", 3], ["PO3", 3], ["PSO1", 3]] }]);   // 3 to everything
    await course("EC504", "2026-2027", [{ bloom: 3, maps: [] }]);                                                   // no mapping at all
    await course("EC505", "2026-2027", []);                                                                         // no COs
    await course("EC501", "2026-2027", [{ bloom: 1, maps: [] }], "B");                                              // another section: counts once
  });
  afterAll(async () => {
    await db?.end();
    await dropDb?.();
  });

  it("builds the matrix: one row per course (a course in several sections once), cells are the mean strength", async () => {
    const m = (await rpc(HOD, "adm_matrix", [prog, null])) as Matrix;
    expect(m.ok).toBe(true);
    expect(m.rows.map((r) => r.code)).toEqual(["EC501", "EC502", "EC503", "EC504", "EC505"]);
    expect(m.rows[0]!.cells).toEqual({ PO1: 2, PO2: 2 });        // PO1: mean of 3 and 1
    expect(m.rows[1]!.cells).toEqual({ PO1: 2, PO2: 1 });
    expect(m.rows[2]!.cells).toEqual({ PO1: 3, PO2: 3, PO3: 3, PSO1: 3 });
  });

  it("coverage per PO and PSO, with weak-coverage flags and their reasons", async () => {
    const m = (await rpc(HOD, "adm_matrix", [prog, null])) as Matrix;
    const by = Object.fromEntries(m.coverage.map((c) => [c.code, c]));
    expect(by.PO1).toMatchObject({ courses: 3, mean: 2.33, strong: 2, blooms: [1, 3, 4, 5], weak: false });
    expect(by.PO2).toMatchObject({ courses: 3, weak: false });
    expect(by.PO3).toMatchObject({ courses: 1, strong: 1, blooms: [1], weak: true });
    expect(by.PO3!.reasons).toEqual(["few_courses", "low_bloom"]);
    expect(by.PSO1!.weak).toBe(true);
  });

  it("lists doubtful course matrices", async () => {
    const m = (await rpc(HOD, "adm_matrix", [prog, null])) as Matrix;
    const key = m.doubtful.map((x) => `${x.code}:${x.reason}${x.count ? x.count : ""}`).sort();
    expect(key).toEqual(["EC501:co_unmapped1", "EC503:all_3", "EC504:no_mapping", "EC505:no_cos"]);
  });

  it("access: head of department and coordinator read; another department, a plain teacher and a student cannot", async () => {
    expect(await rpc(IA, "adm_matrix", [prog, null])).toMatchObject({ ok: true });
    expect(await rpc(COORD, "adm_matrix", [prog, null])).toMatchObject({ ok: true });
    expect(await rpc(OTHER, "adm_matrix", [prog, null])).toMatchObject({ denied: "department" });
    expect(await rpc(T, "adm_matrix", [prog, null])).toMatchObject({ denied: "not_admin" });
    expect(await rpc(COORD, "adm_matrix_version_save", [prog, "R22", "2026-2027", ""])).toMatchObject({ denied: expect.any(String) });
    expect(await rpc(COORD, "adm_gap_settings_save", ["ECE", 2, 1.2, 2, 1])).toMatchObject({ denied: expect.any(String) });
  });

  it("department rules change the flags and rounding", async () => {
    expect(await rpc(HOD, "adm_gap_settings_save", ["ECE", 1, 1.5, 1, 2])).toEqual({ ok: true });
    expect(await rpc(HOD, "adm_gap_settings_save", ["ECE", 0, 1.5, 1, 2])).toMatchObject({ ok: false, error: "range" });
    const m = (await rpc(HOD, "adm_matrix", [prog, null])) as Matrix;
    expect(m.coverage.find((c) => c.code === "PO3")!.reasons).toEqual(["low_bloom"]);   // one course is now enough, but BL1 is still at or below the low level
    expect(await rpc(HOD, "adm_gap_settings_save", ["ECE", 3, 1.5, 2, 1])).toEqual({ ok: true });
  });

  it("versions keep the matrix as it was, per regulation and year", async () => {
    expect(await rpc(T, "adm_matrix_version_save", [prog, "R22", "2026-2027", "first"])).toMatchObject({ denied: expect.any(String) });
    expect(await rpc(HOD, "adm_matrix_version_save", [prog, "R22", "2026", "x"])).toMatchObject({ ok: false, error: "year" });
    const v = (await rpc(HOD, "adm_matrix_version_save", [prog, "R22", "2026-2027", "first"])) as { id: string };
    await sql("delete from public.co_po_maps where course_id = (select id from public.courses where code = 'EC502')");
    const live = (await rpc(HOD, "adm_matrix", [prog, null])) as Matrix;
    expect(live.rows.find((r) => r.code === "EC502")!.cells).toEqual({});
    const old = (await rpc(COORD, "adm_matrix_version_get", [v.id])) as Matrix & { version: { regulation: string; year: string } };
    expect(old.rows.find((r) => r.code === "EC502")!.cells).toEqual({ PO1: 2, PO2: 1 });
    expect(old.version).toMatchObject({ regulation: "R22", year: "2026-2027" });
    const list = (await rpc(COORD, "adm_matrix_versions", [prog])) as { id: string; note: string }[];
    expect(list.map((x) => x.note)).toEqual(["first"]);
    expect(await rpc(OTHER, "adm_matrix_version_get", [v.id])).toMatchObject({ denied: "department" });
    // filtering by year leaves out courses of other years
    expect(((await rpc(HOD, "adm_matrix", [prog, "2030-2031"])) as Matrix).rows).toEqual([]);
  });
});
