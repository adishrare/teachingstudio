/** Migration 040: an assignment can be limited to students at or above an attendance cut-off, enforced in the database. */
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

d("Assignment attendance cut-off (migration 040)", () => {
  let teacher: string, good: string, poor: string, fresh: string;
  let course: string, asg: string;
  let sidGood: string, sidPoor: string, sidFresh: string;

  beforeAll(async () => {
    const f = await freshDatabase();
    db = f.db;
    drop = f.drop;
    await sql("insert into public.role_grants (email, role) values ('t@institute.edu.in','teacher')");
    teacher = await signUp("t@institute.edu.in");
    good = await signUp("good@institute.edu.in");
    poor = await signUp("poor@institute.edu.in");
    fresh = await signUp("fresh@institute.edu.in");
    await as(teacher, async () => {
      const ay = await sql("insert into public.academic_years (teacher_id, label) values (auth.uid(), '2026-2027') returning id");
      const sem = await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, auth.uid(), 'Odd', '2026-07-15') returning id", [ay.rows[0].id]);
      course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, auth.uid(), 'DSP', 'EC501', 5, 3) returning id", [sem.rows[0].id])).rows[0].id;
      const mk = async (n: string, email: string) => {
        const r = await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ($1, $2, $2, $3, auth.uid()) returning id", [n, n, email]);
        await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [course, r.rows[0].id]);
        return r.rows[0].id as string;
      };
      sidGood = await mk("Good", "good@institute.edu.in");
      sidPoor = await mk("Poor", "poor@institute.edu.in");
      sidFresh = await mk("Fresh", "fresh@institute.edu.in");
      // 4 classes: Good present at all 4 (100%), Poor at 2 (50%); Fresh has no attendance rows at all
      for (let i = 0; i < 4; i++) {
        const s = await sql("insert into public.attendance_sessions (course_id, session_date, created_by) values ($1, $2, auth.uid()) returning id", [course, `2026-08-0${i + 1}`]);
        await sql("insert into public.attendance_entries (session_id, student_id, present) values ($1, $2, true), ($1, $3, $4)", [s.rows[0].id, sidGood, sidPoor, i < 2]);
      }
      asg = (await sql(
        `insert into public.assignments (course_id, title, state, due_at, min_attendance_pct, questions_json)
         values ($1, 'A1', 'open', now() + interval '1 day', 75, '[{"id":"q1","prompt":"p","marks":5,"modelAnswer":"SECRET"}]') returning id`, [course])).rows[0].id;
    });
  });
  afterAll(async () => { await drop?.(); });

  it("computes attendance in percent and leaves it null when nothing is recorded", async () => {
    expect((await sql("select public.student_attendance_pct($1,$2) p", [course, sidGood])).rows[0].p).toBe("100.0");
    expect((await sql("select public.student_attendance_pct($1,$2) p", [course, sidPoor])).rows[0].p).toBe("50.0");
    expect((await sql("select public.student_attendance_pct($1,$2) p", [course, sidFresh])).rows[0].p).toBeNull();
  });

  it("counts theory classes only: a lab session does not change attendance (migration 044)", async () => {
    const labId = await as(teacher, async () => {
      const lab = await sql("insert into public.attendance_sessions (course_id, session_date, lab_group_label, created_by) values ($1, '2026-08-20', 'Batch A', auth.uid()) returning id", [course]);
      await sql("insert into public.attendance_entries (session_id, student_id, present) values ($1, $2, false)", [lab.rows[0].id, sidGood]);
      return lab.rows[0].id as string;
    });
    expect((await sql("select public.student_attendance_pct($1,$2) p", [course, sidGood])).rows[0].p).toBe("100.0");
    await sql("delete from public.attendance_sessions where id = $1", [labId]);
  });

  it("shows the questions only to students at or above the cut-off", async () => {
    const ok = await rpc(good, "my_assignment", [asg]);
    expect(ok).toMatchObject({ ok: true, eligible: true, minAttendancePct: 75 });
    expect(ok.assignment.questions).toHaveLength(1);
    const no = await rpc(poor, "my_assignment", [asg]);
    expect(no).toMatchObject({ ok: true, eligible: false, minAttendancePct: 75, attendancePct: 50 });
    expect(no.assignment.questions).toEqual([]);
    expect(JSON.stringify(no)).not.toContain("SECRET");
    expect((await rpc(fresh, "my_assignment", [asg])).eligible).toBe(true);
  });

  it("marks each assignment in the student's list", async () => {
    expect((await rpc(poor, "my_assignments")) as unknown as any[]).toEqual([expect.objectContaining({ eligible: false, minAttendancePct: 75, attendancePct: 50 })]);
    expect((await rpc(good, "my_assignments")) as unknown as any[]).toEqual([expect.objectContaining({ eligible: true })]);
  });

  it("refuses answers from a student below the cut-off, even straight to the table", async () => {
    await expect(as(poor, () => sql("insert into public.assignment_submissions (assignment_id, question_id, student_id, answer_text, status) values ($1,'q1',$2,'x','draft')", [asg, sidPoor]))).rejects.toThrow(/below the minimum of 75/);
    await as(good, () => sql("insert into public.assignment_submissions (assignment_id, question_id, student_id, answer_text, status) values ($1,'q1',$2,'x','draft')", [asg, sidGood]));
  });

  it("follows the cut-off when the teacher lowers or removes it", async () => {
    await as(teacher, () => sql("update public.assignments set min_attendance_pct = 50 where id = $1", [asg]));
    expect((await rpc(poor, "my_assignment", [asg])).eligible).toBe(true);
    await as(teacher, () => sql("update public.assignments set min_attendance_pct = 100 where id = $1", [asg]));
    expect((await rpc(poor, "my_assignment", [asg])).eligible).toBe(false);
    await as(teacher, () => sql("update public.assignments set min_attendance_pct = null where id = $1", [asg]));
    expect((await rpc(poor, "my_assignment", [asg])).eligible).toBe(true);
    await expect(sql("update public.assignments set min_attendance_pct = 120 where id = $1", [asg])).rejects.toThrow(/check constraint/);
  });
});
