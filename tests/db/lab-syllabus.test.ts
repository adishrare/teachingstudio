/** Migration 046: syllabus documents and topics are theory by default, or lab; nothing else is allowed. */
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

d("Lab syllabus (migration 046)", () => {
  let teacher: string, course: string;
  beforeAll(async () => {
    const f = await freshDatabase();
    db = f.db;
    drop = f.drop;
    await sql("insert into public.role_grants (email, role) values ('t@institute.edu.in','teacher')");
    teacher = (await sql("insert into auth.users (email, raw_user_meta_data) values ('t@institute.edu.in', '{}') returning id")).rows[0].id;
    await as(teacher, async () => {
      const ay = await sql("insert into public.academic_years (teacher_id, label) values (auth.uid(), '2026-2027') returning id");
      const sem = await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, auth.uid(), 'Odd', '2026-07-15') returning id", [ay.rows[0].id]);
      course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, auth.uid(), 'DSP', 'EC501', 5, 3) returning id", [sem.rows[0].id])).rows[0].id;
    });
  });
  afterAll(async () => {
    await drop?.();
  });

  it("a topic is theory unless it is saved as lab", async () => {
    await as(teacher, async () => {
      await sql("insert into public.topics (course_id, module_name, title) values ($1, 'M1', 'Fourier series')", [course]);
      await sql("insert into public.topics (course_id, module_name, title, kind, lecture_hours) values ($1, 'Experiments', 'FIR filter design', 'lab', 1)", [course]);
      const rows = (await sql("select title, kind from public.topics where course_id = $1 order by title", [course])).rows;
      expect(rows).toEqual([
        { title: "FIR filter design", kind: "lab" },
        { title: "Fourier series", kind: "theory" },
      ]);
    });
  });

  it("a syllabus document can be marked lab", async () => {
    await as(teacher, async () => {
      await sql("insert into public.syllabus_documents (course_id, file_name, file_type, created_by) values ($1, 'theory.pdf', 'pdf', auth.uid())", [course]);
      await sql("insert into public.syllabus_documents (course_id, file_name, file_type, kind, created_by) values ($1, 'lab.pdf', 'pdf', 'lab', auth.uid())", [course]);
      const rows = (await sql("select file_name, kind from public.syllabus_documents where course_id = $1 order by file_name", [course])).rows;
      expect(rows).toEqual([
        { file_name: "lab.pdf", kind: "lab" },
        { file_name: "theory.pdf", kind: "theory" },
      ]);
    });
  });

  it("refuses any other kind", async () => {
    await expect(sql("insert into public.topics (course_id, module_name, title, kind) values ($1, 'M', 'x', 'practical')", [course])).rejects.toThrow();
    await expect(sql("insert into public.syllabus_documents (course_id, file_name, file_type, kind, created_by) values ($1, 'x', 'pdf', 'practical', $2)", [course, teacher])).rejects.toThrow();
  });
});
