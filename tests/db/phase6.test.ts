/**
 * Phase 6 database rules: Study Materials (3.19) — visibility, views, extracted text and file storage.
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

d("Phase 6: study materials (3.19)", () => {
  let teacher: string, other: string, student: string, outsider: string;
  let courseId: string, studentRec: string, topicId: string, matId: string, path1: string, path2: string;

  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('t6@heritageit.edu.in','teacher'), ('o6@heritageit.edu.in','teacher')");
    teacher = await signUp("t6@heritageit.edu.in");
    other = await signUp("o6@heritageit.edu.in");
    student = await signUp("s6@heritageit.edu.in");
    outsider = await signUp("x6@heritageit.edu.in");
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
      studentRec = (
        await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ('S','R1','U1','s6@heritageit.edu.in', auth.uid()) returning id")
      ).rows[0].id;
      await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [courseId, studentRec]);
      topicId = (await sql("insert into public.topics (course_id, module_name, title) values ($1, 'Module 1', 'Z-transform') returning id", [courseId])).rows[0].id;
    });
    matId = "11111111-2222-4333-8444-555555555555";
    path1 = `${courseId}/${matId}/v1-notes.pdf`;
    path2 = `${courseId}/${matId}/v2-notes.pdf`;
  });

  afterAll(async () => {
    await dropDb?.();
  });

  it("teacher uploads a file into the course folder and creates a hidden item with its text", async () => {
    await as(teacher, async () => {
      await sql("insert into storage.objects (bucket_id, name) values ('materials', $1), ('materials', $2)", [path1, path2]);
      await sql(
        `insert into public.materials (id, course_id, kind, title, topic_ids, versions, current_version)
         values ($1, $2, 'file', 'Z-transform notes', array[$3::text], $4::jsonb, 2)`,
        [
          matId,
          courseId,
          topicId,
          JSON.stringify([
            { version: 1, storagePath: path1, fileName: "notes.pdf" },
            { version: 2, storagePath: path2, fileName: "notes.pdf" },
          ]),
        ],
      );
      await sql("insert into public.material_texts (material_id, version, pages) values ($1, 2, '[\"page one\"]')", [matId]);
    });
    const b = await sql("select public, file_size_limit from storage.buckets where id = 'materials'");
    expect(b.rows[0]).toEqual({ public: false, file_size_limit: "52428800" });
  });

  it("another teacher cannot upload into this course's folder or read it", async () => {
    await expect(
      as(other, () => sql("insert into storage.objects (bucket_id, name) values ('materials', $1)", [`${courseId}/x/v1-a.pdf`])),
    ).rejects.toThrow(/row-level security/);
    expect((await as(other, () => sql("select * from storage.objects"))).rowCount).toBe(0);
    expect((await as(other, () => sql("select * from public.materials"))).rowCount).toBe(0);
  });

  it("SM-10: a hidden item is invisible to students, its file too, and it cannot be opened", async () => {
    expect((await as(student, () => sql("select * from public.materials"))).rowCount).toBe(0);
    expect((await as(student, () => sql("select * from storage.objects"))).rowCount).toBe(0);
    const r = await as(student, () => sql("select public.my_course_materials($1) as r", [courseId]));
    expect(r.rows[0].r.items).toEqual([]);
    expect(r.rows[0].r.topics).toHaveLength(1);
    await expect(as(student, () => sql("select public.material_open($1)", [matId]))).rejects.toThrow(/not available/);
  });

  it("a scheduled item appears only once its time has come", async () => {
    await as(teacher, () => sql("update public.materials set visibility = 'scheduled', visible_from = now() + interval '1 day' where id = $1", [matId]));
    expect((await as(student, () => sql("select * from public.materials"))).rowCount).toBe(0);
    await as(teacher, () => sql("update public.materials set visible_from = now() - interval '1 minute' where id = $1", [matId]));
    expect((await as(student, () => sql("select id from public.materials"))).rowCount).toBe(1);
  });

  it("a visible item: the student sees it, reads only the current file version, and opening it is recorded", async () => {
    await as(teacher, () => sql("update public.materials set visibility = 'visible', visible_from = null where id = $1", [matId]));
    const page = (await as(student, () => sql("select public.my_course_materials($1) as r", [courseId]))).rows[0].r;
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ title: "Z-transform notes", opened: false, file: { version: 2, storagePath: path2 } });

    const files = await as(student, () => sql("select name from storage.objects"));
    expect(files.rows.map((x) => x.name)).toEqual([path2]);

    await as(student, () => sql("select public.material_open($1)", [matId]));
    await as(student, () => sql("select public.material_open($1)", [matId]));
    const v = await as(teacher, () => sql("select open_count from public.material_views where material_id = $1", [matId]));
    expect(v.rows[0].open_count).toBe(2);
    const again = (await as(student, () => sql("select public.my_course_materials($1) as r", [courseId]))).rows[0].r;
    expect(again.items[0].opened).toBe(true);
  });

  it("students never read extracted text, cannot write materials or views, and outsiders get nothing", async () => {
    expect((await as(student, () => sql("select * from public.material_texts"))).rowCount).toBe(0);
    await expect(as(student, () => sql("insert into public.material_views (material_id, student_id) values ($1, $2)", [matId, studentRec]))).rejects.toThrow(
      /permission denied|row-level security/,
    );
    expect((await as(student, () => sql("update public.materials set title = 'x'"))).rowCount).toBe(0);
    await expect(as(student, () => sql("delete from storage.objects where name = $1", [path2]))).resolves.toMatchObject({ rowCount: 0 });

    await expect(as(outsider, () => sql("select public.my_course_materials($1)", [courseId]))).rejects.toThrow(/not enrolled/);
    await expect(as(outsider, () => sql("select public.material_open($1)", [matId]))).rejects.toThrow(/not available/);
    expect((await as(outsider, () => sql("select * from storage.objects"))).rowCount).toBe(0);
  });

  it("rejects unsafe links and a scheduled item without a date", async () => {
    await expect(
      as(teacher, () => sql("insert into public.materials (course_id, kind, title, url) values ($1, 'link', 'x', 'javascript:alert(1)')", [courseId])),
    ).rejects.toThrow(/check/);
    await expect(
      as(teacher, () => sql("insert into public.materials (course_id, kind, title, visibility) values ($1, 'note', 'x', 'scheduled')", [courseId])),
    ).rejects.toThrow(/check/);
  });
});
