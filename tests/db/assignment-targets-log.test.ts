/** Migration 042: who gets an assignment (selected students, k of n questions) and the log of marks changed after publishing. */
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
const rpc = (u: string, fn: string, args: unknown[] = []) =>
  as(u, async () => (await sql(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args)).rows[0].r as Record<string, any>);

d("Assignment targets and the mark log (migration 042)", () => {
  let teacher: string, anna: string, ben: string, cara: string;
  let course: string, sidA: string, sidB: string, sidC: string, asg: string;
  const ins = (u: string, sid: string, q: string) =>
    as(u, () => sql("insert into public.assignment_submissions (assignment_id, question_id, student_id, answer_text, status) values ($1,$2,$3,'x','draft')", [asg, q, sid]));

  beforeAll(async () => {
    const f = await freshDatabase();
    db = f.db;
    drop = f.drop;
    await sql("insert into public.role_grants (email, role) values ('t@institute.edu.in','teacher')");
    teacher = await signUp("t@institute.edu.in");
    anna = await signUp("anna@institute.edu.in");
    ben = await signUp("ben@institute.edu.in");
    cara = await signUp("cara@institute.edu.in");
    await as(teacher, async () => {
      const ay = await sql("insert into public.academic_years (teacher_id, label) values (auth.uid(), '2026-2027') returning id");
      const sem = await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, auth.uid(), 'Odd', '2026-07-15') returning id", [ay.rows[0].id]);
      course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, auth.uid(), 'DSP', 'EC501', 5, 3) returning id", [sem.rows[0].id])).rows[0].id;
      const mk = async (n: string, email: string) => {
        const r = await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ($1,$1,$1,$2,auth.uid()) returning id", [n, email]);
        await sql("insert into public.course_enrollments (course_id, student_id) values ($1,$2)", [course, r.rows[0].id]);
        return r.rows[0].id as string;
      };
      sidA = await mk("Anna", "anna@institute.edu.in");
      sidB = await mk("Ben", "ben@institute.edu.in");
      sidC = await mk("Cara", "cara@institute.edu.in");
      asg = (await sql(
        `insert into public.assignments (course_id, title, state, due_at, questions_json)
         values ($1,'A1','open', now() + interval '1 day', '[{"id":"q1","prompt":"p1","marks":5,"modelAnswer":"S"},{"id":"q2","prompt":"p2","marks":5},{"id":"q3","prompt":"p3","marks":5}]') returning id`, [course])).rows[0].id;
    });
  });
  afterAll(async () => { await drop?.(); });

  it("goes to everyone while there are no target rows", async () => {
    expect((await rpc(cara, "my_assignment", [asg])).assignment.questions).toHaveLength(3);
  });

  it("goes only to the selected students, each with their own questions", async () => {
    await as(teacher, () => sql("insert into public.assignment_targets (assignment_id, student_id, question_ids) values ($1,$2,array['q1','q3']), ($1,$3,null)", [asg, sidA, sidB]));
    const a = await rpc(anna, "my_assignment", [asg]);
    expect(a.assignment.questions.map((q: any) => q.id)).toEqual(["q1", "q3"]);
    expect(JSON.stringify(a)).not.toContain('"S"');
    expect((await rpc(ben, "my_assignment", [asg])).assignment.questions).toHaveLength(3);
    expect(await rpc(cara, "my_assignment", [asg])).toMatchObject({ ok: false, error: "not_targeted" });
    expect(((await rpc(cara, "my_assignments")) as unknown as any[]).length).toBe(0);
    expect(((await rpc(anna, "my_assignments")) as unknown as any[]).length).toBe(1);
  });

  it("refuses answers to questions a student was not given, or from a student left out", async () => {
    await expect(ins(anna, sidA, "q2")).rejects.toThrow(/not given to you/);
    await ins(anna, sidA, "q1");
    await expect(ins(cara, sidC, "q1")).rejects.toThrow(/not given to you/);
  });

  it("students cannot read or change the target rows", async () => {
    expect((await as(anna, () => sql("select * from public.assignment_targets"))).rowCount).toBe(0);
    expect((await as(anna, () => sql("delete from public.assignment_targets where assignment_id = $1", [asg]))).rowCount).toBe(0);
  });

  it("records only the questions each student was given when the assignment closes", async () => {
    await sql("update public.assignments set due_at = now() - interval '1 hour' where id = $1", [asg]);
    await rpc(teacher, "finalize_assignment", [asg]);
    const rows = (await sql("select student_id, question_id, status from public.assignment_submissions where assignment_id=$1 order by student_id, question_id", [asg])).rows;
    const of = (sid: string) => rows.filter((r) => r.student_id === sid).map((r) => r.question_id).sort();
    expect(of(sidA)).toEqual(["q1", "q3"]);
    expect(of(sidB)).toEqual(["q1", "q2", "q3"]);
    expect(of(sidC)).toEqual([]);
  });

  it("logs a mark changed after results are published, and demands a reason", async () => {
    const sub = (await sql("select id from public.assignment_submissions where assignment_id=$1 and student_id=$2 and question_id='q1'", [asg, sidB])).rows[0].id;
    await as(teacher, () => sql("insert into public.assignment_evaluations (submission_id, marks, comment, accepted_at, accepted_by) values ($1, 3, '', now(), auth.uid())", [sub]));
    // before publishing a change is free
    await as(teacher, () => sql("update public.assignment_evaluations set marks = 4 where submission_id = $1", [sub]));
    expect((await sql("select count(*)::int n from public.assignment_mark_log")).rows[0].n).toBe(0);
    await sql("update public.assignments set state = 'results_published' where id = $1", [asg]);
    await expect(as(teacher, () => sql("update public.assignment_evaluations set marks = 5 where submission_id = $1", [sub]))).rejects.toThrow(/say why/);
    await as(teacher, () => sql("update public.assignment_evaluations set marks = 5, change_reason = 'Re-checked the derivation' where submission_id = $1", [sub]));
    const log = (await as(teacher, () => sql("select old_marks, new_marks, reason, changed_by from public.assignment_mark_log"))).rows;
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ old_marks: "4.00", new_marks: "5.00", reason: "Re-checked the derivation", changed_by: teacher });
    // a comment-only change needs no reason
    await as(teacher, () => sql("update public.assignment_evaluations set comment = 'good' where submission_id = $1", [sub]));
    expect((await as(anna, () => sql("select * from public.assignment_mark_log"))).rowCount).toBe(0);
  });
});

d("AI usage meter (migration 043)", () => {
  it("accepts the assignment AI tasks and still refuses unknown ones", async () => {
    const f = await freshDatabase();
    try {
      const q = (task: string) => f.db.query("insert into public.ai_usage (user_id, task, provider, model) select id, $1, 'gemini', 'm' from auth.users limit 1", [task]);
      await f.db.query("insert into auth.users (email) values ('u@x.in')");
      for (const t of ["asg_generate", "asg_model", "asg_marks", "questions"]) await expect(q(t)).resolves.toBeTruthy();
      await expect(q("nonsense")).rejects.toThrow(/ai_usage_task_check/);
    } finally {
      await f.drop();
    }
  });
});
