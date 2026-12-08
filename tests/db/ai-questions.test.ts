/**
 * Migration 010: topic notes, result cache and AI usage meter for CA questions (3.15.5, AI-2).
 * Runs only when TEST_DATABASE_URL is set (see roles-and-ca.test.ts).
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

d("Migration 010: AI questions from study materials", () => {
  let teacher: string, other: string, student: string, admin: string;
  let courseId: string, topicId: string;

  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('t10@heritageit.edu.in','teacher'), ('o10@heritageit.edu.in','teacher'), ('a10@heritageit.edu.in','institute_admin')");
    teacher = await signUp("t10@heritageit.edu.in");
    other = await signUp("o10@heritageit.edu.in");
    student = await signUp("s10@heritageit.edu.in");
    admin = await signUp("a10@heritageit.edu.in");
    await as(teacher, async () => {
      const ay = await sql("insert into public.academic_years (teacher_id, label) values (auth.uid(), '2026-2027') returning id");
      const sem = await sql(
        "insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, auth.uid(), 'Odd', '2026-07-15') returning id",
        [ay.rows[0].id],
      );
      courseId = (
        await sql(
          "insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, auth.uid(), 'DSP', 'EC501', 5, 3) returning id",
          [sem.rows[0].id],
        )
      ).rows[0].id;
      const st = await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ('S','R1','U1','s10@heritageit.edu.in', auth.uid()) returning id");
      await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [courseId, st.rows[0].id]);
      topicId = (await sql("insert into public.topics (course_id, module_name, title) values ($1, 'Module 1', 'Z-transform') returning id", [courseId])).rows[0].id;
    });
  });

  afterAll(async () => {
    await dropDb?.();
  });

  it("the course's teacher saves and updates topic notes (the function's upsert)", async () => {
    await as(teacher, async () => {
      await sql("insert into public.topic_notes (course_id, topic_id, source_key, notes) values ($1, $2, 'k1', '[m3fa2c-p4] ROC')", [courseId, topicId]);
      await sql(
        "insert into public.topic_notes (course_id, topic_id, source_key, notes) values ($1, $2, 'k2', 'v2') on conflict (course_id, topic_id) do update set source_key = excluded.source_key, notes = excluded.notes",
        [courseId, topicId],
      );
      const r = await sql("select source_key, notes from public.topic_notes");
      expect(r.rows).toEqual([{ source_key: "k2", notes: "v2" }]);
    });
  });

  it("students, other teachers and anonymous visitors cannot read or write notes or cached questions", async () => {
    await as(teacher, () => sql("insert into public.ai_result_cache (key, course_id, task, result) values ('q:1', $1, 'questions', '[]')", [courseId]));
    for (const who of [student, other]) {
      await as(who, async () => {
        expect((await sql("select * from public.topic_notes")).rowCount).toBe(0);
        expect((await sql("select * from public.ai_result_cache")).rowCount).toBe(0);
      });
      await expect(
        as(who, () => sql("insert into public.topic_notes (course_id, topic_id, source_key, notes) values ($1, 'x', 'k', 'n')", [courseId])),
      ).rejects.toThrow(/row-level security/);
    }
    await sql("begin");
    await sql("set local role anon");
    await expect(sql("select * from public.topic_notes")).rejects.toThrow(/permission denied/);
    await sql("rollback");
  });

  it("usage rows: a teacher records only their own, cannot change them, and the admin sees all", async () => {
    await as(teacher, () =>
      sql("insert into public.ai_usage (course_id, task, provider, model, input_tokens, cached_tokens, output_tokens) values ($1, 'questions', 'gemini', 'g', 3000, 1800, 900)", [courseId]),
    );
    await expect(
      as(other, () => sql("insert into public.ai_usage (user_id, task, provider) values ($1, 'notes', 'groq')", [teacher])),
    ).rejects.toThrow(/row-level security/);
    await expect(
      as(other, () => sql("insert into public.ai_usage (course_id, task, provider) values ($1, 'notes', 'groq')", [courseId])),
    ).rejects.toThrow(/row-level security/);
    await expect(as(teacher, () => sql("update public.ai_usage set input_tokens = 0"))).rejects.toThrow(/permission denied/);
    expect((await as(other, () => sql("select * from public.ai_usage"))).rowCount).toBe(0);
    expect((await as(teacher, () => sql("select cached_tokens from public.ai_usage"))).rows).toEqual([{ cached_tokens: 1800 }]);
    expect((await as(admin, () => sql("select * from public.ai_usage"))).rowCount).toBe(1);
  });

  it("deleting the course removes its notes and cache", async () => {
    await as(teacher, () => sql("delete from public.courses where id = $1", [courseId]));
    expect((await sql("select count(*)::int as n from public.topic_notes")).rows[0].n).toBe(0);
    expect((await sql("select count(*)::int as n from public.ai_result_cache")).rows[0].n).toBe(0);
    expect((await sql("select course_id from public.ai_usage")).rows).toEqual([{ course_id: null }]);
  });
});
