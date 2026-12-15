/** Migration 055: institute profile, programmes and their POs/PSOs. Runs only when TEST_DATABASE_URL is set. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip;
let db: Client;
let dropDb: (() => Promise<void>) | undefined;
const sql = (text: string, params: unknown[] = []) => db.query(text, params);
async function rpc(user: string, fn: string, args: unknown[] = [], aal = "aal2") {
  await sql("begin");
  try {
    await sql("set local role authenticated");
    await sql("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)", [user, JSON.stringify({ sub: user, aal })]);
    const r = (await sql(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args)).rows[0].r;
    await sql("commit");
    return r;
  } catch (e) {
    await sql("rollback");
    throw e;
  }
}
const signUp = async (email: string) => (await sql("insert into auth.users (email, raw_user_meta_data) values ($1, '{}') returning id", [email])).rows[0].id as string;
const PNG = "data:image/png;base64,iVBORw0KGgo=";

d("Institute structure (migration 055)", () => {
  let IA: string, HOD: string, T: string;
  beforeAll(async () => {
    const f = await freshDatabase();
    db = f.db;
    dropDb = f.drop;
    await sql("create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null)");
    IA = await signUp("ia@i.edu"); HOD = await signUp("hod@i.edu"); T = await signUp("t@i.edu");
    await sql("update public.profiles set department = 'ECE' where id in ($1, $2)", [HOD, T]);
    await sql("select public.adm_provision('ia@i.edu', 'institute_admin')");
    await sql("select public.adm_provision('hod@i.edu', 'dept_admin', 'ECE')");
  });
  afterAll(async () => {
    await db?.end();
    await dropDb?.();
  });

  it("only the institute admin saves the institute profile; everyone signed in reads it", async () => {
    const args = ["Heritage Institute of Technology", "HITK", "Kolkata", PNG, "MAKAUT", "MAKAUT", "Kolkata", ["R20", "R22"], false];
    expect(await rpc(HOD, "adm_institute_save", args)).toMatchObject({ denied: expect.any(String) });
    expect(await rpc(IA, "adm_institute_save", [...args.slice(0, 3), "data:text/html;base64,xx", ...args.slice(4)])).toMatchObject({ ok: false, error: "logo" });
    expect(await rpc(IA, "adm_institute_save", args)).toEqual({ ok: true });
    const i = (await rpc(T, "institute_get", [], "aal1")) as { name: string; university_short: string; regulation_codes: string[]; autonomous: boolean };
    expect(i).toMatchObject({ name: "Heritage Institute of Technology", university_short: "MAKAUT", regulation_codes: ["R20", "R22"], autonomous: false });
  });

  it("programmes and outcomes: the institute admin writes; a head of department reads only their own department", async () => {
    expect(await rpc(HOD, "adm_programme_save", [null, "ECE", "B.Tech ECE", "BTECE", "UG", "R22"])).toMatchObject({ denied: expect.any(String) });
    const a = (await rpc(IA, "adm_programme_save", [null, "ECE", "B.Tech Electronics and Communication", "BTECE", "UG", "R22"])) as { ok: boolean; id: string };
    expect(a.ok).toBe(true);
    const b = (await rpc(IA, "adm_programme_save", [null, "CSE", "B.Tech Computer Science", "BTCSE", "UG", "R22"])) as { id: string };
    expect(await rpc(IA, "adm_programme_save", [null, "ECE", "Another", "btece", "UG", ""])).toMatchObject({ ok: false, error: "duplicate" });
    expect(await rpc(IA, "adm_programme_save", [null, "ECE", "Bad level", "X1", "Nope", ""])).toMatchObject({ ok: false, error: "range" });
    const outcomes = JSON.stringify([{ code: "po1", statement: "Engineering knowledge" }, { code: "PO2", statement: "Problem analysis" }, { code: "PSO1", statement: "Design communication systems" }]);
    expect(await rpc(HOD, "adm_outcomes_save", [a.id, outcomes])).toMatchObject({ denied: expect.any(String) });
    expect(await rpc(IA, "adm_outcomes_save", [a.id, outcomes])).toEqual({ ok: true, count: 3 });
    expect(await rpc(IA, "adm_outcomes_save", [a.id, JSON.stringify([{ code: "PO1", statement: "" }])])).toMatchObject({ ok: false, error: "range" });
    expect(await rpc(IA, "adm_outcomes_save", [a.id, JSON.stringify([{ code: "PO1", statement: "a" }, { code: "PO1", statement: "b" }])])).toMatchObject({ ok: false, error: "range" });
    // a failed replace keeps nothing half-done: the earlier call's rows were rolled back with its own error? check the current state
    const mine = (await rpc(HOD, "adm_structure", ["ECE"])) as { programmes: { code: string; outcomes: { code: string }[] }[] };
    expect(mine.programmes.map((p) => p.code)).toEqual(["BTECE"]);
    expect(mine.programmes[0]!.outcomes.map((o) => o.code)).toEqual(["PO1", "PO2", "PSO1"]);   // the failed saves changed nothing
    expect(await rpc(HOD, "adm_structure", ["CSE"])).toMatchObject({ denied: "department" });
    const all = (await rpc(IA, "adm_structure", [null])) as { programmes: { code: string }[] };
    expect(all.programmes.map((p) => p.code)).toEqual(["BTCSE", "BTECE"]);
    expect(await rpc(HOD, "adm_programme_delete", [b.id])).toMatchObject({ denied: expect.any(String) });
    expect(await rpc(IA, "adm_programme_delete", [b.id])).toEqual({ ok: true });
  });

  it("clients cannot read the tables directly", async () => {
    await sql("begin");
    await sql("set local role authenticated");
    await expect(sql("select * from public.programmes")).rejects.toThrow(/permission denied/);
    await sql("rollback");
  });
});
