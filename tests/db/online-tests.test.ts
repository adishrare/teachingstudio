/** Migration 082: online tests, stage 1 (the teacher builds and publishes). Runs only when TEST_DATABASE_URL is set. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip;
let db: Client;
let dropDb: (() => Promise<void>) | undefined;
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const sql = (text: string, params: unknown[] = []) => db.query(text, params);
async function as<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  await sql("begin");
  try {
    await sql("set local role authenticated");
    await sql("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)", [userId, JSON.stringify({ sub: userId, aal: "aal1", role: "authenticated" })]);
    const out = await fn();
    await sql("commit");
    return out;
  } catch (e) {
    await sql("rollback");
    throw e;
  }
}
const rpc = (user: string, fn: string, args: unknown[] = []) =>
  as(user, async () => (await sql(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args.map((a) => (a !== null && typeof a === "object" ? JSON.stringify(a) : a)))).rows[0].r) as Promise<R>;
const signUp = async (email: string, name: string) =>
  (await sql("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [email, JSON.stringify({ full_name: name })])).rows[0].id as string;

d("Online tests, builder (migration 082)", () => {
  let T: string, T2: string, S: string, course: string, course2: string, co1: string, co2: string, coOther: string;
  const future = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
  const obj = (over: Partial<R> = {}) => ({ kind: "objective", text: "Unit of capacitance, $C$?", options: ["H", "F", "Ω", "S"], correct: 1, marks: 1, co: co1, bloom: 2, source: "typed", ...over });
  const desc = (over: Partial<R> = {}) => ({ kind: "descriptive", text: "Derive $E=-\\nabla V$.", modelAnswer: "…", marks: 5, co: co2, bloom: 4, ...over });
  const test = (over: Partial<R> = {}) => ({ title: "Unit test 1", instructions: "", timing: "total", durationMin: 30, startAt: future(1), endAt: future(3), shuffle: false, ...over });
  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db; dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('t@i.edu', 'teacher'), ('t2@i.edu', 'teacher')");
    T = await signUp("t@i.edu", "Dr T"); T2 = await signUp("t2@i.edu", "Dr T2"); S = await signUp("s@i.edu", "Stu");
    await sql("update public.profiles set role = 'student' where id = $1", [S]);
    const ay = (await sql("insert into public.academic_years (teacher_id, label) values ($1, '2026-2027') returning id", [T])).rows[0].id;
    const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, $2, 'Odd', '2026-07-15') returning id", [ay, T])).rows[0].id;
    course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, $2, 'EM', 'EC301', 3, 2) returning id", [sem, T])).rows[0].id;
    course2 = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, $2, 'DSP', 'EC601', 6, 3) returning id", [sem, T])).rows[0].id;
    co1 = (await sql("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO1', 'a', 2) returning id", [course])).rows[0].id;
    co2 = (await sql("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO2', 'b', 4) returning id", [course])).rows[0].id;
    coOther = (await sql("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO1', 'c', 3) returning id", [course2])).rows[0].id;
  });
  afterAll(async () => { await db?.end(); await dropDb?.(); });

  it("saves a test with objective and descriptive questions and reads it back in order", async () => {
    const r = await rpc(T, "ot_save", [course, null, test(), [obj(), desc()]]);
    expect(r.ok).toBe(true);
    const g = await rpc(T, "ot_get", [r.id]);
    expect(g.questions.map((q: R) => q.kind)).toEqual(["objective", "descriptive"]);
    expect(g.test).toMatchObject({ questionCount: 2, totalMarks: 6, state: "draft", timing: "total", durationMin: 30 });
    expect(g.questions[0]).toMatchObject({ bloom: 2, co: co1, correct: 1 });
    const l = await rpc(T, "ot_list", [course]);
    expect(l.tests).toHaveLength(1);
  });
  it("refuses any question without a Bloom's level or a Course Outcome of the same course", async () => {
    expect(await rpc(T, "ot_save", [course, null, test(), [obj(), obj({ bloom: null })]])).toMatchObject({ ok: false, error: "untagged_bloom", q: 2 });
    expect(await rpc(T, "ot_save", [course, null, test(), [obj({ bloom: 7 })]])).toMatchObject({ ok: false, error: "untagged_bloom", q: 1 });
    expect(await rpc(T, "ot_save", [course, null, test(), [obj({ co: null })]])).toMatchObject({ ok: false, error: "untagged_co", q: 1 });
    expect(await rpc(T, "ot_save", [course, null, test(), [obj({ co: coOther })]])).toMatchObject({ ok: false, error: "untagged_co", q: 1 });
    expect(await rpc(T, "ot_save", [course, null, test(), [obj({ options: ["a", "b", "", "d"] })]])).toMatchObject({ ok: false, error: "options" });
    expect(await rpc(T, "ot_save", [course, null, test(), [obj({ marks: 0 })]])).toMatchObject({ ok: false, error: "marks" });
    expect(await rpc(T, "ot_save", [course, null, test({ startAt: future(3), endAt: future(1) }), [obj()]])).toMatchObject({ ok: false, error: "window" });
    await expect(sql("insert into public.online_test_questions (test_id, position, kind, text, marks, co_id, bloom) select id, 9, 'descriptive', 'x', 1, $1, null from public.online_tests limit 1", [co1])).rejects.toThrow();
  });
  it("publishes only a complete test, and a published test cannot be edited or deleted", async () => {
    const id = (await rpc(T, "ot_save", [course, null, test(), [obj(), desc()]])).id;
    expect(await rpc(T, "ot_save", [course, null, test(), []]).then(async () => (await rpc(T, "ot_set_state", [(await rpc(T, "ot_save", [course, null, test(), []])).id, "published"])).error)).toBe("no_questions");
    const noWindow = (await rpc(T, "ot_save", [course, null, test({ startAt: null, endAt: null }), [obj()]])).id;
    expect((await rpc(T, "ot_set_state", [noWindow, "published"])).error).toBe("no_window");
    const past = (await rpc(T, "ot_save", [course, null, test({ startAt: future(-3), endAt: future(-1) }), [obj()]])).id;
    expect((await rpc(T, "ot_set_state", [past, "published"])).error).toBe("window_past");
    const noDur = (await rpc(T, "ot_save", [course, null, test({ durationMin: null }), [obj()]])).id;
    expect((await rpc(T, "ot_set_state", [noDur, "published"])).error).toBe("no_duration");
    const perQ = (await rpc(T, "ot_save", [course, null, test({ timing: "per_question", durationMin: null, perQuestionSec: null }), [obj({ timeSec: 40 }), obj()]])).id;
    expect((await rpc(T, "ot_set_state", [perQ, "published"])).error).toBe("no_question_time");
    const perOk = (await rpc(T, "ot_save", [course, null, test({ timing: "per_question", durationMin: null, perQuestionSec: 45 }), [obj({ timeSec: 40 }), obj()]])).id;
    expect((await rpc(T, "ot_set_state", [perOk, "published"])).ok).toBe(true);
    expect((await rpc(T, "ot_set_state", [id, "published"])).ok).toBe(true);
    expect(await rpc(T, "ot_save", [course, id, test(), [obj()]])).toMatchObject({ ok: false, error: "locked" });
    expect(await rpc(T, "ot_delete", [id])).toMatchObject({ ok: false, error: "published" });
    expect((await rpc(T, "ot_set_state", [id, "draft"])).ok).toBe(true);
    expect((await rpc(T, "ot_save", [course, id, test({ title: "Renamed test" }), [obj()]])).ok).toBe(true);
    expect((await rpc(T, "ot_delete", [id])).ok).toBe(true);
    expect((await rpc(T, "ot_set_state", [perOk, "closed"])).test.state).toBe("closed");
    expect((await rpc(T, "ot_set_state", [perOk, "draft"])).error).toBe("state");
  });
  it("keeps tests private to the teacher of the course", async () => {
    const id = (await rpc(T, "ot_save", [course, null, test({ title: "Private test" }), [obj()]])).id;
    for (const who of [T2, S]) {
      expect((await rpc(who, "ot_get", [id])).error).toBe("not_allowed");
      expect((await rpc(who, "ot_list", [course])).error).toBe("not_allowed");
      expect((await rpc(who, "ot_save", [course, id, test(), [obj()]])).error).toBe("not_allowed");
      expect((await rpc(who, "ot_set_state", [id, "published"])).error).toBe("not_allowed");
      expect((await rpc(who, "ot_delete", [id])).error).toBe("not_allowed");
    }
    await expect(as(S, () => sql("select * from public.online_tests"))).rejects.toThrow(/permission denied/);
    await expect(as(T, () => sql("select * from public.online_test_questions"))).rejects.toThrow(/permission denied/);
  });
});

d("Online tests, student entry (migration 083)", () => {
  let T: string, S: string, S2: string, course: string, co1: string, id: string, draftId: string;
  const future = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db; dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('t@i.edu', 'teacher')");
    T = await signUp("t@i.edu", "Dr T"); S = await signUp("s@i.edu", "Stu"); S2 = await signUp("s2@i.edu", "Other");
    await sql("update public.profiles set role = 'student' where id in ($1, $2)", [S, S2]);
    const ay = (await sql("insert into public.academic_years (teacher_id, label) values ($1, '2026-2027') returning id", [T])).rows[0].id;
    const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, $2, 'Odd', '2026-07-15') returning id", [ay, T])).rows[0].id;
    course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, $2, 'EM', 'EC301', 3, 2) returning id", [sem, T])).rows[0].id;
    co1 = (await sql("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO1', 'a', 2) returning id", [course])).rows[0].id;
    const co2 = (await sql("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO2', 'b', 4) returning id", [course])).rows[0].id;
    const st = (await sql("insert into public.students (user_id, name, institute_roll_no, university_roll_no, email, created_by) values ($1, 'Stu', '1', '1', 's@i.edu', $2) returning id", [S, T])).rows[0].id;
    await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [course, st]);
    const q = (kind: string, marks: number, co: string) => kind === "objective"
      ? { kind, text: "SECRET stem?", options: ["a", "b", "c", "d"], correct: 2, marks, co, bloom: 2 }
      : { kind, text: "SECRET descriptive", modelAnswer: "SECRET model", marks, co, bloom: 4 };
    const t = { title: "Unit test 1", instructions: "", timing: "total", durationMin: 45, startAt: future(1), endAt: future(3), shuffle: false };
    id = (await rpc(T, "ot_save", [course, null, t, [q("objective", 1, co1), q("objective", 1, co1), q("descriptive", 5, co2)]])).id;
    draftId = (await rpc(T, "ot_save", [course, null, { ...t, title: "Draft" }, [q("objective", 1, co1)]])).id;
    expect((await rpc(T, "ot_set_state", [id, "published"])).ok).toBe(true);
  });
  afterAll(async () => { await db?.end(); await dropDb?.(); });

  it("shows an enrolled student the published test, upcoming, with time, marks, division and COs", async () => {
    const l = await rpc(S, "ot_student_list", [course]);
    expect(l.tests).toHaveLength(1);
    expect(l.tests[0]).toMatchObject({ id, status: "upcoming", minutes: 45, questionCount: 3, totalMarks: 7 });
    const i = await rpc(S, "ot_student_info", [id]);
    expect(i.test).toMatchObject({ courseCode: "EC301", courseName: "EM", minutes: 45, totalMarks: 7, status: "upcoming" });
    expect(i.test.division).toEqual([{ kind: "objective", count: 2, marks: 2 }, { kind: "descriptive", count: 1, marks: 5 }]);
    expect(i.test.cos).toEqual([{ code: "CO1", count: 2, marks: 2 }, { code: "CO2", count: 1, marks: 5 }]);
  });
  it("never returns question text, options or answers", async () => {
    const all = JSON.stringify([await rpc(S, "ot_student_list", [course]), await rpc(S, "ot_student_info", [id])]);
    expect(all).not.toMatch(/SECRET|options|correct|modelAnswer/);
  });
  it("keeps drafts, other students and the teacher's builder apart", async () => {
    expect(await rpc(S, "ot_student_info", [draftId])).toMatchObject({ ok: false, error: "not_found" });
    expect(await rpc(S2, "ot_student_list", [course])).toMatchObject({ ok: false, error: "not_allowed" });
    expect(await rpc(S2, "ot_student_info", [id])).toMatchObject({ ok: false, error: "not_allowed" });
    expect(await rpc(S, "ot_get", [id])).toMatchObject({ ok: false });
    await expect(sql("select * from public.online_test_questions")).resolves.toBeTruthy(); // superuser here; students are covered by the RLS allowlist test
  });
  it("reports open and ended by the clock, and counts per-question time", async () => {
    await sql("update public.online_tests set start_at = now() - interval '1 minute' where id = $1", [id]);
    expect((await rpc(S, "ot_student_info", [id])).test.status).toBe("open");
    await sql("update public.online_tests set end_at = now() - interval '1 second' where id = $1", [id]);
    expect((await rpc(S, "ot_student_info", [id])).test.status).toBe("ended");
    await sql("update public.online_tests set timing = 'per_question', per_question_sec = 90 where id = $1", [id]);
    expect((await rpc(S, "ot_student_info", [id])).test.minutes).toBe(5); // 3 x 90 s = 270 s, rounded up
  });
});

d("Online tests, the exam (migration 084)", () => {
  let T: string, S: string, S2: string, course: string, id: string, attempt: string, qs: R[];
  const future = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
  const ev = (kind: string, n = 1) => (async () => { let r: R = {}; for (let i = 0; i < n; i++) r = await rpc(S, "ot_event", [attempt, kind, "test"]); return r; })();
  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db; dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('t@i.edu', 'teacher')");
    T = await signUp("t@i.edu", "Dr T"); S = await signUp("s@i.edu", "Stu"); S2 = await signUp("s2@i.edu", "Other");
    await sql("update public.profiles set role = 'student' where id in ($1, $2)", [S, S2]);
    const ay = (await sql("insert into public.academic_years (teacher_id, label) values ($1, '2026-2027') returning id", [T])).rows[0].id;
    const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, $2, 'Odd', '2026-07-15') returning id", [ay, T])).rows[0].id;
    course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, $2, 'EM', 'EC301', 3, 2) returning id", [sem, T])).rows[0].id;
    const co1 = (await sql("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO1', 'a', 2) returning id", [course])).rows[0].id;
    const st = (await sql("insert into public.students (user_id, name, institute_roll_no, university_roll_no, email, created_by) values ($1, 'Stu', '1', '1', 's@i.edu', $2) returning id", [S, T])).rows[0].id;
    await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [course, st]);
    const mk = (kind: string, marks: number) => kind === "objective"
      ? { kind, text: "Pick", options: ["a", "b", "c", "d"], correct: 2, marks, co: co1, bloom: 2 } : { kind, text: "Explain", modelAnswer: "KEY", marks, co: co1, bloom: 4 };
    const sv = await rpc(T, "ot_save", [course, null, { title: "Exam test", instructions: "", timing: "total", durationMin: 30, startAt: future(1), endAt: future(3), shuffle: false }, [mk("objective", 1), mk("objective", 2), mk("descriptive", 5)]]); if (!sv.ok) throw new Error("save: " + JSON.stringify(sv)); id = sv.id;
    const pub = await rpc(T, "ot_set_state", [id, "published"]); if (!pub.ok) throw new Error("publish: " + JSON.stringify(pub) + " id=" + id);
  });
  afterAll(async () => { await db?.end(); await dropDb?.(); });

  it("will not start before the test opens", async () => {
    expect(await rpc(S, "ot_begin", [id])).toMatchObject({ ok: false, error: "not_open" });
    await sql("update public.online_tests set start_at = now() - interval '1 minute' where id = $1", [id]);
  });
  it("starts once, gives the questions without answers, and returns the same attempt on coming back", async () => {
    const r = await rpc(S, "ot_begin", [id]);
    expect(r.ok).toBe(true);
    attempt = r.attemptId; qs = r.questions;
    expect(qs.map((q) => q.kind)).toEqual(["objective", "objective", "descriptive"]);
    expect(JSON.stringify(r)).not.toMatch(/correct|modelAnswer|KEY/);
    expect((await rpc(S, "ot_begin", [id])).attemptId).toBe(attempt);
    expect(await rpc(S2, "ot_begin", [id])).toMatchObject({ ok: false, error: "not_allowed" });
    expect(await rpc(S2, "ot_state", [attempt])).toMatchObject({ ok: false, error: "not_allowed" });
  });
  it("keeps the first answer to a question and lets only the student answer", async () => {
    expect((await rpc(S, "ot_answer", [attempt, qs[0]!.id, 2, null])).ok).toBe(true);
    await rpc(S, "ot_answer", [attempt, qs[0]!.id, 0, null]); // a second try changes nothing
    expect((await sql("select answer_index from public.online_test_answers where question_id = $1", [qs[0]!.id])).rows[0].answer_index).toBe(2);
    expect(await rpc(S2, "ot_answer", [attempt, qs[1]!.id, 1, null])).toMatchObject({ ok: false, error: "not_allowed" });
  });
  it("counts ordinary events quietly; the 5th head-out is a warning, nothing before it is", async () => {
    const early = await ev("head_out", 4);
    expect(early.action).toBe("none");
    const fifth = await ev("head_out");
    expect(fifth).toMatchObject({ action: "warn", cause: "head_out" });
    expect(fifth.view.state).toBe("in_progress");
  });
  it("pauses for 15 minutes on the next violation, ignores events while paused, then resumes with the clock moved on", async () => {
    const r = await ev("voice");
    expect(r).toMatchObject({ action: "pause", cause: "voice" });
    expect(r.view.state).toBe("paused");
    const until = Date.parse(r.view.pauseUntil) - Date.parse(r.view.now);
    expect(until).toBeGreaterThan(14.9 * 60_000); expect(until).toBeLessThan(15.1 * 60_000);
    expect((await rpc(S, "ot_answer", [attempt, qs[1]!.id, 1, null]))).toMatchObject({ ok: false, error: "not_running" });
    expect((await ev("voice")).action).toBe("none");
    const before = (await sql("select deadline_at from public.online_test_attempts where id = $1", [attempt])).rows[0].deadline_at;
    await sql("update public.online_test_attempts set pause_until = now() - interval '1 second' where id = $1", [attempt]);
    const s = await rpc(S, "ot_state", [attempt]);
    expect(s.view.state).toBe("in_progress");
    const after = (await sql("select deadline_at from public.online_test_attempts where id = $1", [attempt])).rows[0].deadline_at;
    expect(after.getTime() - before.getTime()).toBe(15 * 60_000);
  });
  it("blocks the test on the next violation after the pause and locks the marks as they stand", async () => {
    await rpc(S, "ot_answer", [attempt, qs[1]!.id, 2, null]);
    await rpc(S, "ot_answer", [attempt, qs[2]!.id, null, "my written answer"]);
    const r = await ev("window_left");
    expect(r).toMatchObject({ action: "block", cause: "window_left" });
    expect(r.view.state).toBe("blocked");
    const row = (await sql("select objective_marks, state from public.online_test_attempts where id = $1", [attempt])).rows[0];
    expect(Number(row.objective_marks)).toBe(3); // both right: 1 + 2
    expect(await rpc(S, "ot_answer", [attempt, qs[2]!.id, null, "late"])).toMatchObject({ ok: false });
    expect((await rpc(S, "ot_begin", [id])).questions).toEqual([]);
  });
  it("lets the teacher see results and the event log, grade the written answer, and nobody else", async () => {
    const res = await rpc(T, "ot_results", [id]);
    expect(res.rows[0]).toMatchObject({ name: "Stu", state: "blocked", objective: 3, ungraded: 1 });
    const det = await rpc(T, "ot_attempt_detail", [attempt]);
    expect(det.events.filter((e: R) => ["warn", "pause", "block"].includes(e.action)).map((e: R) => e.action)).toEqual(["warn", "pause", "block"]);
    expect(det.answers[2]).toMatchObject({ answerText: "my written answer", modelAnswer: "KEY" });
    expect(await rpc(T, "ot_grade", [attempt, qs[2]!.id, 6, ""])).toMatchObject({ ok: false, error: "marks" });
    expect((await rpc(T, "ot_grade", [attempt, qs[2]!.id, 4, "ok"])).ok).toBe(true);
    expect((await rpc(T, "ot_results", [id])).rows[0].descriptive).toBe(4);
    expect(await rpc(S, "ot_results", [id])).toMatchObject({ ok: false });
    expect(await rpc(S, "ot_attempt_detail", [attempt])).toMatchObject({ ok: false });
  });
  it("submits by itself when the time is up, and a test with attempts cannot be taken back or deleted", async () => {
    await sql("update public.online_test_attempts set state = 'in_progress', deadline_at = now() - interval '1 second' where id = $1", [attempt]);
    expect((await rpc(S, "ot_state", [attempt])).view.state).toBe("submitted");
    expect(await rpc(T, "ot_set_state", [id, "draft"]).catch((e) => ({ ok: false, error: String(e) }))).toMatchObject({ ok: false });
    await rpc(T, "ot_set_state", [id, "closed"]);
    expect(await rpc(T, "ot_delete", [id])).toMatchObject({ ok: false, error: "has_attempts" });
  });
});

d("Online tests, answers, AI proposals and release (migration 085)", () => {
  let T: string, S: string, course: string, id: string, attempt: string, qs: R[], co1: string;
  const future = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
  const head = { title: "Graded test", instructions: "", timing: "total", durationMin: 30, startAt: future(1), endAt: future(3), shuffle: false };
  const obj = { kind: "objective", text: "Pick", options: ["a", "b", "c", "d"], correct: 2, marks: 1, bloom: 2 } as R;
  const desc = (over: R = {}) => ({ kind: "descriptive", text: "Explain", modelAnswer: "THE MODEL", marks: 6, bloom: 4, ...over });
  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db; dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('t@i.edu', 'teacher')");
    T = await signUp("t@i.edu", "Dr T"); S = await signUp("s@i.edu", "Stu");
    await sql("update public.profiles set role = 'student' where id = $1", [S]);
    const ay = (await sql("insert into public.academic_years (teacher_id, label) values ($1, '2026-2027') returning id", [T])).rows[0].id;
    const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, $2, 'Odd', '2026-07-15') returning id", [ay, T])).rows[0].id;
    course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, $2, 'EM', 'EC301', 3, 2) returning id", [sem, T])).rows[0].id;
    co1 = (await sql("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO1', 'a', 2) returning id", [course])).rows[0].id;
    const st = (await sql("insert into public.students (user_id, name, institute_roll_no, university_roll_no, email, created_by) values ($1, 'Stu', '1', '1', 's@i.edu', $2) returning id", [S, T])).rows[0].id;
    await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [course, st]);
  });
  afterAll(async () => { await db?.end(); await dropDb?.(); });

  it("refuses a written question without its model answer, on save and on publish", async () => {
    expect(await rpc(T, "ot_save", [course, null, head, [{ ...obj, co: co1 }, desc({ co: co1, modelAnswer: "  " })]])).toMatchObject({ ok: false, error: "no_answer", q: 2 });
    const r = await rpc(T, "ot_save", [course, null, head, [{ ...obj, co: co1 }, desc({ co: co1 })]]);
    id = r.id;
    await sql("update public.online_test_questions set model_answer = '' where test_id = $1 and kind = 'descriptive'", [id]);
    await expect(rpc(T, "ot_set_state", [id, "published"])).rejects.toThrow(/no_answer/);
    await sql("update public.online_test_questions set model_answer = 'THE MODEL' where test_id = $1 and kind = 'descriptive'", [id]);
    expect((await rpc(T, "ot_set_state", [id, "published"])).ok).toBe(true);
    await sql("update public.online_tests set start_at = now() - interval '1 minute' where id = $1", [id]);
  });
  it("a student takes the test; nothing of the result is visible until it is released", async () => {
    const b = await rpc(S, "ot_begin", [id]);
    attempt = b.attemptId; qs = b.questions;
    await rpc(S, "ot_answer", [attempt, qs[0]!.id, 2, null]);
    await rpc(S, "ot_answer", [attempt, qs[1]!.id, null, "my written answer"]);
    await rpc(S, "ot_finish", [attempt]);
    expect(await rpc(S, "ot_my_result", [id])).toEqual({ ok: true, released: false, state: "submitted" });
    expect(JSON.stringify(await rpc(S, "ot_student_list", [course]))).not.toMatch(/THE MODEL|modelAnswer/);
    expect((await rpc(S, "ot_student_list", [course])).tests[0]).toMatchObject({ attempt: "submitted", released: false });
  });
  it("the AI's proposal is stored apart, clamped, and does not count until the teacher confirms", async () => {
    expect((await rpc(T, "ot_written_answers", [id])).answers[0]).toMatchObject({ answerText: "my written answer", modelAnswer: "THE MODEL", confirmed: false, proposed: false });
    expect(await rpc(S, "ot_written_answers", [id])).toMatchObject({ ok: false });
    expect((await rpc(T, "ot_ai_save", [attempt, [{ questionId: qs[1]!.id, marks: 99, comment: "Covers the idea" }]])).saved).toBe(1);
    const det = await rpc(T, "ot_attempt_detail", [attempt]);
    expect(det.answers[1]).toMatchObject({ aiMarks: 6, aiComment: "Covers the idea", awarded: null });
    expect(det.descriptive).toBeNull();
    expect(await rpc(S, "ot_ai_save", [attempt, []])).toMatchObject({ ok: false });
  });
  it("cannot be released while a written answer is unmarked; then the student sees marks, corrections and comments", async () => {
    expect(await rpc(T, "ot_release", [attempt, true])).toMatchObject({ ok: false, error: "ungraded", n: 1 });
    expect((await rpc(T, "ot_grade", [attempt, qs[1]!.id, 4.5, "Add the derivation."])).ok).toBe(true);
    expect((await rpc(T, "ot_release", [attempt, true])).ok).toBe(true);
    const r = await rpc(S, "ot_my_result", [id]);
    expect(r).toMatchObject({ released: true, objective: 1, descriptive: 4.5, total: 5.5, totalMarks: 7 });
    expect(r.answers[1]).toMatchObject({ modelAnswer: "THE MODEL", awarded: 4.5, feedback: "Add the derivation.", answerText: "my written answer" });
    expect(JSON.stringify(r)).not.toMatch(/aiMarks|aiComment|Covers the idea/);
    expect((await rpc(S, "ot_student_list", [course])).tests[0]).toMatchObject({ released: true });
  });
  it("the teacher can take a released result back, and no one else can release", async () => {
    expect(await rpc(S, "ot_release", [attempt, false])).toMatchObject({ ok: false });
    expect((await rpc(T, "ot_release", [attempt, false])).ok).toBe(true);
    expect((await rpc(S, "ot_my_result", [id])).released).toBe(false);
  });
});
