/**
 * Migration 067: department dashboard per course (IA-9).
 * Runs only when TEST_DATABASE_URL is set.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip;
let db: Client;
let dropDb: (() => Promise<void>) | undefined;
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const sql = (text: string, params: unknown[] = []) => db.query(text, params);

async function as<T>(userId: string, aal: "aal1" | "aal2", fn: () => Promise<T>): Promise<T> {
  await sql("begin");
  try {
    await sql("set local role authenticated");
    await sql("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)", [userId, JSON.stringify({ sub: userId, aal })]);
    const out = await fn();
    await sql("commit");
    return out;
  } catch (e) {
    await sql("rollback");
    throw e;
  }
}
const rpc = (user: string, fn: string, args: unknown[] = [], aal: "aal1" | "aal2" = "aal2") =>
  as(user, aal, async () => (await sql(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args)).rows[0].r);
const signUp = async (email: string, name: string) =>
  (await sql("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [email, JSON.stringify({ full_name: name })])).rows[0].id as string;

d("Department dashboard (migration 067)", () => {
  let HOD: string, OTHER: string;
  const Y = "2026-2027";
  async function makeCourse(teacher: string, code: string, section: string, rolls: string[], marks: number[], year = Y, emails?: string[]) {
    const ay = (await sql("insert into public.academic_years (teacher_id, label) values ($1, $2) on conflict (teacher_id, label) do update set label = excluded.label returning id", [teacher, year])).rows[0].id;
    const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, $2, 'Odd', '2026-07-15') returning id", [ay, teacher])).rows[0].id;
    const course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study, section) values ($1, $2, $3, $4, 5, 3, $5) returning id", [sem, teacher, `Subject ${code}`, code, section])).rows[0].id as string;
    const test = (await sql("insert into public.tests (course_id, name, test_date, full_marks) values ($1, 'CT1', '2026-08-10', 100) returning id", [course])).rows[0].id;
    const sess = (await sql("insert into public.attendance_sessions (course_id, session_date, created_by) values ($1, '2026-08-01', $2) returning id", [course, teacher])).rows[0].id;
    for (let i = 0; i < rolls.length; i++) {
      const st = (await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ($1,$2,$3,$4,$5) returning id", [`Student ${rolls[i]}`, rolls[i], `U-${rolls[i]}`, emails?.[i] ?? `${rolls[i]!.toLowerCase()}@x.in`, teacher])).rows[0].id;
      await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [course, st]);
      await sql("insert into public.attendance_entries (session_id, student_id, present) values ($1, $2, $3)", [sess, st, i % 2 === 0]);
      if (marks[i] !== undefined) await sql("insert into public.test_marks (test_id, student_id, item_id, marks_obtained) values ($1,$2,'q1',$3)", [test, st, marks[i]]);
    }
    return course;
  }

  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db; dropDb = fresh.drop;
    await sql("create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null)");
    await sql("insert into public.role_grants (email, role) select e, 'teacher' from unnest(array['hod@i.edu','other@i.edu']) e");
    HOD = await signUp("hod@i.edu", "Dr HoD"); OTHER = await signUp("other@i.edu", "Dr Other");
    await sql("update public.profiles set department = 'ECE' where id = $1", [HOD]);
    await sql("update public.profiles set department = 'CSE' where id = $1", [OTHER]);
    await sql("select public.adm_provision('hod@i.edu', 'dept_admin', 'ECE')");
    const c = await makeCourse(HOD, "EC501", "A", ["R1", "R2"], [10, 20]);
    const co = (await sql("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO1', 'x', 3), ($1, 'CO2', 'y', 2) returning id", [c])).rows;
    const po = (await sql("insert into public.program_outcomes (course_id, code, statement, kind, sort_order) values ($1, 'PO1', 'p', 'PO', 1) returning id", [c])).rows[0].id;
    await sql("insert into public.co_po_maps (co_id, po_id, course_id, strength) values ($1, $2, $3, 2)", [co[0].id, po, c]);
    await sql("insert into public.topics (course_id, module_name, title, actual_date) values ($1, 'M1', 'T1', '2026-08-02'), ($1, 'M1', 'T2', null)", [c]);
  });
  afterAll(async () => { await db?.end(); await dropDb?.(); });

  it("is for admins of the department (and the coordinator, read only)", async () => {
    expect(await rpc(OTHER, "adm_dashboard", ["ECE", Y])).toEqual({ denied: "not_admin" });
    expect(await rpc(HOD, "adm_dashboard", ["CSE", Y])).toEqual({ denied: "department" });
    expect(await rpc(HOD, "adm_dashboard", ["ECE", Y], "aal1")).toEqual({ denied: "two_step" });
  });
  it("counts outcomes, mapping, syllabus coverage and assessments per course", async () => {
    const d = (await rpc(HOD, "adm_dashboard", ["ECE", Y])) as R;
    expect(d.courses).toHaveLength(1);
    expect(d.courses[0]).toMatchObject({ code: "EC501", students: 2, cos: 2, cosMapped: 1, published: 0, topics: 2, taught: 1, tests: 1, assignments: 0, live: 0, linked: false });
  });
});
