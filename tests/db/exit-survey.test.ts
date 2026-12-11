/**
 * Migration 028: the course exit survey. Students answer for themselves, the teacher sees class means only
 * (hidden under 3 answers), nobody reads individual answers.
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

d("Course exit survey (migration 028)", () => {
  let T: string, S: string[], X: string, course: string, co: string[];

  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('es@institute.edu.in','teacher')");
    T = await signUp("es@institute.edu.in", "Dr Teacher");
    S = [];
    for (const n of ["a", "b", "c", "d"]) S.push(await signUp(`es${n}@institute.edu.in`, `Student ${n}`));
    X = await signUp("esx@institute.edu.in", "Outsider");
    await as(T, async () => {
      const ay = await sql("insert into public.academic_years (teacher_id, label) values (auth.uid(), '2026-2027') returning id");
      const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, auth.uid(), 'Odd', '2026-07-15') returning id", [ay.rows[0].id])).rows[0].id;
      course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, auth.uid(), 'Signals', 'EC501', 5, 3) returning id", [sem])).rows[0].id;
      co = [];
      for (const c of ["CO1", "CO2"]) co.push((await sql("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, $2, 'Explain it', 2) returning id", [course, c])).rows[0].id);
      for (const n of ["a", "b", "c", "d"]) {
        const id = (await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ($1,$2,$3,$4, auth.uid()) returning id", [`Student ${n}`, `R-${n}`, `U-${n}`, `es${n}@institute.edu.in`])).rows[0].id;
        await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [course, id]);
      }
    });
  });
  afterAll(async () => {
    await db?.end();
    await dropDb?.();
  });

  it("is closed until the teacher opens it, and only the course teacher can open it", async () => {
    const f = (await call(S[0]!, "my_exit_survey", [course])) as { isOpen: boolean; cos: unknown[]; mine: unknown };
    expect(f.isOpen).toBe(false);
    expect(f.cos).toHaveLength(2);
    await expect(call(S[0]!, "submit_exit_survey", [course, { [co[0]!]: 3 }])).rejects.toThrow(/not open/);
    await expect(call(S[0]!, "exit_survey_set_open", [course, true])).rejects.toThrow(/course teacher/);
    await call(T, "exit_survey_set_open", [course, true]);
    expect(((await call(S[0]!, "my_exit_survey", [course])) as { isOpen: boolean }).isOpen).toBe(true);
  });

  it("accepts only ratings 1 to 3, only for the student's own course, and lets the student change them", async () => {
    await expect(call(S[0]!, "submit_exit_survey", [course, { [co[0]!]: 4 }])).rejects.toThrow(/1, 2 or 3/);
    await expect(call(S[0]!, "submit_exit_survey", [course, { [co[0]!]: 2.5 }])).rejects.toThrow(/1, 2 or 3/);
    await expect(call(X, "submit_exit_survey", [course, { [co[0]!]: 3 }])).rejects.toThrow(/not enrolled/);
    await call(S[0]!, "submit_exit_survey", [course, { [co[0]!]: 1, [co[1]!]: 2 }]);
    await call(S[0]!, "submit_exit_survey", [course, { [co[0]!]: 3, [co[1]!]: 2 }]);
    expect(((await call(S[0]!, "my_exit_survey", [course])) as { mine: Record<string, number> }).mine[co[0]!]).toBe(3);
  });

  it("shows the teacher means only from 3 answers, and no one can read individual answers", async () => {
    let s = (await call(T, "exit_survey_summary", [course])) as { respondents: number; enrolled: number; means: Record<string, number> };
    expect(s).toMatchObject({ respondents: 1, enrolled: 4, means: {} });
    await call(S[1]!, "submit_exit_survey", [course, { [co[0]!]: 2, [co[1]!]: 1 }]);
    await call(S[2]!, "submit_exit_survey", [course, { [co[0]!]: 1, [co[1]!]: 1 }]);
    s = (await call(T, "exit_survey_summary", [course])) as typeof s;
    expect(s.respondents).toBe(3);
    expect(Number(s.means[co[0]!])).toBeCloseTo(2, 2); // (3 + 2 + 1) / 3
    expect(Number(s.means[co[1]!])).toBeCloseTo(1.33, 2);
    await expect(call(X, "exit_survey_summary", [course])).rejects.toThrow(/course teacher/);
    for (const u of [T, S[0]!, X]) await expect(as(u, () => sql("select * from public.course_exit_responses"))).rejects.toThrow(/permission denied/);
  });

  it("closing stops changes", async () => {
    await call(T, "exit_survey_set_open", [course, false]);
    await expect(call(S[3]!, "submit_exit_survey", [course, { [co[0]!]: 3 }])).rejects.toThrow(/not open/);
  });
});
