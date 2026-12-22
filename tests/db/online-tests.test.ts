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
