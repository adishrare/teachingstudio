/** Migration 047: a retest and study notes set for one student are seen by that student only. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip;
let db: Client;
let drop: (() => Promise<void>) | undefined;
const sql = (t: string, p: unknown[] = []) => db.query(t, p);
async function as<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  await sql("begin");
  try {
    await sql("set local role authenticated");
    await sql("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    const out = await fn();
    await sql("commit");
    return out;
  } catch (e) {
    await sql("rollback");
    throw e;
  }
}
const signUp = async (email: string) => (await sql("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [email, JSON.stringify({ full_name: email })])).rows[0].id as string;

d("Retests and study notes for one student (migration 047)", () => {
  let teacher: string, anna: string, ben: string, course: string, sa: string, sb: string;
  beforeAll(async () => {
    const f = await freshDatabase();
    db = f.db;
    drop = f.drop;
    await sql("insert into public.role_grants (email, role) values ('t@institute.edu.in','teacher')");
    teacher = await signUp("t@institute.edu.in");
    anna = await signUp("anna@institute.edu.in");
    ben = await signUp("ben@institute.edu.in");
    await as(teacher, async () => {
      const ay = await sql("insert into public.academic_years (teacher_id, label) values (auth.uid(), '2026-2027') returning id");
      const sem = await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, auth.uid(), 'Odd', '2026-07-15') returning id", [ay.rows[0].id]);
      course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, auth.uid(), 'DSP', 'EC501', 5, 3) returning id", [sem.rows[0].id])).rows[0].id;
      const mk = async (n: string, email: string) => {
        const r = await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ($1,$1,$1,$2,auth.uid()) returning id", [n, email]);
        await sql("insert into public.course_enrollments (course_id, student_id) values ($1,$2)", [course, r.rows[0].id]);
        return r.rows[0].id as string;
      };
      sa = await mk("Anna", "anna@institute.edu.in");
      sb = await mk("Ben", "ben@institute.edu.in");
      await sql("insert into public.tests (course_id, name, test_date, full_marks) values ($1, 'Class Test 1', '2026-09-01', 10)", [course]);
      await sql("insert into public.tests (course_id, name, test_date, full_marks, for_students) values ($1, 'Practice test: CO2', '2026-12-22', 7, $2)", [course, [sa]]);
      await sql("insert into public.materials (course_id, kind, title, note_text, visibility) values ($1, 'note', 'Unit 1 notes', 'for all', 'visible')", [course]);
      await sql("insert into public.materials (course_id, kind, title, note_text, visibility, audience) values ($1, 'note', 'Revision notes: CO2', 'for Anna', 'visible', $2)", [course, [sa]]);
    });
  });
  afterAll(async () => {
    await drop?.();
  });

  const testNames = (u: string) => as(u, async () => (await sql("select name from public.tests where course_id = $1 order by name", [course])).rows.map((r) => r.name as string));
  const noteTitles = (u: string) => as(u, async () => ((await sql("select public.my_course_materials($1) as r", [course])).rows[0].r.items as { title: string }[]).map((i) => i.title).sort());

  it("the teacher sees every test and note", async () => {
    expect(await testNames(teacher)).toEqual(["Class Test 1", "Practice test: CO2"]);
  });
  it("the student it is for sees the retest and the notes, with the class's own", async () => {
    expect(await testNames(anna)).toEqual(["Class Test 1", "Practice test: CO2"]);
    expect(await noteTitles(anna)).toEqual(["Revision notes: CO2", "Unit 1 notes"]);
  });
  it("another student sees neither, only what is for the whole class", async () => {
    expect(await testNames(ben)).toEqual(["Class Test 1"]);
    expect(await noteTitles(ben)).toEqual(["Unit 1 notes"]);
    const direct = await as(ben, async () => (await sql("select title from public.materials where course_id = $1 and kind = 'note'", [course])).rows.map((r) => r.title));
    expect(direct).toEqual(["Unit 1 notes"]);
  });
});
