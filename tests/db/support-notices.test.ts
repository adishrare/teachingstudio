/** Migration 048: support notes and help requests go only where they should. */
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

d("Support notes and help requests (migration 048)", () => {
  let teacher: string, other: string, anna: string, ben: string, course: string, sa: string, sb: string;
  beforeAll(async () => {
    const f = await freshDatabase();
    db = f.db;
    drop = f.drop;
    await sql("insert into public.role_grants (email, role) values ('t@institute.edu.in','teacher'), ('o@institute.edu.in','teacher')");
    teacher = await signUp("t@institute.edu.in");
    other = await signUp("o@institute.edu.in");
    anna = await signUp("anna@institute.edu.in");
    ben = await signUp("ben@institute.edu.in");
    await as(teacher, async () => {
      const ay = await sql("insert into public.academic_years (teacher_id, label) values (auth.uid(), '2026-2027') returning id");
      const sem = await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, auth.uid(), 'Odd', '2026-07-15') returning id", [ay.rows[0].id]);
      course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study, learner_cuts) values ($1, auth.uid(), 'DSP', 'EC501', 5, 3, $2) returning id", [sem.rows[0].id, JSON.stringify({ veryLow: 25, low: 45, high: 85 })])).rows[0].id;
      const mk = async (n: string, email: string) => {
        const r = await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ($1,$1,$1,$2,auth.uid()) returning id", [n, email]);
        await sql("insert into public.course_enrollments (course_id, student_id) values ($1,$2)", [course, r.rows[0].id]);
        return r.rows[0].id as string;
      };
      sa = await mk("Anna", "anna@institute.edu.in");
      sb = await mk("Ben", "ben@institute.edu.in");
    });
  });
  afterAll(async () => {
    await drop?.();
  });

  const send = (u: string, items: unknown[]) => as(u, async () => (await sql("select public.send_support_notices($1, $2) as r", [course, JSON.stringify(items)])).rows[0].r as { sent: number; skipped: number });
  const mine = (u: string) => as(u, async () => (await sql("select public.my_support_notice($1) as r", [course])).rows[0].r as { average: number; cut: number; tips: string[]; request: { kind: string; status: string; reply: string | null } | null } | null);

  it("keeps the course's own zone cuts", async () => {
    const r = await as(teacher, async () => (await sql("select learner_cuts from public.courses where id = $1", [course])).rows[0].learner_cuts);
    expect(r).toEqual({ veryLow: 25, low: 45, high: 85 });
  });

  it("only the course's teacher can send notes", async () => {
    await expect(send(other, [{ studentId: sa, average: 30, cut: 40, tips: [] }])).rejects.toThrow(/Only the course teacher/);
    await expect(send(anna, [{ studentId: sa, average: 30, cut: 40, tips: [] }])).rejects.toThrow(/Only the course teacher/);
  });

  it("a student reads only their own note", async () => {
    expect(await send(teacher, [{ studentId: sa, average: 32.5, cut: 40, tips: ["Revisit CO2"] }])).toEqual({ sent: 1, skipped: 0 });
    const a = await mine(anna);
    expect(a?.average).toBe(32.5);
    expect(a?.tips).toEqual(["Revisit CO2"]);
    expect(await mine(ben)).toBeNull();
    const own = await as(anna, async () => sql("select count(*)::int as n from public.learner_notices"));
    expect(own.rows[0].n).toBe(1);
    const theirs = await as(ben, async () => sql("select count(*)::int as n from public.learner_notices"));
    expect(theirs.rows[0].n).toBe(0);
    await expect(as(anna, async () => sql("insert into public.learner_notices (course_id, student_id, average, cut) values ($1, $2, 90, 40)", [course, sa]))).rejects.toThrow();
  });

  it("does not send a second note within 14 days, nor to a student outside the course", async () => {
    expect(await send(teacher, [{ studentId: sa, average: 30, cut: 40, tips: [] }])).toEqual({ sent: 0, skipped: 1 });
    const stranger = (await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ('Z','Z','Z','z@x.in',$1) returning id", [teacher])).rows[0].id;
    expect(await send(teacher, [{ studentId: stranger, average: 10, cut: 40, tips: [] }])).toEqual({ sent: 0, skipped: 1 });
  });

  it("asks for help once a week, and the teacher answers in the inbox", async () => {
    await as(anna, async () => sql("select public.ask_for_help($1, 'remedy', 'Please send practice on CO2')", [course]));
    await expect(as(anna, async () => sql("select public.ask_for_help($1, 'talk', '')", [course]))).rejects.toThrow(/already asked this week/);
    await expect(as(ben, async () => sql("select public.ask_for_help($1, 'bogus', '')", [course]))).rejects.toThrow(/Unknown request/);
    const inbox = await as(teacher, async () => (await sql("select public.course_help_requests($1) as r", [course])).rows[0].r as { id: string; name: string; kind: string; status: string }[]);
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ name: "Anna", kind: "remedy", status: "open" });
    await expect(as(other, async () => sql("select public.course_help_requests($1)", [course]))).rejects.toThrow(/Only the course teacher/);
    await expect(as(anna, async () => sql("select public.answer_help_request($1, 'x', true)", [inbox[0]!.id]))).rejects.toThrow(/Only the course teacher/);
    await as(teacher, async () => sql("select public.answer_help_request($1, 'Practice set sent', true)", [inbox[0]!.id]));
    const a = await mine(anna);
    expect(a?.request).toMatchObject({ kind: "remedy", status: "done", reply: "Practice set sent" });
  });

  it("the bell tells the student a note is waiting, and no one else", async () => {
    const bell = (u: string) => as(u, async () => (await sql("select public.my_notifications() as r")).rows[0].r.items as { kind: string; section: string }[]);
    expect((await bell(anna)).some((i) => i.kind === "support" && i.section === "support")).toBe(true);
    expect((await bell(ben)).some((i) => i.kind === "support")).toBe(false);
  });
});
