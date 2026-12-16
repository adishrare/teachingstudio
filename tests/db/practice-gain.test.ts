/**
 * Migration 072: practice learning gain.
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

d("Practice learning gain (migration 072)", () => {
  let T: string, T2: string, course: string, users: string[] = [];
  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db; dropDb = fresh.drop;
    await sql("create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null)");
    await sql("insert into public.role_grants (email, role) values ('t@i.edu', 'teacher'), ('t2@i.edu', 'teacher')");
    T = await signUp("t@i.edu", "Dr T"); T2 = await signUp("t2@i.edu", "Dr T2");
    const ay = (await sql("insert into public.academic_years (teacher_id, label) values ($1, '2026-2027') returning id", [T])).rows[0].id;
    const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, $2, 'Odd', '2026-07-15') returning id", [ay, T])).rows[0].id;
    course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, $2, 'EM', 'EC501', 5, 3) returning id", [sem, T])).rows[0].id;
    for (let i = 0; i < 6; i++) users.push(await signUp(`s${i}@i.edu`, `S${i}`));
  });
  afterAll(async () => { await db?.end(); await dropDb?.(); });
  const set = (u: string, score: number, day: number) => sql("insert into public.practice_sets (user_id, course_id, source, questions, answers, score, submitted_at) values ($1, $2, 'bank', $3::jsonb, '[]'::jsonb, $4, $5)",
    [u, course, JSON.stringify(Array.from({ length: 10 }, () => ({ correct: 0 }))), score, `2026-12-${String(day).padStart(2, "0")}T10:00:00Z`]);

  it("shows nothing until five students have two finished sets", async () => {
    for (const u of users.slice(0, 4)) { await set(u, 4, 1); await set(u, 8, 5); }
    expect(await rpc(T, "practice_gain", [course])).toMatchObject({ ok: true, enough: false, students: 4 });
  });
  it("gives class figures only, first against latest, and never to another teacher", async () => {
    await set(users[4]!, 5, 2); await set(users[4]!, 5, 6); await set(users[5]!, 9, 2);
    const r = (await rpc(T, "practice_gain", [course])) as R;
    expect(r).toMatchObject({ ok: true, enough: true, students: 5, using: 6, meanFirst: 42, meanLatest: 74 });
    expect(r.gain).toBeCloseTo(0.53, 2);
    expect(Object.keys(r).sort()).toEqual(["enough", "gain", "high", "low", "meanFirst", "meanLatest", "medium", "ok", "students", "using"]);
    expect(await rpc(T2, "practice_gain", [course])).toEqual({ ok: false });
  });
});
