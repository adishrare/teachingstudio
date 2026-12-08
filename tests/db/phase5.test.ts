/**
 * Phase 5 database rules: rubrics, rubric marks, POs, CO–PO mapping and attainment settings.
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

async function signUp(email: string): Promise<string> {
  const r = await sql("insert into auth.users (email, raw_user_meta_data) values ($1, '{}') returning id", [email]);
  return r.rows[0].id as string;
}

d("Phase 5: rubrics and attainment (3.17, 3.18)", () => {
  let teacher: string;
  let other: string;
  let student: string;
  let classmate: string;
  let courseId: string;
  let coId: string;
  let studentRec: string;
  let classmateRec: string;
  let rubricId: string;

  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('t5@heritageit.edu.in','teacher'), ('o5@heritageit.edu.in','teacher')");
    teacher = await signUp("t5@heritageit.edu.in");
    other = await signUp("o5@heritageit.edu.in");
    student = await signUp("s5@heritageit.edu.in");
    classmate = await signUp("c5@heritageit.edu.in");
    await as(teacher, async () => {
      const ay = await sql("insert into public.academic_years (teacher_id, label) values (auth.uid(), '2026-2027') returning id");
      const sem = await sql(
        "insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, auth.uid(), 'Odd', '2026-07-15') returning id",
        [ay.rows[0].id],
      );
      const c = await sql(
        "insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, auth.uid(), 'DSP', 'EC501', 5, 3) returning id",
        [sem.rows[0].id],
      );
      courseId = c.rows[0].id;
      const s1 = await sql(
        "insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ('S', 'R1', 'U1', 's5@heritageit.edu.in', auth.uid()) returning id",
      );
      const s2 = await sql(
        "insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ('C', 'R2', 'U2', 'c5@heritageit.edu.in', auth.uid()) returning id",
      );
      studentRec = s1.rows[0].id;
      classmateRec = s2.rows[0].id;
      await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2), ($1, $3)", [courseId, studentRec, classmateRec]);
      const co = await sql(
        "insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO1', 'Apply', 3) returning id",
        [courseId],
      );
      coId = co.rows[0].id;
    });
  });

  afterAll(async () => {
    await dropDb?.();
  });

  it("lets the course teacher create POs, mappings, rubrics, marks and settings", async () => {
    await as(teacher, async () => {
      const po = await sql("insert into public.program_outcomes (course_id, kind, code, statement) values ($1, 'PO', 'PO1', 'Knowledge') returning id", [courseId]);
      await sql("insert into public.co_po_maps (course_id, co_id, po_id, strength) values ($1, $2, $3, 3)", [courseId, coId, po.rows[0].id]);
      const r = await sql(
        "insert into public.rubrics (course_id, tab, kind, name, full_marks, source, co_id, bloom_level) values ($1, 'theory', 'internal', 'Viva', 10, 'direct', $2, 3) returning id",
        [courseId, coId],
      );
      rubricId = r.rows[0].id;
      await sql("insert into public.rubric_marks (rubric_id, student_id, item_id, marks) values ($1, $2, 'total', 8), ($1, $3, 'total', 6)", [
        rubricId,
        studentRec,
        classmateRec,
      ]);
      await sql("insert into public.attainment_settings (course_id, settings) values ($1, '{\"publishedTabs\": []}')", [courseId]);
    });
    const n = await sql("select count(*)::int as n from public.rubric_marks");
    expect(n.rows[0].n).toBe(2);
  });

  it("rejects a mark above the rubric's full marks and a strength outside 1–3", async () => {
    await expect(
      as(teacher, () => sql("update public.rubric_marks set marks = 11 where rubric_id = $1 and student_id = $2", [rubricId, studentRec])),
    ).rejects.toThrow(/above the rubric/);
    await expect(as(teacher, () => sql("update public.co_po_maps set strength = 4"))).rejects.toThrow(/check/);
  });

  it("rejects an external rubric with a non-upload source", async () => {
    await expect(
      as(teacher, () =>
        sql("insert into public.rubrics (course_id, tab, kind, name, full_marks, source) values ($1, 'theory', 'external', 'End-sem', 60, 'direct')", [courseId]),
      ),
    ).rejects.toThrow(/check/);
  });

  it("hides everything from another teacher", async () => {
    for (const t of ["co_po_maps", "rubrics", "rubric_marks", "attainment_settings"]) {
      const r = await as(other, () => sql(`select * from public.${t}`));
      expect(r.rowCount, t).toBe(0);
    }
    await expect(
      as(other, () => sql("insert into public.program_outcomes (course_id, kind, code, statement) values ($1, 'PO', 'PO2', 'x')", [courseId])),
    ).rejects.toThrow(/row-level security/);
    await expect(
      as(other, () => sql("insert into public.rubrics (course_id, tab, kind, name, full_marks, source) values ($1, 'theory', 'internal', 'X', 5, 'direct')", [courseId])),
    ).rejects.toThrow(/row-level security/);
  });

  it("does not let a teacher enter marks for a student outside the course", async () => {
    const stranger = await as(other, async () =>
      (await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ('X','R9','U9','x@y', auth.uid()) returning id")).rows[0].id,
    );
    await expect(
      as(teacher, () => sql("insert into public.rubric_marks (rubric_id, student_id, item_id, marks) values ($1, $2, 'total', 5)", [rubricId, stranger])),
    ).rejects.toThrow(/row-level security/);
  });

  it("RB-20: a student sees only their own rubric marks, and only after the tab is published", async () => {
    let r = await as(student, () => sql("select * from public.rubric_marks"));
    expect(r.rowCount).toBe(0);
    r = await as(student, () => sql("select * from public.rubrics"));
    expect(r.rowCount).toBe(0);

    await as(teacher, () => sql("update public.attainment_settings set settings = '{\"publishedTabs\": [\"theory\"]}' where course_id = $1", [courseId]));

    r = await as(student, () => sql("select student_id, marks from public.rubric_marks"));
    expect(r.rows).toEqual([{ student_id: studentRec, marks: "8.00" }]);
    r = await as(classmate, () => sql("select student_id from public.rubric_marks"));
    expect(r.rows).toEqual([{ student_id: classmateRec }]);
    r = await as(student, () => sql("select name from public.rubrics"));
    expect(r.rows).toEqual([{ name: "Viva" }]);

    // Students never see the mapping, settings, actions or other students' marks, and cannot write.
    for (const t of ["co_po_maps", "attainment_settings", "attainment_actions"]) {
      expect((await as(student, () => sql(`select * from public.${t}`))).rowCount, t).toBe(0);
    }
    await expect(as(student, () => sql("update public.rubric_marks set marks = 10"))).resolves.toMatchObject({ rowCount: 0 });
  });
});
