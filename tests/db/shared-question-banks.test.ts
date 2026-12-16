/**
 * Migration 071: shared question banks (QB-1 to QB-5).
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

d("Shared question banks (migration 071)", () => {
  let T1: string, T2: string, S1: string, c1: string, co1: string, ids: string[] = [], shared: R[] = [];
  const mk = async (u: string, code: string) => {
    const ay = (await sql("insert into public.academic_years (teacher_id, label) values ($1, '2026-2027') returning id", [u])).rows[0].id;
    const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, $2, 'Odd', '2026-07-15') returning id", [ay, u])).rows[0].id;
    const c = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, $2, 'Electromagnetics', $3, 5, 3) returning id", [sem, u, code])).rows[0].id;
    const co = (await sql("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO1', 'Apply Gauss law', 3) returning id", [c])).rows[0].id;
    return { c, co };
  };
  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db; dropDb = fresh.drop;
    await sql("create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null)");
    await sql("insert into public.role_grants (email, role) values ('t1@i.edu', 'teacher'), ('t2@i.edu', 'teacher')");
    T1 = await signUp("t1@i.edu", "Dr One"); T2 = await signUp("t2@i.edu", "Dr Two"); S1 = await signUp("s1@i.edu", "Stu");
    await sql("update public.profiles set role = 'student' where id = $1", [S1]);
    const a = await mk(T1, "EC501"); c1 = a.c; co1 = a.co;
    for (const [i, st] of ["approved", "approved", "draft"].entries())
      ids.push((await sql("insert into public.questions (course_id, co_id, text, options, correct_index, explanation, bloom_level, band, verb, time_sec, status) values ($1, $2, $3, '[\"a\",\"b\",\"c\",\"d\"]'::jsonb, 1, 'why', 3, 'IOCQ', 'apply', 30, $4) returning id", [c1, co1, `Question number ${i}`, st])).rows[0].id);
  });
  afterAll(async () => { await db?.end(); await dropDb?.(); });

  it("publishes only approved questions of the teacher's own courses, and not twice", async () => {
    expect(await rpc(S1, "qb_publish", [ids, "institute", false, "own", ""])).toEqual({ ok: false, error: "not_allowed" });
    expect(await rpc(T2, "qb_publish", [ids, "institute", false, "own", ""])).toEqual({ ok: true, published: 0, alreadyShared: 0 });
    expect(await rpc(T1, "qb_publish", [ids, "institute", false, "own", ""])).toEqual({ ok: true, published: 2, alreadyShared: 0 });
    expect(await rpc(T1, "qb_publish", [ids, "institute", false, "own", ""])).toEqual({ ok: true, published: 0, alreadyShared: 2 });
    expect(await rpc(T1, "qb_publish", [ids, "bogus", false, "own", ""])).toEqual({ ok: false, error: "invalid" });
  });
  it("others can search by subject, topic words and Bloom's level, and see the author's name", async () => {
    const r = (await rpc(T2, "qb_search", ["", "ec501", null, "", false])) as R;
    expect(r.items).toHaveLength(2);
    expect(r.items[0]).toMatchObject({ courseCode: "EC501", author: "Dr One", imports: 0, mine: false, anonymous: false, bloom: 3 });
    expect(((await rpc(T2, "qb_search", ["number 1", "", null, "", false])) as R).items).toHaveLength(1);
    expect(((await rpc(T2, "qb_search", ["", "", 5, "", false])) as R).items).toHaveLength(0);
    expect(await rpc(S1, "qb_search", ["", "", null, "", false])).toEqual({ ok: false });
    shared = r.items;
  });
  it("counts an import once per other teacher, never the author's own", async () => {
    const i = (await rpc(T2, "qb_import", [shared[0]!.id])) as R;
    expect(i).toMatchObject({ ok: true, correctIndex: 1, sourceRef: "Shared bank" });
    await rpc(T2, "qb_import", [shared[0]!.id]);
    await rpc(T1, "qb_import", [shared[0]!.id]);
    const r = (await rpc(T1, "qb_search", ["", "", null, "", false])) as R;
    expect(r.items.find((x: R) => x.id === shared[0]!.id)).toMatchObject({ imports: 1 });
  });
  it("anonymous questions hide the author, and previous-paper questions are labelled and never attributed", async () => {
    await sql("update public.questions set text = text || ' anon' where id = $1", [ids[0]]);
    await rpc(T1, "qb_publish", [[ids[0]], "all", true, "own", ""]);
    await sql("update public.questions set text = text || ' paper' where id = $1", [ids[1]]);
    expect(await rpc(T1, "qb_publish", [[ids[1]], "all", false, "previous_paper", ""])).toEqual({ ok: false, error: "paper_ref" });
    await rpc(T1, "qb_publish", [[ids[1]], "all", false, "previous_paper", "MAKAUT 2024 EC501"]);
    const r = (await rpc(T2, "qb_search", ["", "", null, "all", false])) as R;
    expect(r.items).toHaveLength(2);
    const anon = r.items.find((x: R) => /anon/.test(x.text)), paper = r.items.find((x: R) => /paper/.test(x.text));
    expect(anon).toMatchObject({ author: null, anonymous: true, origin: "own" });
    expect(paper).toMatchObject({ author: null, origin: "previous_paper", paperRef: "MAKAUT 2024 EC501" });
    expect(((await rpc(T2, "qb_import", [paper.id])) as R).sourceRef).toBe("Previous paper: MAKAUT 2024 EC501");
  });
  it("the institute bank is hidden from teachers outside the allowed email domains", async () => {
    await sql("update public.app_settings set value = '[\"other.edu\"]'::jsonb where key = 'allowed_email_domains'");
    const r = (await rpc(T2, "qb_search", ["", "", null, "", false])) as R;
    expect(r.member).toBe(false);
    expect(r.items.every((x: R) => x.scope === "all")).toBe(true);
    expect(await rpc(T2, "qb_import", [shared[0]!.id])).toEqual({ ok: false, error: "gone" });
    await sql("update public.app_settings set value = '[]'::jsonb where key = 'allowed_email_domains'");
  });
  it("the author can withdraw a question; it disappears for others but stays in the author's own list", async () => {
    expect(await rpc(T2, "qb_withdraw", [shared[0]!.id])).toEqual({ ok: false });
    expect(await rpc(T1, "qb_withdraw", [shared[0]!.id])).toEqual({ ok: true });
    expect(((await rpc(T2, "qb_search", ["", "", null, "", false])) as R).items.find((x: R) => x.id === shared[0]!.id)).toBeUndefined();
    expect(await rpc(T2, "qb_import", [shared[0]!.id])).toEqual({ ok: false, error: "gone" });
    expect(((await rpc(T1, "qb_search", ["", "", null, "", true])) as R).items.find((x: R) => x.id === shared[0]!.id)).toMatchObject({ withdrawn: true, mine: true });
  });
  it("tables are closed to direct access", async () => {
    await expect(as(T2, "aal1", async () => sql("select * from public.shared_questions"))).rejects.toThrow(/permission denied/);
  });
});
