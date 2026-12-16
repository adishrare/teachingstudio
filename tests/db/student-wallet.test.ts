/**
 * Migration 070: student wallet and practice (practice only, own wallet).
 * Runs only when TEST_DATABASE_URL is set.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip;
let db: Client;
let dropDb: (() => Promise<void>) | undefined;
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const sql = (text: string, params: unknown[] = []) => db.query(text, params);

async function as<T>(userId: string, aal: "aal1" | "aal2", fn: () => Promise<T>): Promise<T> {
  await sql("begin");
  try {
    await sql("set local role authenticated");
    await sql("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)", [userId, JSON.stringify({ sub: userId, aal })]);
    const out = await fn();
    await sql("commit");
    return out;
  } catch (e) {
    await sql("rollback");
    throw e;
  }
}
const rpc = (user: string, fn: string, args: unknown[] = [], aal: "aal1" | "aal2" = "aal2") =>
  as(user, aal, async () => (await sql(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args)).rows[0].r);
const signUp = async (email: string, name: string) =>
  (await sql("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [email, JSON.stringify({ full_name: name })])).rows[0].id as string;

d("Student wallet and practice (migration 070)", () => {
  let IA: string, T: string, S1: string, course: string, co: string, stu: string;
  const bal = async (u: string) => (await rpc(u, "wallet_balance")) as R;
  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db; dropDb = fresh.drop;
    await sql("create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null)");
    await sql("insert into public.role_grants (email, role) values ('t@i.edu', 'teacher'), ('ia@i.edu', 'teacher')");
    T = await signUp("t@i.edu", "Dr Teacher"); S1 = await signUp("s1@i.edu", "Stu One"); IA = await signUp("ia@i.edu", "Inst Admin");
    await sql("update public.profiles set role = 'student' where id = $1", [S1]);
    await sql("select public.adm_provision('ia@i.edu', 'institute_admin')");
    const ay = (await sql("insert into public.academic_years (teacher_id, label) values ($1, '2026-2027') returning id", [T])).rows[0].id;
    const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, $2, 'Odd', '2026-07-15') returning id", [ay, T])).rows[0].id;
    course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, $2, 'EM', 'EC501', 5, 3) returning id", [sem, T])).rows[0].id;
    stu = (await sql("insert into public.students (user_id, name, institute_roll_no, university_roll_no, email, created_by) values ($1, 'Stu One', 'R1', 'U1', 's1@i.edu', $2) returning id", [S1, T])).rows[0].id;
    await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [course, stu]);
    co = (await sql("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO1', 'Apply Gauss law', 3) returning id", [course])).rows[0].id;
    const mkq = async (text: string, status: string) => (await sql("insert into public.questions (course_id, co_id, text, options, correct_index, explanation, bloom_level, band, verb, time_sec, status) values ($1, $2, $3, '[\"a\",\"b\",\"c\",\"d\"]'::jsonb, 1, 'because b', 3, 'IOCQ', 'apply', 30, $4) returning id", [course, co, text, status])).rows[0].id;
    const q1 = await mkq("Approved Q1", "approved"); await mkq("Approved Q2", "approved"); await mkq("Draft Q", "draft"); const q4 = await mkq("Coming test Q", "approved");
    await sql("insert into public.ca_sessions (course_id, question_ids, state) values ($1, array[$2::uuid], 'approved')", [course, q4]);
    const done = (await sql("insert into public.ca_sessions (course_id, question_ids, state) values ($1, array[$2::uuid], 'completed') returning id", [course, q1])).rows[0].id;
    for (let i = 0; i < 3; i++) {
      const sx = (await sql("insert into public.ca_sessions (course_id, question_ids, state) values ($1, array[$2::uuid], 'completed') returning id", [course, q1])).rows[0].id;
      await sql("insert into public.ca_responses (session_id, question_id, student_id, selected_option, is_correct, marks, nonce) values ($1,$2,$3,0,false,0, gen_random_uuid()::text)", [sx, q1, stu]);
    }
    void done;
  });
  afterAll(async () => { await db?.end(); await dropDb?.(); });

  it("a student has 10 free questions a month and nothing else to start with", async () => {
    expect(await bal(S1)).toMatchObject({ ok: true, free: 10, earned: 0, purchased: 0 });
    expect(await rpc(T, "wallet_balance")).toEqual({ ok: false });
    await expect(as(S1, "aal1", async () => sql("select * from public.student_wallet_ledger"))).rejects.toThrow(/permission denied/);
    await expect(as(S1, "aal1", async () => sql("select public.wallet_spend($1, 1, 'x', 'y')", [S1]))).rejects.toThrow(/permission denied/);
  });
  it("bank practice is free, leaves out questions of a coming session, and hides answers until handed in", async () => {
    const r = (await rpc(S1, "practice_start_bank", [course, [], 10])) as R;
    expect(r.ok).toBe(true);
    const g = (await rpc(S1, "practice_get", [r.id])) as R;
    expect(g.questions.map((q: R) => q.text).sort()).toEqual(["Approved Q1", "Approved Q2"]);
    expect(JSON.stringify(g)).not.toMatch(/correct|because b/);
    const s = (await rpc(S1, "practice_submit", [r.id, JSON.stringify([1, 1])])) as R;
    expect(s).toMatchObject({ ok: true, score: 2, total: 2 });
    expect(JSON.stringify(s)).toMatch(/because b/);
    expect(await rpc(S1, "practice_submit", [r.id, JSON.stringify([1, 1])])).toEqual({ ok: false, error: "done" });
    expect(await bal(S1)).toMatchObject({ free: 10 });
    expect(await rpc(T, "practice_get", [r.id])).toEqual({ ok: false });
  });
  it("shows weak outcomes from the student's own classroom answers", async () => {
    const t = (await rpc(S1, "practice_targets", [course])) as R;
    expect(t.cos).toEqual([expect.objectContaining({ code: "CO1", accuracy: 0 })]);
  });
  it("fresh questions cost the student's own credits, only for the questions made, and never the teacher's AI share", async () => {
    const ctxr = (await rpc(S1, "practice_gen_context", [course, [co], 4])) as R;
    expect(ctxr).toMatchObject({ ok: true, n: 4 });
    expect(ctxr.cos[0].code).toBe("CO1");
    const qs = [1, 2, 3].map((i) => ({ text: `AI Q${i}`, options: ["a", "b", "c", "d"], correct: 0, explanation: "x", co: "CO1", bloom: 3 }));
    const sv = (await rpc(S1, "practice_gen_save", [course, [co], JSON.stringify(qs), "groq", "m", 100, 50])) as R;
    expect(sv).toMatchObject({ ok: true, charged: 3 });
    expect(await bal(S1)).toMatchObject({ free: 7 });
    expect((await sql("select user_id from public.ai_usage where task = 'practice'")).rows).toEqual([{ user_id: S1 }]);
    expect(((await rpc(T, "ai_share_check")) as R).used).toBe(0);
    expect(await rpc(S1, "practice_gen_save", [course, [co], "[]", "groq", "m", 0, 0])).toEqual({ ok: false, error: "invalid" });
  });
  it("refuses fresh questions when the credits are short, and when the teacher has switched practice off", async () => {
    expect(await rpc(S1, "practice_gen_context", [course, [co], 10])).toMatchObject({ ok: false, reason: "credits" });
    expect(await rpc(T, "practice_course_save", [course, false])).toEqual({ ok: true });
    expect(await rpc(S1, "practice_gen_context", [course, [co], 2])).toEqual({ ok: false, reason: "off" });
    expect(await rpc(S1, "practice_start_bank", [course, [], 2])).toEqual({ ok: false, error: "off" });
    expect(await rpc(S1, "practice_course_save", [course, true])).toEqual({ ok: false, error: "not_yours" });
    await rpc(T, "practice_course_save", [course, true]);
  });
  it("credits are earned by handing in assignments on time, once each, within the cap", async () => {
    for (let i = 0; i < 7; i++) {
      const a = (await sql("insert into public.assignments (course_id, title, state, mode) values ($1, $2, 'closed', $3) returning id", [course, `A${i}`, i === 0 ? "remedial" : "written"])).rows[0].id;
      await sql("insert into public.assignment_submissions (assignment_id, question_id, student_id, answer_text, status, submitted_at) values ($1, 'q1', $2, 'x', 'submitted', now())", [a, stu]);
    }
    const b = await bal(S1);
    expect(b.earned).toBe(10);
    expect((await bal(S1)).earned).toBe(10);
    const late = (await sql("insert into public.assignments (course_id, title, state) values ($1, 'Late', 'closed') returning id", [course])).rows[0].id;
    await sql("insert into public.assignment_submissions (assignment_id, question_id, student_id, answer_text, status, submitted_at) values ($1, 'q1', $2, 'x', 'late', now())", [late, stu]);
    expect((await bal(S1)).earned).toBe(10);
  });
  it("spends the free allowance first, then earned, then purchased, and never below zero", async () => {
    const qs = Array.from({ length: 10 }, (_, i) => ({ text: `B${i}`, options: ["a", "b", "c", "d"], correct: 0, explanation: "x", co: "CO1", bloom: 2 }));
    expect(await rpc(S1, "practice_gen_save", [course, [co], JSON.stringify(qs), "groq", "m", 1, 1])).toMatchObject({ ok: true, charged: 10 });
    expect(await bal(S1)).toMatchObject({ free: 0, earned: 7 });
    await sql("delete from public.practice_sets where source = 'ai'");
    expect(await rpc(S1, "practice_gen_save", [course, [co], JSON.stringify(qs.slice(0, 7)), "groq", "m", 1, 1])).toMatchObject({ ok: true });
    expect(await bal(S1)).toMatchObject({ free: 0, earned: 0 });
    await sql("delete from public.practice_sets where source = 'ai'");
    expect(await rpc(S1, "practice_gen_save", [course, [co], JSON.stringify(qs), "groq", "m", 1, 1])).toEqual({ ok: false, error: "credits" });
    await expect(sql("update public.student_wallet_ledger set delta = 5")).rejects.toThrow(/cannot be edited/);
  });
  it("a pack order stays pending until the institute admin confirms the payment, then adds purchased credits once", async () => {
    expect(await rpc(S1, "wallet_order_create", ["nope"])).toEqual({ ok: false, error: "unknown" });
    const o = (await rpc(S1, "wallet_order_create", ["p25"])) as R;
    expect(o).toMatchObject({ ok: true, price: 29, questions: 25 });
    expect((await bal(S1)).purchased).toBe(0);
    expect(await rpc(S1, "adm_wallet_mark_paid", [o.id, "UPI 123"])).toEqual({ denied: "not_admin" });
    expect(await rpc(IA, "adm_wallet_mark_paid", [o.id, ""])).toEqual({ ok: false, error: "ref" });
    expect(await rpc(IA, "adm_wallet_mark_paid", [o.id, "UPI 123"])).toEqual({ ok: true });
    expect(await rpc(IA, "adm_wallet_mark_paid", [o.id, "UPI 123"])).toEqual({ ok: false, error: "not_pending" });
    expect((await bal(S1)).purchased).toBe(25);
    expect(((await rpc(IA, "adm_wallet_orders")) as R).orders[0]).toMatchObject({ status: "paid", price: 29 });
  });
  it("practice never touches marks", async () => {
    const before = (await sql("select (select count(*) from public.test_marks) + (select count(*) from public.ca_responses) as n")).rows[0].n;
    const r = (await rpc(S1, "practice_start_bank", [course, [], 2])) as R;
    await rpc(S1, "practice_submit", [r.id, JSON.stringify([1, 1])]);
    expect((await sql("select (select count(*) from public.test_marks) + (select count(*) from public.ca_responses) as n")).rows[0].n).toBe(before);
  });
});
