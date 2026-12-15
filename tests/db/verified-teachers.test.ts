/** Migration 053: verified teachers and automatic deletion of old face numbers. Runs only when TEST_DATABASE_URL is set. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip;
let db: Client;
let dropDb: (() => Promise<void>) | undefined;
const sql = (text: string, params: unknown[] = []) => db.query(text, params);
async function as<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  await sql("begin");
  try {
    await sql("set local role authenticated");
    await sql("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)", [userId, JSON.stringify({ sub: userId, aal: "aal2" })]);
    const out = await fn();
    await sql("commit");
    return out;
  } catch (e) {
    await sql("rollback");
    throw e;
  }
}
const rpc = (user: string, fn: string, args: unknown[] = []) => as(user, async () => (await sql(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args)).rows[0].r);
const signUp = async (email: string) => (await sql("insert into auth.users (email, raw_user_meta_data) values ($1, '{}')", [email]).then(() => sql("select id from auth.users where email = $1", [email]))).rows[0].id as string;

d("Verified teachers and face retention (migration 053)", () => {
  let IA: string, outsider: string, insider: string;
  beforeAll(async () => {
    const f = await freshDatabase();
    db = f.db;
    dropDb = f.drop;
    await sql("create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null)");
    await sql("update public.app_settings set value = '[\"college.edu\"]'::jsonb where key = 'allowed_email_domains'");
    await sql("update public.app_settings set value = 'true'::jsonb where key = 'open_teacher_signup'");
    await sql("insert into public.role_grants (email, role) values ('ia@college.edu', 'teacher')");
    IA = await signUp("ia@college.edu");
    await sql("select public.adm_provision('ia@college.edu', 'institute_admin')");
    insider = await signUp("sara@college.edu");
    outsider = await signUp("omar@elsewhere.org");
    for (const [u, n, i] of [[insider, "Sara", "College"], [outsider, "Omar", "Elsewhere University"]] as const) {
      await as(u, () => sql("select public.register_as_teacher($1, $2, 'India')", [n, i]));
    }
  });
  afterAll(async () => {
    await db?.end();
    await dropDb?.();
  });
  afterAll(() => undefined);

  it("an institute email is verified at registration; another address is not", async () => {
    const rows = (await sql("select p.email, t.verified_at from public.teacher_registrations t join public.profiles p on p.id = t.user_id")).rows;
    expect(rows.find((r) => r.email === "sara@college.edu")!.verified_at).not.toBeNull();
    expect(rows.find((r) => r.email === "omar@elsewhere.org")!.verified_at).toBeNull();
  });

  it("only the institute admin lists self-registered teachers and verifies by hand", async () => {
    expect(await rpc(outsider, "adm_self_registered")).toMatchObject({ denied: expect.any(String) });
    const list = (await rpc(IA, "adm_self_registered")) as { id: string; email: string; verifiedAt: string | null }[];
    expect(list.map((x) => x.email)).toEqual(["omar@elsewhere.org", "sara@college.edu"]);   // unverified first
    expect(await rpc(outsider, "adm_verify_teacher", [outsider, true])).toMatchObject({ denied: expect.any(String) });
    expect(await rpc(IA, "adm_verify_teacher", [outsider, true])).toEqual({ ok: true });
    expect(((await rpc(IA, "adm_self_registered")) as { verifiedAt: string | null }[]).every((x) => x.verifiedAt)).toBe(true);
    expect(await rpc(IA, "adm_verify_teacher", [outsider, false])).toEqual({ ok: true });
    expect(await rpc(IA, "adm_verify_teacher", [IA, true])).toMatchObject({ ok: false, error: "unknown" });
    expect((await sql("select count(*)::int n from public.admin_audit_log where action = 'verify_teacher'")).rows[0].n).toBe(2);
  });

  it("face numbers older than the retention period are deleted, newer ones stay", async () => {
    const face = Array.from({ length: 128 }, (_, i) => Math.sin(i) * 0.2);
    await sql("insert into public.face_enrolments (user_id, embedding, model, status, enrolled_at) values ($1, $2, 'm', 'approved', now() - interval '400 days'), ($3, $2, 'm', 'approved', now() - interval '10 days')", [insider, face, outsider]);
    expect((await sql("select public.face_purge_expired() n")).rows[0].n).toBe(1);
    expect((await sql("select user_id from public.face_enrolments")).rows.map((r) => r.user_id)).toEqual([outsider]);
    await sql("update public.app_settings set value = '30'::jsonb where key = 'face_retention_days'");
    await sql("update public.face_enrolments set enrolled_at = now() - interval '31 days'");
    expect((await sql("select public.face_purge_expired() n")).rows[0].n).toBe(1);
  });
});
