/**
 * Migration 014: Trash. Only the course's teacher sees or changes its deleted items; items older than
 * 7 days are cleared by purge_trash(), except those still holding files (the app removes those).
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

d("Trash (migration 014)", () => {
  let teacher: string, other: string, student: string, courseId: string;
  const ids = ["aaaaaaaa-0000-4000-8000-000000000001", "aaaaaaaa-0000-4000-8000-000000000002", "aaaaaaaa-0000-4000-8000-000000000003"];

  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('tt@institute.edu.in','teacher'), ('ot@institute.edu.in','teacher')");
    teacher = await signUp("tt@institute.edu.in");
    other = await signUp("ot@institute.edu.in");
    student = await signUp("st@institute.edu.in");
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
    });
  });

  afterAll(async () => {
    await dropDb?.();
  });

  it("the course's teacher keeps deleted items with their records", async () => {
    await as(teacher, async () => {
      await sql(
        `insert into public.trash_items (id, course_id, kind, label, deleted_at, records, files) values
         ($1, $4, 'attendance_day', 'Class on 20 Jul', now() - interval '8 days', '{"attendanceSessions":[{"id":"s1"}]}', '{}'),
         ($2, $4, 'material', 'Notes.pdf', now() - interval '8 days', '{"materials":[{"id":"m1"}]}', array['c/notes.pdf']),
         ($3, $4, 'rubric', 'Rubric: Viva', now() - interval '2 days', '{"rubrics":[{"id":"r1"}]}', '{}')`,
        [...ids, courseId],
      );
      const r = await sql("select kind, records from public.trash_items order by label");
      expect(r.rows).toHaveLength(3);
      expect(r.rows[0].records).toEqual({ attendanceSessions: [{ id: "s1" }] });
    });
  });

  it("another teacher and a student see nothing and cannot add to it", async () => {
    for (const who of [other, student]) {
      await as(who, async () => {
        expect((await sql("select 1 from public.trash_items")).rows).toHaveLength(0);
      });
      await expect(
        as(who, () => sql("insert into public.trash_items (id, course_id, kind, label) values (gen_random_uuid(), $1, 'topic', 'x')", [courseId])),
      ).rejects.toThrow();
    }
  });

  it("only the server can run the clean-up", async () => {
    await expect(as(teacher, () => sql("select public.purge_trash()"))).rejects.toThrow();
  });

  it("clears items older than 7 days, leaving those with files for the app", async () => {
    const n = (await sql("select public.purge_trash() as n")).rows[0].n;
    expect(n).toBe(1);
    const left = (await sql("select kind from public.trash_items order by kind")).rows.map((r) => r.kind);
    expect(left).toEqual(["material", "rubric"]);
  });

  it("deleting the course removes its Trash", async () => {
    await as(teacher, () => sql("delete from public.courses where id = $1", [courseId]));
    expect((await sql("select count(*)::int as n from public.trash_items")).rows[0].n).toBe(0);
  });
});
