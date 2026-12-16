/**
 * Migration 074: question calibration, adaptive practice, practice level hint.
 * Runs only when TEST_DATABASE_URL is set.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";
import { fitRasch, type Obs } from "../../src/lib/irt";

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

d("Calibration and adaptive practice (migration 074)", () => {
  let T: string, T2: string, WEAK: string, STRONG: string, course: string, qids: string[] = [];
  const diff = async (qid: string) => Number((await sql("select difficulty from public.question_calibration where question_id = $1", [qid])).rows[0].difficulty);
  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db; dropDb = fresh.drop;
    await sql("create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null)");
    await sql("insert into public.role_grants (email, role) values ('t@i.edu', 'teacher'), ('t2@i.edu', 'teacher')");
    T = await signUp("t@i.edu", "Dr T"); T2 = await signUp("t2@i.edu", "Dr T2");
    WEAK = await signUp("weak@i.edu", "Weak"); STRONG = await signUp("strong@i.edu", "Strong");
    await sql("update public.profiles set role = 'student' where id in ($1, $2)", [WEAK, STRONG]);
    const ay = (await sql("insert into public.academic_years (teacher_id, label) values ($1, '2026-2027') returning id", [T])).rows[0].id;
    const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, $2, 'Odd', '2026-07-15') returning id", [ay, T])).rows[0].id;
    course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, $2, 'EM', 'EC501', 5, 3) returning id", [sem, T])).rows[0].id;
    const co = (await sql("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO1', 'Apply Gauss law', 3) returning id", [course])).rows[0].id;
    for (let i = 0; i < 8; i++) {
      qids.push((await sql("insert into public.questions (course_id, co_id, text, options, correct_index, explanation, bloom_level, band, verb, time_sec, status) values ($1, $2, $3, '[\"a\",\"b\",\"c\",\"d\"]'::jsonb, 1, 'because b', 3, 'IOCQ', 'apply', 30, 'approved') returning id", [course, co, `Question ${i}`])).rows[0].id);
    }
    const session = (await sql("insert into public.ca_sessions (course_id, question_ids, state) values ($1, $2::uuid[], 'completed') returning id", [course, qids])).rows[0].id;
    // 40 students: the weakest and the strongest are real accounts; the rest have no login.
    const ids: string[] = [];
    for (let j = 0; j < 40; j++) {
      const user = j === 0 ? WEAK : j === 39 ? STRONG : null;
      const s = (await sql("insert into public.students (user_id, name, institute_roll_no, university_roll_no, email, created_by) values ($1, $2, $3, $4, $5, $6) returning id", [user, `S${j}`, `R${j}`, `U${j}`, `s${j}@i.edu`, T])).rows[0].id;
      await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [course, s]);
      ids.push(s);
    }
    for (let j = 0; j < 40; j++) {
      const ability = (j / 39) * 4 - 2;
      for (let i = 0; i < 8; i++) {
        const b = -1.4 + i * 0.4;
        const right = ability - b + 1.2 * Math.sin(j * 3 + i * 5) > 0;
        await sql("insert into public.ca_responses (session_id, question_id, student_id, selected_option, is_correct, marks, nonce) values ($1, $2, $3, $4, $5, $6, gen_random_uuid()::text)", [session, qids[i], ids[j], right ? 1 : 0, right, right ? 1 : 0]);
      }
    }
  });
  afterAll(async () => { await db?.end(); await dropDb?.(); });

  it("gives the course teacher numbered answers without student ids, and nobody else", async () => {
    const r = (await rpc(T, "irt_data", [course])) as R;
    expect(r.ok).toBe(true);
    expect(r.items).toHaveLength(8);
    expect(r.obs).toHaveLength(40 * 8);
    expect(r.obs.every((o: number[]) => o.length === 3 && Number.isInteger(o[1]))).toBe(true);
    expect(await rpc(T2, "irt_data", [course])).toEqual({ ok: false });
    expect(await rpc(WEAK, "irt_data", [course])).toEqual({ ok: false });
  });

  it("saves fitted difficulties, only for the teacher's own course, and keeps them closed to everyone else", async () => {
    const r = (await rpc(T, "irt_data", [course])) as R;
    const fit = fitRasch(r.items.length, r.obs as Obs[]);
    expect(fit.enough).toBe(true);
    const payload = r.items.map((it: R, k: number) => ({ id: it.id, difficulty: fit.items[k]!.difficulty, se: fit.items[k]!.se, n: fit.items[k]!.n, infit: fit.items[k]!.infit }));
    expect(await rpc(T2, "irt_save", [course, JSON.stringify(payload)])).toMatchObject({ ok: false });
    expect(await rpc(T, "irt_save", [course, JSON.stringify(payload)])).toEqual({ ok: true, saved: 8 });
    expect(await rpc(T, "irt_save", [course, JSON.stringify([{ id: qids[0], difficulty: 99 }])])).toEqual({ ok: true, saved: 1 });
    expect(await diff(qids[0]!)).toBe(6);
    await expect(as(WEAK, "aal2", () => sql("select * from public.question_calibration"))).rejects.toThrow(/permission denied/);
    // Put the fitted value back.
    await rpc(T, "irt_save", [course, JSON.stringify(payload)]);
  });

  it("gives a stronger student harder questions than a weaker one, and never repeats a question inside 14 days", async () => {
    const weak = (await rpc(WEAK, "practice_start_adaptive", [course, null, 3])) as R;
    const strong = (await rpc(STRONG, "practice_start_adaptive", [course, null, 3])) as R;
    expect(weak).toMatchObject({ ok: true, adaptive: true });
    expect(Object.keys(weak).sort()).toEqual(["adaptive", "id", "ok"]);   // nothing about the student's level comes back
    const pick = async (u: string, id: string) => ((await rpc(u, "practice_get", [id])) as R).questions.map((q: R) => q.qid as string);
    const wq = await pick(WEAK, weak.id), sq = await pick(STRONG, strong.id);
    const mean = async (ids: string[]) => (await Promise.all(ids.map(diff))).reduce((a, b) => a + b, 0) / ids.length;
    expect(await mean(sq)).toBeGreaterThan(await mean(wq));
    const again = (await rpc(WEAK, "practice_start_adaptive", [course, null, 3])) as R;
    const aq = await pick(WEAK, again.id);
    expect(aq.some((id: string) => wq.includes(id))).toBe(false);
  });

  it("learns from finished adaptive sets and hints the level for AI-written questions", async () => {
    expect(await rpc(T2, "practice_level", [course])).toEqual({ ok: false });
    const weak = (await rpc(WEAK, "practice_level", [course])) as R;
    const strong = (await rpc(STRONG, "practice_level", [course])) as R;
    expect(weak).toMatchObject({ ok: true, band: "easier" });
    expect(strong).toMatchObject({ ok: true, band: "harder" });
    expect(strong.examples.length).toBeGreaterThan(0);
    expect(strong.examples.length).toBeLessThanOrEqual(3);
    // An outsider with no enrolment gets nothing.
    expect(await rpc(T, "practice_level", [course])).toEqual({ ok: false });
  });
});
