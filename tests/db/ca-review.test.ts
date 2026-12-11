/** Migration 031: after a live question closes, a student sees the class split by option and the correct answer. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const URL = process.env.TEST_DATABASE_URL;
const d = URL ? describe : describe.skip;
let db: Client;
let dropDb: (() => Promise<void>) | undefined;
const sql = (text: string, params: unknown[] = []) => db.query(text, params);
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
const signUp = async (email: string, name: string) =>
  (await sql("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [email, JSON.stringify({ full_name: name })])).rows[0].id as string;
const rpc = (user: string, fn: string, args: unknown[]) => as(user, async () => (await sql(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args)).rows[0].r);

d("Live question review (migration 031)", () => {
  const U: string[] = [];
  const SID: string[] = [];
  let X: string, session: string, question: string;

  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('cr@institute.edu.in','teacher')");
    const T = await signUp("cr@institute.edu.in", "Dr Teacher");
    for (let i = 0; i < 4; i++) U.push(await signUp(`cr${i}@institute.edu.in`, `Student ${i}`));
    X = await signUp("crx@institute.edu.in", "Outsider");
    await as(T, async () => {
      const ay = await sql("insert into public.academic_years (teacher_id, label) values (auth.uid(), '2026-2027') returning id");
      const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, auth.uid(), 'Odd', '2026-07-15') returning id", [ay.rows[0].id])).rows[0].id;
      const course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, auth.uid(), 'Signals', 'EC501', 5, 3) returning id", [sem])).rows[0].id;
      for (let i = 0; i < 4; i++) {
        const s = await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ($1,$2,$3,$4, auth.uid()) returning id", [`Student ${i}`, `R0${i}`, `U0${i}`, `cr${i}@institute.edu.in`]);
        SID.push(s.rows[0].id);
        await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [course, s.rows[0].id]);
      }
      const co = (await sql("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO1', 'Apply', 3) returning id", [course])).rows[0].id;
      question = (await sql(`insert into public.questions (course_id, co_id, text, options, correct_index, bloom_level, band, marks, time_sec, status) values ($1,$2,'ROC?','["a","b","c","d"]',1,3,'IOCQ',1,30,'approved') returning id`, [course, co])).rows[0].id;
      session = (await sql("insert into public.ca_sessions (course_id, title, question_ids, state) values ($1,'Quiz',array[$2::uuid],'approved') returning id", [course, question])).rows[0].id;
    });
    await sql("update public.ca_sessions set state = 'question_open', current_question_index = 0 where id = $1", [session]);
  });
  afterAll(async () => {
    await dropDb?.();
  });

  const join = (i: number) => sql("insert into public.ca_participants (session_id, student_id, device_id) values ($1,$2,$3)", [session, SID[i], `device-${i}-xxxx`]);
  const answer = (i: number, opt: number) =>
    sql("insert into public.ca_responses (session_id, question_id, student_id, selected_option, is_correct, marks, nonce) values ($1,$2,$3,$4,$5,$6,$7)", [session, question, SID[i], opt, opt === 1, opt === 1 ? 1 : 0, `nonce-${i}-aaaaaaaa`]);

  it("shows nothing while the question is open", async () => {
    await join(0);
    await answer(0, 1);
    expect(await rpc(U[0]!, "ca_question_review", [session])).toMatchObject({ ok: false, error: "question_open" });
  });

  it("with fewer than 3 answers gives the correct option only, no percentages", async () => {
    await sql("update public.ca_sessions set state = 'question_closed' where id = $1", [session]);
    const r = await rpc(U[0]!, "ca_question_review", [session]);
    expect(r).toMatchObject({ ok: true, correct: 1, mine: 1, percent: null, answered: null, students: 4 });
  });

  it("with 3 or more answers gives the share per option, the answer key and the student's own pick", async () => {
    await join(1);
    await join(2);
    await join(3);
    await answer(1, 1);
    await answer(2, 0);
    await answer(3, 1);
    const r = (await rpc(U[2]!, "ca_question_review", [session])) as { percent: number[]; correct: number; mine: number; answered: number; students: number };
    expect(r.percent).toEqual([25, 75, 0, 0]);
    expect(r).toMatchObject({ correct: 1, mine: 0, answered: 4, students: 4 });
  });

  it("is refused to outsiders", async () => {
    expect(await rpc(X, "ca_question_review", [session])).toMatchObject({ ok: false, error: "not_enrolled" });
  });
});
