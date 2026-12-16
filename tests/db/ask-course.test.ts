/**
 * Migration 069: Ask my course (AK-1 to AK-6).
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

d("Ask my course (migration 069)", () => {
  let T: string, S1: string, S2: string, course: string;
  const ctx = (u: string, q: string) => rpc(u, "ask_course_context", [course, q]) as Promise<R>;
  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db; dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('t@i.edu', 'teacher')");
    T = await signUp("t@i.edu", "Dr Teacher"); S1 = await signUp("s1@i.edu", "Stu One"); S2 = await signUp("s2@i.edu", "Stu Two");
    await sql("update public.profiles set role = 'student' where id in ($1, $2)", [S1, S2]);
    const ay = (await sql("insert into public.academic_years (teacher_id, label) values ($1, '2026-2027') returning id", [T])).rows[0].id;
    const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, $2, 'Odd', '2026-07-15') returning id", [ay, T])).rows[0].id;
    course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, $2, 'EM', 'EC501', 5, 3) returning id", [sem, T])).rows[0].id;
    const st = (await sql("insert into public.students (user_id, name, institute_roll_no, university_roll_no, email, created_by) values ($1, 'Stu One', 'R1', 'U1', 's1@i.edu', $2) returning id", [S1, T])).rows[0].id;
    await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [course, st]);
    await sql("insert into public.materials (course_id, kind, title, note_text, visibility) values ($1, 'note', 'Gauss law', $2, 'visible'), ($1, 'note', 'Hidden note', 'Hidden secret content about gauss flux', 'hidden')", [course, "Gauss law states that the electric flux through a closed surface equals the enclosed charge divided by epsilon zero.\n\nThe law is useful for symmetric charge distributions such as spheres and long wires."]);
    await sql("insert into public.class_notes (course_id, draft_md, approved_md, status, approved_at) values ($1, 'draft only waveguide text paragraph', 'A waveguide carries electromagnetic waves between its conducting walls with cutoff frequency.', 'approved', now())", [course]);
    await sql("insert into public.class_notes (course_id, draft_md, status) values ($1, 'Unapproved waveguide draft paragraph to be ignored', 'draft')", [course]);
    const post = (await sql("insert into public.forum_posts (channel, scope, course_id, author_id, author_name, author_role, title, content) values ('COURSE', 'COURSE_ALL', $1, $2, 'Stu One', 'student', 'Skin depth doubt', 'what is skin depth') returning id", [course, T])).rows[0].id;
    await sql("insert into public.forum_replies (post_id, author_id, author_name, author_role, content) values ($1, $2, 'Dr Teacher', 'teacher', 'Skin depth is the distance at which the field falls to one over e of its surface value.')", [post, T]);
  });
  afterAll(async () => { await db?.end(); await dropDb?.(); });

  it("only an enrolled student can ask", async () => {
    expect(await ctx(S2, "What is Gauss law?")).toMatchObject({ ok: false, reason: "not_allowed" });
    expect(await ctx(T, "What is Gauss law?")).toMatchObject({ ok: false, reason: "not_allowed" });
  });
  it("returns passages only from visible notes, approved class notes and the teacher's forum answers", async () => {
    const a = await ctx(S1, "Explain Gauss law flux");
    expect(a.ok).toBe(true);
    expect(a.chunks.map((c: R) => c.title)).toEqual(["Gauss law"]);
    const b = await ctx(S1, "waveguide cutoff");
    expect(b.chunks.map((c: R) => c.type)).toEqual(["class note"]);
    expect(JSON.stringify(b)).not.toMatch(/Unapproved|draft only/);
    const c = await ctx(S1, "what is skin depth exactly");
    expect(c.chunks.map((x: R) => x.type)).toEqual(["forum"]);
    const d = await ctx(S1, "Explain quantum chromodynamics");
    expect(d.chunks).toEqual([]);
  });
  it("refuses marks questions and questions that look like an open assignment", async () => {
    expect(await ctx(S1, "What are my marks in the test?")).toMatchObject({ ok: false, reason: "marks" });
    await sql("insert into public.assignments (course_id, title, instructions, state) values ($1, 'Poynting vector derivation', 'Derive the Poynting vector for a plane wave in a lossy medium', 'open')", [course]);
    expect(await ctx(S1, "Derive the Poynting vector for a plane wave in a lossy medium")).toMatchObject({ ok: false, reason: "open_assignment" });
    const ok = await ctx(S1, "What is a waveguide?");
    expect(ok.ok).toBe(true);
    expect(ok.open).toEqual(["Poynting vector derivation"]);
    await sql("update public.assignments set state = 'closed' where course_id = $1", [course]);
  });
  it("the teacher can switch it off, for a test period too, and a student has a daily limit", async () => {
    expect(await rpc(S1, "ask_course_settings_save", [course, false, null])).toEqual({ ok: false, error: "not_yours" });
    expect(await rpc(T, "ask_course_settings_save", [course, false, null])).toEqual({ ok: true });
    expect(await ctx(S1, "What is Gauss law?")).toMatchObject({ ok: false, reason: "off" });
    expect(((await rpc(S1, "ask_course_status", [course])) as R).available).toBe(false);
    await rpc(T, "ask_course_settings_save", [course, true, new Date(Date.now() + 3600e3).toISOString()]);
    expect(await ctx(S1, "What is Gauss law?")).toMatchObject({ ok: false, reason: "test_period" });
    await rpc(T, "ask_course_settings_save", [course, true, null]);
    await sql("update public.ask_usage set n = 20");
    expect(await ctx(S1, "What is Gauss law?")).toMatchObject({ ok: false, reason: "limit" });
    await sql("update public.ask_usage set n = 0");
  });
  it("finishing a question counts the use for the teacher, once, and the teacher sees the top questions without any student", async () => {
    const a = await ctx(S1, "Explain Gauss law flux");
    expect(await rpc(S1, "ask_finish", [a.log, "answered", 1, "groq", "m", 100, 50])).toEqual({ ok: true });
    expect(await rpc(S1, "ask_finish", [a.log, "answered", 1, "groq", "m", 100, 50])).toEqual({ ok: false });
    expect((await sql("select user_id, task, provider from public.ai_usage where task = 'ask'")).rows).toEqual([{ user_id: T, task: "ask", provider: "groq" }]);
    expect(((await rpc(T, "ai_share_check")) as R).used).toBe(1);
    const b = await ctx(S1, "Explain quantum chromodynamics");
    await rpc(S1, "ask_finish", [b.log, "not_covered", 0, "groq", "m", 10, 5]);
    expect(await rpc(S2, "ask_top_questions", [course, 7])).toEqual({ ok: false, error: "not_yours" });
    const top = (await rpc(T, "ask_top_questions", [course, 7])) as R;
    expect(top).toMatchObject({ ok: true, notCovered: 1, refused: 2 });
    expect(top.questions.map((q: R) => q.question)).toEqual(expect.arrayContaining(["Explain Gauss law flux", "Explain quantum chromodynamics"]));
    expect(JSON.stringify(top)).not.toMatch(/Stu One|s1@/);
    await expect(as(S1, "aal1", async () => sql("select * from public.ask_log"))).rejects.toThrow(/permission denied/);
  });
});
