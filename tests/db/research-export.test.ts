/** Migration 087: anonymous research export. Runs only when TEST_DATABASE_URL is set. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip;
let db: Client;
let dropDb: (() => Promise<void>) | undefined;
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const q = async (text: string, params: unknown[] = []) => (await db.query(text, params)).rows;
const asService = async <T>(fn: () => Promise<T>) => { await q("begin"); try { await q("set local role service_role"); const r = await fn(); await q("commit"); return r; } catch (e) { await q("rollback"); throw e; } };
const call = (fn: string, args: unknown[] = []) => asService(async () => (await q(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args))[0].r);

d("Research export (migration 087)", () => {
  let course: string, tiny: string, test: string, stuIds: string[] = [];
  const names = ["Asha Roy", "Bimal Das", "Chitra Sen", "Dev Nath", "Esha Pal"];
  beforeAll(async () => {
    const f = await freshDatabase(); db = f.db; dropDb = f.drop;
    await q("insert into public.role_grants (email, role) values ('t@i.edu', 'teacher')");
    const T = (await q("insert into auth.users (email, raw_user_meta_data) values ('t@i.edu', '{\"full_name\":\"Dr Secret Teacher\"}') returning id"))[0].id;
    await q("update public.institute_profile set name = 'Test Institute of Technology' where id");
    const ay = (await q("insert into public.academic_years (teacher_id, label) values ($1, '2026-2027') returning id", [T]))[0].id;
    const sem = (await q("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, $2, 'Odd', '2026-07-15') returning id", [ay, T]))[0].id;
    course = (await q("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, $2, 'Electromagnetics', 'EC301', 3, 2) returning id", [sem, T]))[0].id;
    tiny = (await q("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, $2, 'Tiny', 'EC999', 3, 2) returning id", [sem, T]))[0].id;
    const co = (await q("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO1', 'a', 3) returning id", [course]))[0].id;
    const coT = (await q("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO1', 'a', 3) returning id", [tiny]))[0].id;
    test = (await q("insert into public.tests (course_id, name, test_date, full_marks, items_json) values ($1, 'Unit Test 1', '2026-09-10', 10, $2) returning id", [course, JSON.stringify([{ id: "q1", label: "Q1", coId: co, bloomLevel: 3, marks: 10 }])]))[0].id;
    const testT = (await q("insert into public.tests (course_id, name, test_date, full_marks, items_json) values ($1, 'T', '2026-09-10', 10, $2) returning id", [tiny, JSON.stringify([{ id: "q1", label: "Q1", coId: coT, bloomLevel: 3, marks: 10 }])]))[0].id;
    for (let i = 0; i < 5; i++) {
      const s = (await q("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ($1, $2, $3, $4, $5) returning id", [names[i], `ROLL${i}`, `UNI${i}`, `s${i}@i.edu`, T]))[0].id;
      stuIds.push(s);
      await q("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [course, s]);
      await q("insert into public.test_marks (test_id, student_id, item_id, marks_obtained) values ($1, $2, 'q1', $3)", [test, s, 4 + i]);
      if (i < 2) { await q("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [tiny, s]); await q("insert into public.test_marks (test_id, student_id, item_id, marks_obtained) values ($1, $2, 'q1', 5)", [testT, s]); }
    }
    // the other four categories
    const rb = (await q("insert into public.rubrics (course_id, tab, kind, name, full_marks, source, co_id, bloom_level) values ($1, 'theory', 'internal', 'Viva', 10, 'direct', $2, 2) returning id", [course, co]))[0].id;
    const lb = (await q("insert into public.rubrics (course_id, tab, kind, name, full_marks, source, co_id, bloom_level) values ($1, 'lab', 'internal', 'Lab file', 20, 'direct', $2, 3) returning id", [course, co]))[0].id;
    const as = (await q("insert into public.assignments (course_id, title, questions_json) values ($1, 'A1', $2) returning id", [course, JSON.stringify([{ id: "a1", prompt: "p", coId: co, bloomLevel: 4, verb: "analyse", marks: 8 }])]))[0].id;
    const qs = (await q("insert into public.questions (course_id, co_id, text, options, correct_index, bloom_level, band, marks) values ($1, $2, 'q', '[\"a\",\"b\",\"c\",\"d\"]', 0, 2, 'LOCQ', 1) returning id", [course, co]))[0].id;
    const cs = (await q("insert into public.ca_sessions (course_id, mode) values ($1, 'theory') returning id", [course]))[0].id;
    for (const [i, id] of stuIds.entries()) {
      await q("insert into public.rubric_marks (rubric_id, student_id, item_id, marks) values ($1, $2, 'total', $3)", [rb, id, 5 + i]);
      await q("insert into public.rubric_marks (rubric_id, student_id, item_id, marks) values ($1, $2, 'total', $3)", [lb, id, 10 + i]);
      const sub = (await q("insert into public.assignment_submissions (assignment_id, question_id, student_id, status) values ($1, 'a1', $2, 'submitted') returning id", [as, id]))[0].id;
      await q("insert into public.assignment_evaluations (submission_id, marks, accepted_at) values ($1, $2, $3)", [sub, 4 + i, i === 4 ? null : new Date().toISOString()]);
      await q("insert into public.ca_responses (session_id, question_id, student_id, is_correct, marks, nonce) values ($1, $2, $3, true, 1, $4)", [cs, qs, id, `n${i}`]);
    }
  }, 180000);
  afterAll(async () => { await dropDb?.(); });

  it("is closed to signed-in users and to the public", async () => {
    await q("begin"); await q("set local role authenticated");
    await expect(q("select public.research_export('test')")).rejects.toThrow();
    await q("rollback");
    await q("begin"); await q("set local role authenticated");
    await expect(q("select * from public.research_aliases")).rejects.toThrow();
    await q("rollback");
  });
  it("is off until switched on", async () => {
    expect((await call("research_status")).enabled).toBe(false);
    expect(await call("research_export", ["test", "", 100])).toMatchObject({ ok: false, error: "off" });
    expect((await call("research_set", [true])).ok).toBe(true);
    expect((await call("research_set", [true, 3])).error).toBe("min_group");
  });
  it("exports test marks with a pseudonym, never a name, roll number or e-mail, and leaves out groups under 5", async () => {
    const r = await call("research_export", ["test", "", 100]);
    expect(r.ok).toBe(true);
    expect(r.rows).toHaveLength(5);
    const blob = JSON.stringify(r);
    for (const bad of [...names, "ROLL0", "UNI0", "@i.edu", "Secret Teacher", "Tiny", "EC999"]) expect(blob).not.toContain(bad);
    expect(r.rows[0]).toMatchObject({ institute: "Test Institute of Technology", academic_year: "2026-2027", semester: 3, year_of_study: 2, subject_code: "EC301", subject: "Electromagnetics", co: "CO1", bloom: 3, max_marks: 10, subject_type: "theory" });
    expect(r.rows[0].student).toMatch(/^S-[0-9A-F]{12}$/);
    expect(new Set(r.rows.map((x: R) => x.student)).size).toBe(5);
    expect(r.rows[0].extra).toMatchObject({ test_month: "2026-09" });
  });
  it("keeps one pseudonym per student across categories and imports, and pages without repeats", async () => {
    const a = await call("research_export", ["test", "", 100]);
    const b = await call("research_export", ["test", "", 100]);
    expect(b.rows.map((x: R) => x.student)).toEqual(a.rows.map((x: R) => x.student));
    const p1 = await call("research_export", ["test", "", 2]);
    const p2 = await call("research_export", ["test", p1.next, 2]);
    expect(p1.done).toBe(false);
    expect(new Set([...p1.rows, ...p2.rows].map((x: R) => x.key)).size).toBe(4);
    const att = await call("research_export", ["attainment", "", 100]);
    expect(att.rows).toHaveLength(14); // per student x CO x Bloom level: levels 2, 3 and 4 (one assignment mark is not accepted yet)
    expect([...new Set(att.rows.map((x: R) => x.student))].sort()).toEqual(a.rows.map((x: R) => x.student).sort());
    expect(att.rows[0].extra.percent).toBeGreaterThan(0);
    expect(JSON.stringify(att)).not.toContain("Asha");
    expect((await q("select count(*)::int n from public.research_aliases"))[0].n).toBe(5);
  });
  it("exports assignment (accepted marks only), continuous assessment, rubric and lab marks separately", async () => {
    await call("research_set", [true]);
    const get = async (c: string) => (await call("research_export", [c, "", 100])).rows as R[];
    const asg = await get("assignment"); expect(asg).toHaveLength(4); expect(asg[0]).toMatchObject({ co: "CO1", bloom: 4, max_marks: 8, category: "assignment" });
    const ca = await get("ca"); expect(ca).toHaveLength(5); expect(ca[0]!.extra).toMatchObject({ mode: "theory", band: "LOCQ", correct: true });
    const ru = await get("rubric"); expect(ru).toHaveLength(5); expect(ru[0]).toMatchObject({ max_marks: 10, bloom: 2, category: "rubric" });
    const lab = await get("lab"); expect(lab).toHaveLength(5); expect(lab[0]).toMatchObject({ max_marks: 20, bloom: 3, category: "lab" });
    expect(JSON.stringify([asg, ca, ru, lab])).not.toMatch(/Asha|ROLL|UNI|@i\.edu/);
    const st = await call("research_status");
    expect(st.counts).toMatchObject({ assignment: 4, ca: 5, test: 5, rubric: 5, lab: 5 });
  });
  it("lets the switch be turned off again and refuses unknown categories", async () => {
    expect(await call("research_export", ["students", "", 10])).toMatchObject({ ok: false, error: "category" });
    await call("research_set", [false]);
    expect(await call("research_export", ["test", "", 10])).toMatchObject({ ok: false, error: "off" });
  });
});
