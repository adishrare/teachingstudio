/** Migration 057: faculty and student import, and the NBA/NAAC coordinator role. Runs only when TEST_DATABASE_URL is set. */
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

d("Imports and coordinator (migration 057)", () => {
  let IA: string, HOD: string, T: string;
  beforeAll(async () => {
    const f = await freshDatabase();
    db = f.db;
    dropDb = f.drop;
    await sql("create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null)");
    await sql("update public.app_settings set value = '[\"i.edu\"]'::jsonb where key = 'allowed_email_domains'");
    IA = await signUp("ia@i.edu"); HOD = await signUp("hod@i.edu", "Head ECE"); T = await signUp("t@i.edu", "Dr T");
    await sql("update public.profiles set department = 'ECE', role = 'teacher' where id in ($1, $2, $3)", [HOD, T, IA]);
    await sql("select public.adm_provision('ia@i.edu', 'institute_admin')");
    await sql("select public.adm_provision('hod@i.edu', 'dept_admin', 'ECE')");
  });
  afterAll(async () => {
    await db?.end();
    await dropDb?.();
  });

  it("faculty import: institute admin only; existing accounts get the department; new ones get it when they sign up, even off the domain list", async () => {
    const rows = JSON.stringify([
      { name: "Dr T", email: "T@i.edu", department: "CSE", designation: "Professor" },
      { name: "New Person", email: "new@elsewhere.org", department: "ECE" },
      { name: "Bad", email: "not-an-email", department: "ECE" },
      { name: "NoDept", email: "nodept@i.edu", department: "" },
    ]);
    expect(await rpc(HOD, "adm_import_faculty", [rows])).toMatchObject({ denied: expect.any(String) });
    const r = (await rpc(IA, "adm_import_faculty", [rows])) as { ok: boolean; added: number; updated: number; refused: { row: number; reason: string }[] };
    expect(r).toMatchObject({ ok: true, added: 1, updated: 1 });
    expect(r.refused).toEqual([{ row: 3, reason: "email" }, { row: 4, reason: "department" }]);
    expect((await sql("select department from public.profiles where id = $1", [T])).rows[0].department).toBe("CSE");
    const nu = await signUp("new@elsewhere.org");   // off the domain list, allowed by the teacher grant
    const p = (await sql("select role, department, full_name from public.profiles where id = $1", [nu])).rows[0];
    expect(p).toMatchObject({ role: "teacher", department: "ECE", full_name: "New Person" });
    await expect(signUp("random@elsewhere.org")).rejects.toThrow(/limited to institute/);
  });

  it("faculty import never turns a student account into a teacher", async () => {
    const s = await signUp("stud@i.edu");
    await sql("update public.profiles set role = 'student' where id = $1", [s]);
    const r = (await rpc(IA, "adm_import_faculty", [JSON.stringify([{ name: "S", email: "stud@i.edu", department: "ECE" }])])) as { refused: { reason: string }[] };
    expect(r.refused).toEqual([{ row: 1, reason: "student_account" }]);
  });

  it("student import: the head of department imports their own department; a roll number stays with its department", async () => {
    const rows = JSON.stringify([
      { roll: "R1", universityRoll: "U1", name: "Asha", email: "ASHA@i.edu", programme: "btece", semester: "5", section: "A" },
      { roll: "R2", name: "Ravi", semester: "x" },
      { roll: "", name: "Nobody" },
      { roll: "R3", name: "" },
    ]);
    expect(await rpc(T, "adm_import_students", ["ECE", rows])).toMatchObject({ denied: expect.any(String) });
    expect(await rpc(HOD, "adm_import_students", ["CSE", rows])).toMatchObject({ denied: "department" });
    const r = (await rpc(HOD, "adm_import_students", ["ECE", rows])) as { added: number; updated: number; refused: { row: number; reason: string }[] };
    expect(r).toMatchObject({ added: 2, updated: 0 });
    expect(r.refused).toEqual([{ row: 3, reason: "roll" }, { row: 4, reason: "name" }]);
    const again = (await rpc(HOD, "adm_import_students", ["ECE", JSON.stringify([{ roll: "r1", name: "Asha K", programme: "BTECE", semester: 6 }])])) as { added: number; updated: number };
    expect(again).toMatchObject({ added: 0, updated: 1 });
    expect((await sql("select name, semester_no, programme_code, email from public.student_roster where institute_roll_no = 'R1'")).rows[0]).toMatchObject({ name: "Asha K", semester_no: 6, programme_code: "BTECE", email: "" });
    // the institute admin importing the same roll number under another department is refused
    const other = (await rpc(IA, "adm_import_students", ["CSE", JSON.stringify([{ roll: "R1", name: "Asha" }])])) as { refused: { reason: string }[] };
    expect(other.refused).toEqual([{ row: 1, reason: "other_department" }]);
    const sum = (await rpc(HOD, "adm_roster_summary", ["ECE"])) as { total: number; groups: unknown[]; faculty: number };
    expect(sum.total).toBe(2);
    expect(sum.faculty).toBe(1);   // "New Person" (Dr T was moved to CSE)
  });

  it("the institute admin appoints an NBA/NAAC coordinator, who gets no department or student access", async () => {
    expect(await rpc(HOD, "adm_appoint_coordinator", ["t@i.edu", null])).toMatchObject({ denied: expect.any(String) });
    expect(await rpc(IA, "adm_appoint_coordinator", ["stud@i.edu", null])).toMatchObject({ ok: false, error: "no_account" });
    expect(await rpc(IA, "adm_appoint_coordinator", ["t@i.edu", null])).toMatchObject({ ok: true });
    expect(await rpc(IA, "adm_appoint_coordinator", ["t@i.edu", null])).toMatchObject({ ok: false, error: "duplicate" });
    const list = (await rpc(IA, "adm_coordinators")) as { email: string; active: boolean }[];
    expect(list).toMatchObject([{ email: "t@i.edu", active: true }]);
    const access = (await rpc(T, "adm_my_access")) as { instituteAdmin: boolean; departments: string[] };
    expect(access.instituteAdmin).toBe(false);
    expect(access.departments).toEqual([]);
    expect(await rpc(T, "adm_students", ["ECE", null])).toMatchObject({ denied: "department" });
    // the earlier role rules still hold
    await expect(sql("insert into public.admin_assignments (user_id, role) values ($1, 'dept_admin')", [T])).rejects.toThrow(/admin_assignments_dept_ck/);
  });
});
