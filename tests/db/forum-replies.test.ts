/**
 * Migration 073: replies to a student's own forum posts.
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

d("My forum replies (migration 073)", () => {
  let T: string, S1: string, S2: string, S3: string, course: string;
  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db; dropDb = fresh.drop;
    await sql("create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null)");
    await sql("insert into public.role_grants (email, role) values ('t@i.edu', 'teacher')");
    T = await signUp("t@i.edu", "Dr T"); S1 = await signUp("s1@i.edu", "S1"); S2 = await signUp("s2@i.edu", "S2"); S3 = await signUp("s3@i.edu", "S3");
    const ay = (await sql("insert into public.academic_years (teacher_id, label) values ($1, '2026-2027') returning id", [T])).rows[0].id;
    const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, $2, 'Odd', '2026-07-15') returning id", [ay, T])).rows[0].id;
    course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, $2, 'EM', 'EC501', 5, 3) returning id", [sem, T])).rows[0].id;
    const post = (await sql("insert into public.forum_posts (channel, scope, course_id, author_id, author_name, author_role, title, anonymous) values ('COURSE', 'COURSE_ALL', $1, $2, 'S1', 'student', 'Gauss law doubt', true) returning id", [course, S1])).rows[0].id;
    await sql("insert into public.forum_replies (post_id, author_id, author_name, author_role, content) values ($1, $2, 'Dr T', 'teacher', 'See slide 4'), ($1, $3, 'S2', 'student', 'Same here'), ($1, $4, 'S1', 'student', 'thanks')", [post, T, S2, S1]);
    await sql("insert into public.forum_replies (post_id, author_id, author_name, author_role, content, created_at) values ($1, $2, 'Dr T', 'teacher', 'old', now() - interval '20 days')", [post, T]);
  });
  afterAll(async () => { await db?.end(); await dropDb?.(); });
  it("lists others' recent replies to my posts, with the role only and never a name", async () => {
    const r = (await rpc(S1, "my_forum_replies")) as R[];
    expect(r).toHaveLength(2);
    expect(r.map((x) => x.by).sort()).toEqual(["student", "teacher"]);
    expect(JSON.stringify(r)).not.toMatch(/Dr T|S2/);
    expect(r[0]).toMatchObject({ code: "EC501", title: "Gauss law doubt" });
  });
  it("shows nothing to someone who did not write the post", async () => {
    expect(await rpc(S3, "my_forum_replies")).toEqual([]);
  });
});
