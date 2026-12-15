/** Migration 041: past the deadline, drafts are submitted as they stand and untouched questions are recorded (AS-21). */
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

d("Assignments close at the deadline (migration 041)", () => {
  let teacher: string, anna: string, ben: string, outsider: string;
  let course: string, sidAnna: string, sidBen: string, asg: string;
  const statusOf = async (sid: string, q: string) => (await sql("select status, submitted_at from public.assignment_submissions where assignment_id=$1 and student_id=$2 and question_id=$3", [asg, sid, q])).rows[0];

  beforeAll(async () => {
    const f = await freshDatabase();
    db = f.db;
    drop = f.drop;
    await sql("insert into public.role_grants (email, role) values ('t@institute.edu.in','teacher')");
    teacher = await signUp("t@institute.edu.in");
    anna = await signUp("anna@institute.edu.in");
    ben = await signUp("ben@institute.edu.in");
    outsider = await signUp("out@institute.edu.in");
    await as(teacher, async () => {
      const ay = await sql("insert into public.academic_years (teacher_id, label) values (auth.uid(), '2026-2027') returning id");
      const sem = await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, auth.uid(), 'Odd', '2026-07-15') returning id", [ay.rows[0].id]);
      course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, auth.uid(), 'DSP', 'EC501', 5, 3) returning id", [sem.rows[0].id])).rows[0].id;
      const mk = async (n: string, email: string) => {
        const r = await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ($1,$1,$1,$2,auth.uid()) returning id", [n, email]);
        await sql("insert into public.course_enrollments (course_id, student_id) values ($1,$2)", [course, r.rows[0].id]);
        return r.rows[0].id as string;
      };
      sidAnna = await mk("Anna", "anna@institute.edu.in");
      sidBen = await mk("Ben", "ben@institute.edu.in");
      asg = (await sql(
        `insert into public.assignments (course_id, title, state, due_at, questions_json)
         values ($1,'A1','open', now() + interval '1 day', '[{"id":"q1","prompt":"p","marks":5},{"id":"q2","prompt":"p","marks":5},{"id":"q3","prompt":"p","marks":5}]') returning id`, [course])).rows[0].id;
    });
    // Anna: q1 submitted, q2 a draft with text, q3 untouched. Ben: q1 an empty draft only.
    await as(anna, () => sql("insert into public.assignment_submissions (assignment_id, question_id, student_id, answer_text, status) values ($1,'q1',$2,'done','submitted'), ($1,'q2',$2,'half way','draft')", [asg, sidAnna]));
    await as(ben, () => sql("insert into public.assignment_submissions (assignment_id, question_id, student_id, answer_text, status) values ($1,'q1',$2,'','draft')", [asg, sidBen]));
  });
  afterAll(async () => { await drop?.(); });

  it("does nothing before the deadline", async () => {
    expect(await rpc(anna, "finalize_assignment", [asg])).toMatchObject({ ok: true, closed: false });
    expect((await statusOf(sidAnna, "q2")).status).toBe("draft");
    expect(await statusOf(sidAnna, "q3")).toBeUndefined();
  });

  it("refuses someone who is not on the course", async () => {
    expect(await rpc(outsider, "finalize_assignment", [asg])).toMatchObject({ ok: false, error: "not_allowed" });
  });

  it("after the deadline submits drafts as they stand and records what was never answered", async () => {
    await sql("update public.assignments set due_at = now() - interval '1 hour' where id = $1", [asg]);
    expect(await rpc(anna, "finalize_assignment", [asg])).toMatchObject({ ok: true, closed: true, submittedDrafts: 1, emptyDrafts: 1 });
    expect(await statusOf(sidAnna, "q1")).toMatchObject({ status: "submitted" });
    const q2 = await statusOf(sidAnna, "q2");
    expect(q2.status).toBe("submitted");
    expect(q2.submitted_at).not.toBeNull();
    expect((await statusOf(sidAnna, "q3")).status).toBe("not_submitted");
    expect((await statusOf(sidBen, "q1")).status).toBe("not_submitted");
    expect((await statusOf(sidBen, "q2")).status).toBe("not_submitted");
    const text = (await sql("select answer_text from public.assignment_submissions where assignment_id=$1 and student_id=$2 and question_id='q2'", [asg, sidAnna])).rows[0].answer_text;
    expect(text).toBe("half way");
  });

  it("can be called again without changing anything, by the teacher too", async () => {
    const before = (await sql("select count(*)::int n from public.assignment_submissions where assignment_id=$1", [asg])).rows[0].n;
    expect(await rpc(teacher, "finalize_assignment", [asg])).toMatchObject({ ok: true, closed: true, submittedDrafts: 0, recordedNotSubmitted: 0 });
    expect((await sql("select count(*)::int n from public.assignment_submissions where assignment_id=$1", [asg])).rows[0].n).toBe(before);
  });

  it("still blocks a student from writing an answer after the deadline", async () => {
    await expect(as(ben, () => sql("update public.assignment_submissions set answer_text='late' , status='draft' where assignment_id=$1 and student_id=$2 and question_id='q1'", [asg, sidBen]))).rejects.toThrow(/deadline has passed|already been submitted|not open/);
  });

  it("takes no late answers, even if an old late date was set", async () => {
    const a2 = (await sql(`insert into public.assignments (course_id, title, state, due_at, allow_late, late_until, questions_json)
      values ($1,'A2','open', now() - interval '1 hour', true, now() + interval '1 day', '[{"id":"q1","prompt":"p","marks":5}]') returning id`, [course])).rows[0].id;
    expect(await rpc(anna, "finalize_assignment", [a2])).toMatchObject({ ok: true, closed: true });
    await expect(as(anna, () => sql("insert into public.assignment_submissions (assignment_id, question_id, student_id, answer_text, status) values ($1,'q1',$2,'x','draft')", [a2, sidAnna]))).rejects.toThrow(/deadline has passed|already|not_submitted|duplicate/);
  });
});
