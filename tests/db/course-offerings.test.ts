/** Migration 056: course offerings and linking a teacher's course to one. Runs only when TEST_DATABASE_URL is set. */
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
async function course(teacher: string, code: string, section = "A") {
  const ay = (await sql("insert into public.academic_years (teacher_id, label) values ($1, '2026-2027') on conflict (teacher_id, label) do update set label = excluded.label returning id", [teacher])).rows[0].id;
  const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, $2, 'Odd', '2026-07-15') returning id", [ay, teacher])).rows[0].id;
  return (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study, section) values ($1, $2, $3, $4, 5, 3, $5) returning id", [sem, teacher, `Subject ${code}`, code, section])).rows[0].id as string;
}

d("Course offerings (migration 056)", () => {
  let IA: string, HOD: string, T: string, CS: string;
  let prog: string;
  beforeAll(async () => {
    const f = await freshDatabase();
    db = f.db;
    dropDb = f.drop;
    await sql("create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null)");
    IA = await signUp("ia@i.edu"); HOD = await signUp("hod@i.edu", "Head ECE"); T = await signUp("t@i.edu", "Dr Teacher"); CS = await signUp("cs@i.edu", "Dr CS");
    await sql("update public.profiles set department = 'ECE' where id in ($1, $2)", [HOD, T]);
    await sql("update public.profiles set department = 'CSE' where id = $1", [CS]);
    await sql("select public.adm_provision('ia@i.edu', 'institute_admin')");
    await sql("select public.adm_provision('hod@i.edu', 'dept_admin', 'ECE')");
    prog = (await rpc(IA, "adm_programme_save", [null, "ECE", "B.Tech ECE", "BTECE", "UG", "R22"]) as { id: string }).id;
  });
  afterAll(async () => {
    await db?.end();
    await dropDb?.();
  });

  it("the head of department adds offerings for their own department only", async () => {
    expect(await rpc(T, "adm_offering_save", [null, "ECE", prog, "2026-2027", 5, "ec501", "Electromagnetics", "A"])).toMatchObject({ denied: expect.any(String) });
    expect(await rpc(HOD, "adm_offering_save", [null, "CSE", null, "2026-2027", 5, "CS501", "", ""])).toMatchObject({ denied: "department" });
    const a = (await rpc(HOD, "adm_offering_save", [null, "ECE", prog, "2026-2027", 5, "ec501", "Electromagnetics", "A"])) as { ok: boolean; id: string };
    expect(a.ok).toBe(true);
    expect(await rpc(HOD, "adm_offering_save", [null, "ECE", prog, "2026-2027", 5, "EC501", "Duplicate", "a"])).toMatchObject({ ok: false, error: "duplicate" });
    expect(await rpc(HOD, "adm_offering_save", [null, "ECE", prog, "2026-27", 5, "EC502", "", ""])).toMatchObject({ ok: false, error: "range" });
    expect(await rpc(HOD, "adm_offering_save", [null, "ECE", prog, "2026-2027", 13, "EC502", "", ""])).toMatchObject({ ok: false, error: "range" });
    await rpc(HOD, "adm_offering_save", [null, "ECE", null, "2026-2027", 5, "EC502", "Digital Signal Processing", "A"]);
  });

  it("a teacher sees their department's offerings and can link a course; a course from another department cannot link", async () => {
    const list = (await rpc(T, "offerings_for_me", [], "aal1")) as { id: string; code: string; programme: string | null }[];
    expect(list.map((o) => o.code)).toEqual(["EC501", "EC502"]);
    expect(list[0]!.programme).toBe("BTECE");
    expect(((await rpc(CS, "offerings_for_me", [], "aal1")) as unknown[]).length).toBe(0);
    const c1 = await course(T, "EC501");
    await sql("update public.courses set offering_id = $1 where id = $2", [list[0]!.id, c1]);
    const csCourse = await course(CS, "CS501");
    await expect(sql("update public.courses set offering_id = $1 where id = $2", [list[0]!.id, csCourse])).rejects.toThrow(/offering_department/);
    // the admin's list shows the link, and the courses still waiting
    await course(T, "EC999", "B");
    const o = (await rpc(HOD, "adm_offerings", ["ECE"])) as { offerings: { code: string; teachers: string[] }[]; unlinked: { code: string; teacher: string }[] };
    expect(o.offerings.find((x) => x.code === "EC501")!.teachers).toEqual(["Dr Teacher"]);
    expect(o.unlinked.map((u) => u.code)).toEqual(["EC999"]);
    expect(await rpc(HOD, "adm_offerings", ["CSE"])).toMatchObject({ denied: "department" });
  });

  it("deleting an offering unlinks its courses without deleting them", async () => {
    const o = (await rpc(HOD, "adm_offerings", ["ECE"])) as { offerings: { id: string; code: string }[] };
    const id = o.offerings.find((x) => x.code === "EC501")!.id;
    expect(await rpc(T, "adm_offering_delete", ["ECE", id])).toMatchObject({ denied: expect.any(String) });
    expect(await rpc(HOD, "adm_offering_delete", ["ECE", id])).toEqual({ ok: true });
    expect((await sql("select count(*)::int n from public.courses where code = 'EC501' and offering_id is null")).rows[0].n).toBe(1);
  });
});
