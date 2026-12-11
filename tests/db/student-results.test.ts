/**
 * Migration 024: a student's own CA results, assignment results, tagged performance rows and
 * notifications. Own rows only; class figures hidden under 3 students; unaccepted marks never shown.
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

async function as<T>(userId: string | null, fn: () => Promise<T>): Promise<T> {
  await sql("begin");
  try {
    await sql("set local role authenticated");
    await sql("select set_config('request.jwt.claim.sub', $1, true)", [userId ?? ""]);
    const out = await fn();
    await sql("commit");
    return out;
  } catch (e) {
    await sql("rollback");
    throw e;
  }
}
const call = (user: string | null, fn: string, args: unknown[] = []) =>
  as(user, async () => (await sql(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args)).rows[0].r);
const signUp = async (email: string, name: string) =>
  (await sql("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [email, JSON.stringify({ full_name: name })])).rows[0].id as string;

d("Student results (migration 024)", () => {
  let T: string, S1: string, S2: string, S3: string, X: string, course: string, ca: string, asg: string, asgOpen: string;
  let q1: string, q2: string, co1: string;
  let ids: string[] = [];

  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('sr@institute.edu.in','teacher')");
    T = await signUp("sr@institute.edu.in", "Dr Teacher");
    S1 = await signUp("sr1@institute.edu.in", "Riya Sen");
    S2 = await signUp("sr2@institute.edu.in", "Kabir Das");
    S3 = await signUp("sr3@institute.edu.in", "Mira Pal");
    X = await signUp("srx@institute.edu.in", "Outsider");
    await as(T, async () => {
      const ay = await sql("insert into public.academic_years (teacher_id, label) values (auth.uid(), '2026-2027') returning id");
      const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, auth.uid(), 'Odd', '2026-07-15') returning id", [ay.rows[0].id])).rows[0].id;
      course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, auth.uid(), 'Signals', 'EC501', 5, 3) returning id", [sem])).rows[0].id;
      co1 = (await sql("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO1', 'Explain sampling', 2) returning id", [course])).rows[0].id;
      ids = [];
      for (const [n, e] of [["Riya Sen", "sr1"], ["Kabir Das", "sr2"], ["Mira Pal", "sr3"]]) {
        ids.push((await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ($1,$2,$3,$4, auth.uid()) returning id", [n, `R-${e}`, `U-${e}`, `${e}@institute.edu.in`])).rows[0].id);
        await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [course, ids.at(-1)]);
      }
      const mkq = async (text: string, correct: number, bloom: number) =>
        (await sql("insert into public.questions (course_id, co_id, text, options, correct_index, explanation, bloom_level, band, marks, status) values ($1,$2,$3,$4,$5,'because',$6,'LOCQ',2,'approved') returning id", [course, co1, text, JSON.stringify(["a", "b", "c", "d"]), correct, bloom])).rows[0].id as string;
      q1 = await mkq("What is Nyquist rate?", 1, 1);
      q2 = await mkq("Why alias?", 2, 2);
      ca = (await sql("insert into public.ca_sessions (course_id, state, question_ids) values ($1, 'completed', $2) returning id", [course, [q1, q2]])).rows[0].id;
      let n = 0;
      const resp = (s: string, q: string, sel: number | null, ok: boolean, marks: number) =>
        sql("insert into public.ca_responses (session_id, question_id, student_id, selected_option, is_correct, marks, no_response, nonce) values ($1,$2,$3,$4,$5,$6,$7,$8)", [ca, q, s, sel, ok, marks, sel === null, `n${++n}`]);
      await resp(ids[0]!, q1, 1, true, 2);
      await resp(ids[0]!, q2, 0, false, 0);
      await resp(ids[1]!, q1, 1, true, 2);
      await resp(ids[1]!, q2, 2, true, 2);
      await resp(ids[2]!, q1, 0, false, 0);
      await resp(ids[2]!, q2, 0, false, 0);
      const qj = JSON.stringify([{ id: "a1", prompt: "Derive X", coId: co1, bloomLevel: 3, marks: 10 }, { id: "a2", prompt: "Explain Y", coId: co1, bloomLevel: 2, marks: 5 }]);
      asg = (await sql("insert into public.assignments (course_id, title, state, due_at, questions_json) values ($1,'Sampling set','results_published', now() - interval '2 days', $2) returning id", [course, qj])).rows[0].id;
      asgOpen = (await sql("insert into public.assignments (course_id, title, state, due_at, questions_json) values ($1,'Open one','open', now() + interval '2 days', '[]') returning id", [course])).rows[0].id;
      const t = (await sql("insert into public.tests (course_id, name, test_date, full_marks, tagged, items_json) values ($1,'CT1','2026-08-10',10,true,$2) returning id", [course, JSON.stringify([{ id: "i1", label: "Q1", coId: co1, bloomLevel: 4, marks: 10 }])])).rows[0].id;
      await sql("insert into public.test_marks (test_id, student_id, item_id, marks_obtained) values ($1,$2,'i1',6)", [t, ids[0]]);
    });
    // Students' own work is written directly here (a teacher cannot insert submissions).
    const sub = async (s: string, q: string, ans: string, marks: number | null, accepted: boolean) => {
    const r = await sql("insert into public.assignment_submissions (assignment_id, question_id, student_id, answer_text, status) values ($1,$2,$3,$4,'submitted') returning id", [asg, q, s, ans]);
    if (marks !== null) await sql("insert into public.assignment_evaluations (submission_id, marks, comment, accepted_at) values ($1,$2,'good',$3)", [r.rows[0].id, marks, accepted ? new Date().toISOString() : null]);
    };
    await sub(ids[0]!, "a1", "my derivation", 7, true);
    await sub(ids[0]!, "a2", "my words", 4, false); // not accepted: must stay hidden
    await sub(ids[1]!, "a1", "x", 9, true);
    await sub(ids[2]!, "a1", "y", 5, true);

  });
  afterAll(async () => {
    await dropDb?.();
  });

  it("shows a student their finished CA with answers, right answers and the class mean", async () => {
    const r = (await call(S1, "my_ca_results", [course])) as { obtained: number; max: number; classMean: number; classN: number; questions: { selected: number | null; correct: boolean; correctIndex: number; co: string; bloom: number; explanation: string }[] }[];
    expect(r).toHaveLength(1);
    expect(Number(r[0]!.obtained)).toBe(2);
    expect(Number(r[0]!.max)).toBe(4);
    expect(Number(r[0]!.classMean)).toBeCloseTo(2, 5);
    expect(r[0]!.classN).toBe(3);
    expect(r[0]!.questions[0]).toMatchObject({ selected: 1, correct: true, correctIndex: 1, co: "CO1", bloom: 1, explanation: "because" });
    expect(r[0]!.questions[1]).toMatchObject({ selected: 0, correct: false, correctIndex: 2 });
  });

  it("gives nothing to someone who is not enrolled", async () => {
    for (const fn of ["my_ca_results", "my_assignment_results", "my_performance"]) expect(await call(X, fn, [course])).toEqual([]);
  });

  it("shows assignment marks only where the teacher accepted them, never other students' work", async () => {
    const r = (await call(S1, "my_assignment_results", [course])) as { title: string; classMean: number | null; questions: { id: string; obtained: number | null; comment: string; answer: string }[] }[];
    expect(r).toHaveLength(1);
    expect(r[0]!.title).toBe("Sampling set");
    expect(Number(r[0]!.questions[0]!.obtained)).toBe(7);
    expect(r[0]!.questions[0]!.answer).toBe("my derivation");
    expect(r[0]!.questions[1]!.obtained).toBeNull();
    expect(Number(r[0]!.classMean)).toBeCloseTo(7, 5);
    expect(JSON.stringify(r)).not.toMatch(/Kabir|Mira|"x"|"y"/);
  });

  it("lists scored, tagged items from CA, assignments and tests", async () => {
    const r = (await call(S1, "my_performance", [course])) as { source: string; bloom: number; co: string; obtained: number; max: number }[];
    const bySource = (s: string) => r.filter((x) => x.source === s);
    expect(bySource("ca")).toHaveLength(2);
    expect(bySource("assignment")).toHaveLength(1); // the unaccepted one is left out
    expect(bySource("test")).toEqual([expect.objectContaining({ bloom: 4, co: "CO1", obtained: 6, max: 10 })]);
  });

  it("counts released work done and not done for the course cards, only for the student's own courses", async () => {
    const r = (await call(S1, "my_course_progress")) as { courseId: string; assignments: { total: number; done: number }; quizzes: { total: number; done: number }; tests: { total: number; done: number }; mastery: { total: number; done: number } }[];
    expect(r).toHaveLength(1);
    expect(r[0]!.courseId).toBe(course);
    // Two released assignments (published + open); student 1 submitted answers only on the published one.
    expect(r[0]!.assignments).toEqual({ total: 2, done: 1 });
    expect(r[0]!.quizzes).toEqual({ total: 1, done: 1 });
    expect(r[0]!.tests).toEqual({ total: 1, done: 1 });
    expect(r[0]!.mastery).toMatchObject({ total: 0, done: 0 });
    expect((r[0] as unknown as { attendance: { total: number; done: number } }).attendance.total).toBeGreaterThanOrEqual(0);
    const s2 = (await call(S2, "my_course_progress")) as { tests: { done: number } }[];
    expect(s2[0]!.tests.done).toBe(0);
    expect(await call(X, "my_course_progress")).toEqual([]);
  });

  it("lets students read a slide file only while a released class note cites it, and nothing else of the course", async () => {
    const pptId = "dd97b111-0000-4000-8000-000000000001";
    const otherId = "ee11c222-0000-4000-8000-000000000002";
    const pPpt = `${course}/${pptId}/v1.pptx`;
    const pOther = `${course}/${otherId}/v1.pdf`;
    const fileVer = (path: string, name: string) => JSON.stringify([{ version: 1, storagePath: path, fileName: name, mimeType: "application/octet-stream", size: 10 }]);
    await sql("insert into storage.objects (bucket_id, name) values ('materials', $1), ('materials', $2)", [pPpt, pOther]);
    await sql("insert into public.materials (id, course_id, kind, title, visibility, versions, current_version) values ($1,$2,'file','Slides','hidden',$3::jsonb,1), ($4,$2,'file','Private','hidden',$5::jsonb,1)", [pptId, course, fileVer(pPpt, "s.pptx"), otherId, fileVer(pOther, "p.pdf")]);
    const readable = async (u: string, name: string) => as(u, async () => (await sql("select 1 from storage.objects where bucket_id = 'materials' and name = $1", [name])).rowCount);
    // No note yet: the hidden slides are closed.
    expect(await readable(S1, pPpt)).toBe(0);
    expect(await call(S1, "my_note_figure_sources", [course])).toEqual([]);
    // A hidden note does not open them either.
    const noteId = (await sql("insert into public.materials (course_id, kind, title, visibility, note_text) values ($1,'note','Class note','hidden',$2) returning id", [course, "```figure\n{\"page\":\"mdd97b-p6\"}\n```"])).rows[0].id as string;
    expect(await readable(S1, pPpt)).toBe(0);
    await sql("update public.materials set visibility = 'visible' where id = $1", [noteId]);
    expect(await readable(S1, pPpt)).toBe(1);
    const src = (await call(S1, "my_note_figure_sources", [course])) as { id: string }[];
    expect(src.map((x) => x.id)).toEqual([pptId]);
    // The slides the note does not cite stay closed, and an outsider gets nothing.
    expect(await readable(S1, pOther)).toBe(0);
    expect(await readable(X, pPpt)).toBe(0);
    expect(await call(X, "my_note_figure_sources", [course])).toEqual([]);
  });

  it("gives students the teacher's name and the upload date of visible materials only", async () => {
    const vis = (await sql("insert into public.materials (course_id, kind, title, visibility, note_text) values ($1,'note','Visible note','visible','x') returning id", [course])).rows[0].id as string;
    const hid = (await sql("insert into public.materials (course_id, kind, title, visibility, note_text) values ($1,'note','Hidden note','hidden','y') returning id", [course])).rows[0].id as string;
    const c = (await call(S1, "my_material_credits", [course])) as { teacher: string; dates: Record<string, string> };
    expect(c.teacher).toBe("Dr Teacher");
    expect(c.dates[vis]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(c.dates[hid]).toBeUndefined();
    await expect(call(X, "my_material_credits", [course])).rejects.toThrow(/not enrolled/);
  });

  it("tells the drive function who owns a Drive file, only to people who may read it", async () => {
    const ver = (path: string) => JSON.stringify([{ version: 1, storagePath: path, fileName: "a.pdf" }]);
    await sql("insert into public.materials (course_id, kind, title, visibility, versions, current_version) values ($1,'file','Shown pdf','visible',$2,1)", [course, ver("gdrive:SHOWNfile123456")]);
    await sql("insert into public.materials (course_id, kind, title, visibility, versions, current_version) values ($1,'file','Hidden pdf','hidden',$2,1)", [course, ver("gdrive:HIDDENfile12345")]);
    const owner = (await sql("select teacher_id from public.courses where id = $1", [course])).rows[0].teacher_id as string;
    expect(await call(S1, "drive_file_owner", ["gdrive:SHOWNfile123456"])).toBe(owner);
    expect(await call(T, "drive_file_owner", ["gdrive:HIDDENfile12345"])).toBe(owner);
    expect(await call(S1, "drive_file_owner", ["gdrive:HIDDENfile12345"])).toBeNull();
    expect(await call(X, "drive_file_owner", ["gdrive:SHOWNfile123456"])).toBeNull();
    expect(await call(S1, "drive_file_owner", ["gdrive:unknown0000000"])).toBeNull();
  });

  it("builds notifications and tracks what was seen", async () => {
    const n = (await call(S1, "my_notifications")) as { seenAt: string | null; items: { kind: string; title: string }[] };
    expect(n.seenAt).toBeNull();
    const kinds = n.items.map((i) => i.kind);
    expect(kinds).toEqual(expect.arrayContaining(["assignment", "result", "ca"]));
    expect(n.items.some((i) => i.title.includes("Open one"))).toBe(true);
    await call(S1, "mark_notifications_seen");
    const after = (await call(S1, "my_notifications")) as { seenAt: string | null };
    expect(after.seenAt).not.toBeNull();
    const other = (await call(X, "my_notifications")) as { items: unknown[] };
    expect(other.items).toEqual([]);
  });
});
