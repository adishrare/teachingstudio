/**
 * Migration 023: what a student sees of their own tests and attendance. Own marks only, class
 * figures only as aggregates (hidden under 3 students), remarks only when made visible.
 * Runs only when TEST_DATABASE_URL is set.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const URL = process.env.TEST_DATABASE_URL;
const d = URL ? describe : describe.skip;

let db: Client;
let dropDb: (() => Promise<void>) | undefined;
const sql = (text: string, params: unknown[] = []) => db.query(text, params);

async function as<T>(userId: string | null, fn: () => Promise<T>): Promise<T> {
  await sql("begin");
  try {
    await sql("set local role authenticated");
    await sql("select set_config('request.jwt.claim.sub', $1, true)", [userId ?? ""]);
    const out = await fn();
    await sql("commit");
    return out;
  } catch (e) {
    await sql("rollback");
    throw e;
  }
}
const call = (user: string | null, fn: string, args: unknown[] = []) =>
  as(user, async () => (await sql(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args)).rows[0].r);
const signUp = async (email: string, name: string) =>
  (await sql("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [email, JSON.stringify({ full_name: name })])).rows[0].id as string;

d("Student views of tests and attendance (migration 023)", () => {
  let T: string, S1: string, S2: string, S3: string, X: string, course: string, test1: string, test2: string;
  let sess1: string, sess2: string, id1: string;

  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('sv@institute.edu.in','teacher')");
    T = await signUp("sv@institute.edu.in", "Dr Teacher");
    S1 = await signUp("sv1@institute.edu.in", "Riya Sen");
    S2 = await signUp("sv2@institute.edu.in", "Kabir Das");
    S3 = await signUp("sv3@institute.edu.in", "Mira Pal");
    X = await signUp("svx@institute.edu.in", "Outsider");
    await as(T, async () => {
      const ay = await sql("insert into public.academic_years (teacher_id, label) values (auth.uid(), '2026-2027') returning id");
      const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, auth.uid(), 'Odd', '2026-07-15') returning id", [ay.rows[0].id])).rows[0].id;
      course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, auth.uid(), 'Signals', 'EC501', 5, 3) returning id", [sem])).rows[0].id;
      const ids: string[] = [];
      for (const [n, e] of [["Riya Sen", "sv1"], ["Kabir Das", "sv2"], ["Mira Pal", "sv3"]]) {
        ids.push((await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ($1,$2,$3,$4, auth.uid()) returning id", [n, `R-${e}`, `U-${e}`, `${e}@institute.edu.in`])).rows[0].id);
      }
      id1 = ids[0]!;
      for (const id of ids) await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [course, id]);
      test1 = (await sql("insert into public.tests (course_id, name, test_date, full_marks) values ($1, 'Class test 1', '2026-08-10', 20) returning id", [course])).rows[0].id;
      test2 = (await sql("insert into public.tests (course_id, name, test_date, full_marks) values ($1, 'Class test 2', '2026-09-10', 20) returning id", [course])).rows[0].id;
      // Test 1: three students (14, 10, 18). Test 2: two students only.
      const put = (t: string, s: string, m: number) => sql("insert into public.test_marks (test_id, student_id, item_id, marks_obtained) values ($1,$2,'q1',$3)", [t, s, m]);
      await put(test1, ids[0]!, 14);
      await put(test1, ids[1]!, 10);
      await put(test1, ids[2]!, 18);
      await put(test2, ids[0]!, 9);
      await put(test2, ids[1]!, 15);
      sess1 = (await sql("insert into public.attendance_sessions (course_id, session_date, session_time, created_by) values ($1, '2026-08-01', '10:00', auth.uid()) returning id", [course])).rows[0].id;
      sess2 = (await sql("insert into public.attendance_sessions (course_id, session_date, session_time, created_by) values ($1, '2026-08-02', '10:00', auth.uid()) returning id", [course])).rows[0].id;
      await sql("insert into public.attendance_entries (session_id, student_id, present, remark, remark_visible_to_student) values ($1,$2,true,'private note',false), ($3,$2,false,'Medical leave noted',true)", [sess1, id1, sess2]);
      await sql("insert into public.attendance_entries (session_id, student_id, present, remark, remark_source) values ($1,$2,false,'Left after 10 minutes','system')", [sess1, ids[1]]);
    });
  });
  afterAll(async () => {
    await dropDb?.();
  });

  it("gives a student their own marks and the class figures", async () => {
    const r = (await call(S1, "my_test_results", [course])) as { name: string; obtained: number; n: number; mean: number; p50: number }[];
    expect(r.map((x) => x.name)).toEqual(["Class test 2", "Class test 1"]);
    const t1 = r.find((x) => x.name === "Class test 1")!;
    expect(Number(t1.obtained)).toBe(14);
    expect(t1.n).toBe(3);
    expect(Number(t1.mean)).toBe(14);
    expect(Number(t1.p50)).toBe(14);
  });

  it("hides class figures when fewer than 3 students have marks, and never shows names", async () => {
    const r = (await call(S1, "my_test_results", [course])) as Record<string, unknown>[];
    const t2 = r.find((x) => x.name === "Class test 2")!;
    expect(Number(t2.obtained)).toBe(9);
    expect(t2.mean).toBeNull();
    expect(t2.p75).toBeNull();
    expect(JSON.stringify(r)).not.toMatch(/Kabir|Mira|sv2|sv3/);
  });

  it("returns nothing to someone who is not enrolled", async () => {
    expect(await call(X, "my_test_results", [course])).toEqual([]);
    expect(await call(X, "my_attendance", [course])).toEqual([]);
  });

  it("lists own attendance with only the remarks made visible", async () => {
    const r = (await call(S1, "my_attendance", [course])) as { present: boolean; remark: string | null; system: boolean }[];
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ present: true, remark: null });
    expect(r[1]).toMatchObject({ present: false, remark: "Medical leave noted", system: false });
  });

  it("shows system remarks to the student they are about, and not to others", async () => {
    const mine = (await call(S2, "my_attendance", [course])) as { remark: string | null; system: boolean }[];
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ remark: "Left after 10 minutes", system: true });
    const other = (await call(S3, "my_attendance", [course])) as unknown[];
    expect(other).toEqual([]);
  });

  it("lists live assessments only for enrolled students", async () => {
    await as(T, async () => {
      await sql("insert into public.ca_sessions (course_id, state) values ($1, 'waiting_room')", [course]);
    });
    const mine = (await call(S1, "my_live_assessments")) as { code: string; state: string }[];
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ code: "EC501", state: "waiting_room" });
    expect(await call(X, "my_live_assessments")).toEqual([]);
  });

  it("lets a student keep only their own phone and parent email", async () => {
    await as(S1, async () => {
      await sql("insert into public.student_profiles (user_id, phone, parent_email) values ($1, '+91 98765 43210', 'p@example.com')", [S1]);
    });
    const own = await as(S1, async () => (await sql("select phone from public.student_profiles")).rows);
    expect(own).toEqual([{ phone: "+91 98765 43210" }]);
    const others = await as(S2, async () => (await sql("select phone from public.student_profiles")).rows);
    expect(others).toEqual([]);
    await expect(as(S2, async () => sql("insert into public.student_profiles (user_id, phone) values ($1, '1')", [S1]))).rejects.toThrow();
  });
});
