/** Migration 045: comments on highlighted parts of an answer reach the student only after results are published and the mark accepted. */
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

d("Highlight comments (migration 045)", () => {
  let teacher: string, anna: string, ben: string, course: string, asg: string, subAnna: string, subBen: string, sa: string, sb: string;
  const results = (u: string) => as(u, async () => (await sql("select public.my_assignment_results($1) as r", [course])).rows[0].r as any[]);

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
      asg = (await sql(`insert into public.assignments (course_id, title, state, due_at, questions_json)
        values ($1,'A1','under_evaluation', now() - interval '1 day', '[{"id":"q1","prompt":"p1","marks":5}]') returning id`, [course])).rows[0].id;
    });
    // Students write their answers; here they are put in directly.
    const ins = async (sid: string) => (await sql("insert into public.assignment_submissions (assignment_id, question_id, student_id, answer_text, status) values ($1,'q1',$2,'The pole lies at minus one over RC','submitted') returning id", [asg, sid])).rows[0].id as string;
    subAnna = await ins(sa);
    subBen = await ins(sb);
  });
  afterAll(async () => { await drop?.(); });

  it("stores comments with the evaluation, and refuses a malformed or oversized list", async () => {
    await as(teacher, () => sql(`insert into public.assignment_evaluations (submission_id, marks, comment, accepted_at, accepted_by, highlights)
      values ($1, 4, 'good', now(), auth.uid(), '[{"s":4,"e":8,"c":"Which pole?"}]')`, [subAnna]));
    await expect(as(teacher, () => sql("update public.assignment_evaluations set highlights = '{\"a\":1}' where submission_id = $1", [subAnna]))).rejects.toThrow(/highlights_shape/);
    const many = JSON.stringify(Array.from({ length: 41 }, (_, i) => ({ s: i, e: i + 1, c: "x" })));
    await expect(as(teacher, () => sql("update public.assignment_evaluations set highlights = $2::jsonb where submission_id = $1", [subAnna, many]))).rejects.toThrow(/highlights_shape/);
  });

  it("shows the student nothing until results are published", async () => {
    expect(await results(anna)).toEqual([]);
  });

  it("shows the student their own highlights after publishing, and no one else's", async () => {
    await as(teacher, () => sql(`insert into public.assignment_evaluations (submission_id, marks, comment, accepted_at, accepted_by, highlights)
      values ($1, 2, '', now(), auth.uid(), '[{"s":0,"e":3,"c":"Secret for Ben"}]')`, [subBen]));
    await sql("update public.assignments set state = 'results_published' where id = $1", [asg]);
    const a = await results(anna);
    expect(a[0].questions[0].highlights).toEqual([{ s: 4, e: 8, c: "Which pole?" }]);
    expect(JSON.stringify(a)).not.toContain("Secret for Ben");
    expect((await results(ben))[0].questions[0].highlights[0].c).toBe("Secret for Ben");
  });

  it("the usage meter accepts the remedy task", async () => {
    await expect(sql("insert into public.ai_usage (user_id, task, provider, model) values ($1, 'asg_remedy', 'gemini', 'm')", [teacher])).resolves.toBeTruthy();
  });
});
