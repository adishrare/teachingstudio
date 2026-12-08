/**
 * Migration 011: Resume continues the countdown from where it stopped (3.15 state table).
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
const signUp = async (email: string) =>
  (await sql("insert into auth.users (email) values ($1) returning id", [email])).rows[0].id as string;

d("Migration 011: pause and resume keep the time left", () => {
  let teacher: string, sessionId: string;

  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('t11@heritageit.edu.in','teacher')");
    teacher = await signUp("t11@heritageit.edu.in");
    await as(teacher, async () => {
      const ay = await sql("insert into public.academic_years (teacher_id, label) values (auth.uid(), '2026-2027') returning id");
      const sem = await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, auth.uid(), 'Odd', '2026-07-15') returning id", [ay.rows[0].id]);
      const c = await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, auth.uid(), 'DSP', 'EC501', 5, 3) returning id", [sem.rows[0].id]);
      const co = await sql("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO1', 'x', 3) returning id", [c.rows[0].id]);
      const q = await sql(
        "insert into public.questions (course_id, co_id, text, options, correct_index, bloom_level, band, verb, time_sec) values ($1, $2, 'Q', $3::jsonb, 0, 3, 'IOCQ', 'apply', 30) returning id",
        [c.rows[0].id, co.rows[0].id, JSON.stringify(["a", "b", "c", "d"])],
      );
      const q2 = await sql(
        "insert into public.questions (course_id, co_id, text, options, correct_index, bloom_level, band, verb, time_sec) values ($1, $2, 'Q2', $3::jsonb, 0, 3, 'IOCQ', 'apply', 45) returning id",
        [c.rows[0].id, co.rows[0].id, JSON.stringify(["a", "b", "c", "d"])],
      );
      sessionId = (
        await sql("insert into public.ca_sessions (course_id, title, question_ids, state) values ($1, 'Quiz', array[$2::uuid, $3::uuid], 'approved') returning id", [c.rows[0].id, q.rows[0].id, q2.rows[0].id])
      ).rows[0].id;
    });
  });

  afterAll(async () => {
    await dropDb?.();
  });

  const timing = () =>
    sql("select state, extract(epoch from question_ends_at - now()) as left, question_opened_at, paused_at from public.ca_sessions where id = $1", [sessionId]).then((r) => r.rows[0]);

  it("opening a question gives it its full time", async () => {
    await as(teacher, () => sql("update public.ca_sessions set state = 'question_open', current_question_index = 0 where id = $1", [sessionId]));
    expect(Math.round(Number((await timing()).left))).toBe(30);
  });

  it("pause records the moment; resume shifts the end by the length of the pause", async () => {
    const before = await sql("select question_ends_at, question_opened_at from public.ca_sessions where id = $1", [sessionId]);
    await as(teacher, () => sql("update public.ca_sessions set state = 'paused' where id = $1", [sessionId]));
    expect((await timing()).paused_at).not.toBeNull();
    await sql("select pg_sleep(1.2)");
    await as(teacher, () => sql("update public.ca_sessions set state = 'question_open' where id = $1", [sessionId]));
    const after = await sql("select question_ends_at, question_opened_at, paused_at from public.ca_sessions where id = $1", [sessionId]);
    const shift = (after.rows[0].question_ends_at.getTime() - before.rows[0].question_ends_at.getTime()) / 1000;
    expect(shift).toBeGreaterThan(1.1);
    expect(shift).toBeLessThan(2);
    expect(after.rows[0].question_opened_at.getTime() - before.rows[0].question_opened_at.getTime()).toBe(shift * 1000);
    expect(after.rows[0].paused_at).toBeNull();
  });

  it("the next question still gets its own full time", async () => {
    await as(teacher, () => sql("update public.ca_sessions set state = 'question_closed' where id = $1", [sessionId]));
    await as(teacher, () => sql("update public.ca_sessions set state = 'question_open', current_question_index = 1 where id = $1", [sessionId]));
    expect(Math.round(Number((await timing()).left))).toBe(45);
  });
});
