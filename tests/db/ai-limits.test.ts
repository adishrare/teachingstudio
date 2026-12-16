/**
 * Migration 068: AI allowance, free-limit dashboard and faculty forum administration (IA-7, IA-8, IA-11).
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

d("AI allowance, free limits and faculty forum (migration 068)", () => {
  let IA: string, HOD: string, T: string;
  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db; dropDb = fresh.drop;
    await sql("create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null)");
    await sql("insert into public.role_grants (email, role) select e, 'teacher' from unnest(array['ia@i.edu','hod@i.edu','t@i.edu']) e");
    IA = await signUp("ia@i.edu", "Inst Admin"); HOD = await signUp("hod@i.edu", "Dr HoD"); T = await signUp("t@i.edu", "Dr Teacher");
    await sql("update public.profiles set department = 'ECE' where id in ($1, $2, $3)", [IA, HOD, T]);
    await sql("select public.adm_provision('ia@i.edu', 'institute_admin')");
    await sql("select public.adm_provision('hod@i.edu', 'dept_admin', 'ECE')");
    for (let i = 0; i < 3; i++) await sql("insert into public.ai_usage (user_id, task, provider) values ($1, 'notes', 'groq')", [T]);
    await sql("insert into public.ai_usage (user_id, task, provider) values ($1, 'notes', 'cache'), ($1, 'questions', 'gemini')", [T]);
  });
  afterAll(async () => { await db?.end(); await dropDb?.(); });

  it("is for the institute admin with a two-step session", async () => {
    expect(await rpc(HOD, "adm_ai_overview")).toEqual({ denied: "not_admin" });
    expect(await rpc(IA, "adm_free_limits", [], "aal1")).toEqual({ denied: "two_step" });
    expect(await rpc(HOD, "adm_forum_faculty")).toEqual({ denied: "not_admin" });
    await expect(as(IA, "aal2", async () => sql("select * from public.free_limits"))).rejects.toThrow(/permission denied/);
  });
  it("counts each teacher's calls today without cache hits, and flags the ones over the share", async () => {
    let o = (await rpc(IA, "adm_ai_overview")) as R;
    expect(o.share).toBe(40);
    expect(o.teachers).toEqual([expect.objectContaining({ name: "Dr Teacher", today: 4, over: false })]);
    expect(o.providersToday).toMatchObject({ groq: 3, gemini: 1, cache: 1 });
    expect(await rpc(HOD, "adm_ai_allowance_save", [3])).toEqual({ denied: "not_admin" });
    expect(await rpc(IA, "adm_ai_allowance_save", [0])).toEqual({ ok: false, error: "range" });
    expect(await rpc(IA, "adm_ai_allowance_save", [4])).toEqual({ ok: true });
    o = (await rpc(IA, "adm_ai_overview")) as R;
    expect(o.teachers[0].over).toBe(true);
    expect(await rpc(T, "ai_share_check")).toEqual({ share: 4, used: 4, allowed: false });
    await rpc(IA, "adm_ai_allowance_save", [40]);
    expect(await rpc(T, "ai_share_check")).toEqual({ share: 40, used: 4, allowed: true });
  });
  it("reads database size and AI calls automatically and keeps hand-entered values", async () => {
    const f = (await rpc(IA, "adm_free_limits")) as R;
    const by = Object.fromEntries(f.items.map((i: R) => [i.service, i]));
    expect(by.supabase_db.used).toBeGreaterThan(0);
    expect(by.supabase_db.limit).toBe(500);
    expect(by.groq_calls.used).toBe(3);
    expect(by.gemini_calls.used).toBe(1);
    expect(await rpc(IA, "adm_free_limit_save", ["groq_calls", 14000, 99])).toEqual({ ok: true });
    expect(await rpc(IA, "adm_free_limit_save", ["realtime", 200, 150])).toEqual({ ok: true });
    expect(await rpc(IA, "adm_free_limit_save", ["nope", 1, 1])).toEqual({ ok: false, error: "unknown" });
    expect(await rpc(IA, "adm_free_limit_save", ["realtime", -1, 1])).toEqual({ ok: false, error: "range" });
    const g = (await rpc(IA, "adm_free_limits")) as R;
    const by2 = Object.fromEntries(g.items.map((i: R) => [i.service, i]));
    expect(by2.groq_calls).toMatchObject({ limit: 14000, used: 3 });
    expect(by2.realtime).toMatchObject({ limit: 200, used: 150 });
  });
  it("lists only broadcast faculty posts and lets the institute admin pin, lock and delete them", async () => {
    const mk = async (scope: string, title: string) => (await sql("insert into public.forum_posts (channel, scope, author_id, author_name, author_role, title) values ('FACULTY', $1, $2, 'Dr Teacher', 'teacher', $3) returning id", [scope, T, title])).rows[0].id;
    const a = await mk("BROADCAST_FACULTY", "Exam duty list");
    await mk("PRIVATE_ADMIN", "Private note");
    const l = (await rpc(IA, "adm_forum_faculty")) as R;
    expect(l.posts.map((p: R) => p.title)).toEqual(["Exam duty list"]);
    expect(await rpc(IA, "adm_forum_faculty_act", [a, "pin"])).toEqual({ ok: true });
    expect(await rpc(IA, "adm_forum_faculty_act", [a, "lock"])).toEqual({ ok: true });
    expect(((await rpc(IA, "adm_forum_faculty")) as R).posts[0]).toMatchObject({ pinned: true, locked: true });
    expect(await rpc(IA, "adm_forum_faculty_act", [a, "bogus"])).toEqual({ ok: false, error: "action" });
    expect(await rpc(IA, "adm_forum_faculty_act", [a, "delete"])).toEqual({ ok: true });
    expect(((await rpc(IA, "adm_forum_faculty")) as R).posts).toEqual([]);
    expect((await sql("select count(*)::int as n from public.forum_deletions where excerpt = 'Exam duty list'")).rows[0].n).toBe(1);
  });
});
