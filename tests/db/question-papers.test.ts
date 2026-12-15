/** Migration 049: formats and papers belong to the course's teacher alone; the usage meter knows the new tasks. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";
import { qpTemplates, questionPapers } from "../../src/lib/sync/mappers";
import { defaultTemplate } from "../../src/lib/question-paper";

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

d("Question papers (migration 049)", () => {
  let teacher: string, other: string, anna: string, course: string;
  beforeAll(async () => {
    const f = await freshDatabase();
    db = f.db;
    drop = f.drop;
    await sql("insert into public.role_grants (email, role) values ('t@institute.edu.in','teacher'), ('o@institute.edu.in','teacher')");
    teacher = await signUp("t@institute.edu.in");
    other = await signUp("o@institute.edu.in");
    anna = await signUp("anna@institute.edu.in");
    await as(teacher, async () => {
      const ay = await sql("insert into public.academic_years (teacher_id, label) values (auth.uid(), '2026-2027') returning id");
      const sem = await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, auth.uid(), 'Odd', '2026-07-15') returning id", [ay.rows[0].id]);
      course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, auth.uid(), 'DSP', 'EC501', 5, 3) returning id", [sem.rows[0].id])).rows[0].id;
    });
  });
  afterAll(async () => {
    await drop?.();
  });

  it("round-trips a format and a paper through the sync mappers", async () => {
    const t = { ...defaultTemplate(course), id: "11111111-1111-4111-8111-111111111111" };
    const p = { id: "22222222-2222-4222-8222-222222222222", courseId: course, name: "End sem", template: t, scope: "partial" as const, topicIds: ["a"], questions: [{ id: "q1", groupId: t.groups[0]!.id, text: "Define $x$.", marks: 1, coId: "", bloomLevel: 1 as const, verb: "define", answer: "" }], createdAt: "2026-12-15" };
    await as(teacher, async () => {
      const r1 = qpTemplates.toRow(t, { userId: teacher });
      await sql("insert into public.qp_templates (id, course_id, data) values ($1, $2, $3)", [r1.id, r1.course_id, JSON.stringify(r1.data)]);
      const r2 = questionPapers.toRow(p, { userId: teacher });
      await sql("insert into public.question_papers (id, course_id, data) values ($1, $2, $3)", [r2.id, r2.course_id, JSON.stringify(r2.data)]);
      const back = (await sql("select * from public.question_papers where id = $1", [p.id])).rows[0];
      expect(questionPapers.fromRow(back)).toEqual(p);
      expect(qpTemplates.fromRow((await sql("select * from public.qp_templates where id = $1", [t.id])).rows[0])).toEqual(t);
    });
  });

  it("is invisible and unwritable for another teacher or a student", async () => {
    for (const u of [other, anna]) {
      const seen = await as(u, async () => sql("select count(*)::int as n from public.question_papers"));
      expect(seen.rows[0].n).toBe(0);
      await expect(as(u, async () => sql("insert into public.question_papers (course_id, data) values ($1, '{}')", [course]))).rejects.toThrow();
      await expect(as(u, async () => sql("insert into public.qp_templates (course_id, data) values ($1, '{}')", [course]))).rejects.toThrow();
    }
    const mine = await as(teacher, async () => sql("select count(*)::int as n from public.question_papers"));
    expect(mine.rows[0].n).toBe(1);
  });

  it("lets the teacher change and delete their own", async () => {
    await as(teacher, async () => {
      await sql("update public.question_papers set data = data || '{\"name\":\"Renamed\"}'::jsonb");
      expect((await sql("select data->>'name' as n from public.question_papers")).rows[0].n).toBe("Renamed");
      await sql("delete from public.qp_templates");
      expect((await sql("select count(*)::int as n from public.qp_templates")).rows[0].n).toBe(0);
    });
  });

  it("knows the two new usage tasks", async () => {
    for (const task of ["qp_template", "qp_paper"]) {
      await sql("insert into public.ai_usage (user_id, course_id, task, provider, model) values ($3, $1, $2, 'gemini', 'm')", [course, task, teacher]);
    }
    await expect(sql("insert into public.ai_usage (user_id, course_id, task, provider, model) values ($2, $1, 'nope', 'gemini', 'm')", [course, teacher])).rejects.toThrow();
  });
});
