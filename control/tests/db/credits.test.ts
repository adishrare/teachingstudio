/** Wingfold Control: AI credits and the calls Wingfold Edu makes. Runs only when TEST_DATABASE_URL is set. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip;
let db: Client;
let drop: (() => Promise<void>) | undefined;
const sql = (t: string, p: unknown[] = []) => db.query(t, p);

async function withRole<T>(role: string, user: string | null, fn: () => Promise<T>): Promise<T> {
  await sql("begin");
  try {
    await sql(`set local role ${role}`);
    await sql("select set_config('request.jwt.claim.sub', $1, true)", [user ?? ""]);
    const out = await fn();
    await sql("commit");
    return out;
  } catch (e) {
    await sql("rollback");
    throw e;
  }
}
const edu = (fn: string, args: unknown[]) =>
  withRole("service_role", null, async () => (await sql(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args)).rows[0].r);
const staff = (user: string, fn: string, args: unknown[]) =>
  withRole("authenticated", user, async () => (await sql(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args)).rows[0].r);
const planId = async (code: string) => (await sql("select id from public.plans where code = $1", [code])).rows[0].id as string;

d("Wingfold Control credits", () => {
  let owner: string, viewer: string;

  beforeAll(async () => {
    const f = await freshDatabase();
    db = f.db;
    drop = f.drop;
    owner = (await sql("insert into auth.users (email) values ('owner@wingfold.test') returning id")).rows[0].id;
    viewer = (await sql("insert into auth.users (email) values ('view@wingfold.test') returning id")).rows[0].id;
    await sql("insert into public.control_staff (user_id, email, role) values ($1, 'owner@wingfold.test', 'owner'), ($2, 'view@wingfold.test', 'viewer')", [owner, viewer]);
  });
  afterAll(async () => { await drop?.(); });

  it("keeps the Edu calls away from the app and from signed-in users", async () => {
    await expect(withRole("authenticated", owner, () => sql("select public.edu_check('a@b.com')"))).rejects.toThrow(/permission denied/);
    await expect(withRole("anon", null, () => sql("select public.edu_spend('a@b.com', 1, 'x', 'abcdefgh')"))).rejects.toThrow(/permission denied/);
  });

  it("does not know a stranger unless asked to open a Free account, and gifts credits once", async () => {
    expect(await edu("edu_check", ["new.teacher@college.test"])).toEqual({ known: false });
    const a = await edu("edu_check", ["New.Teacher@college.test", "New Teacher", true]);
    expect(a).toMatchObject({ known: true, entitled: true, plan: { code: "free_trial" }, credits: { total: 100, signup: 100, monthly: 0 } });
    const b = await edu("edu_check", ["new.teacher@college.test", null, true]);
    expect(b.credits.total).toBe(100); // the gift is not repeated
    expect((await sql("select count(*)::int n from public.customers where email = 'new.teacher@college.test'")).rows[0].n).toBe(1);
    expect((await sql("select action from public.audit_log where action = 'customer.auto_create'")).rows).toHaveLength(1);
  });

  it("lets exactly one syllabus and one question set through on the free gift", async () => {
    const e = "new.teacher@college.test";
    expect((await edu("edu_spend", [e, 30, "syllabus_ai", "req-syllabus-1"])).balance.total).toBe(70);
    expect((await edu("edu_spend", [e, 60, "questions_ai", "req-questions-1"])).balance.total).toBe(10);
    const second = await edu("edu_spend", [e, 60, "questions_ai", "req-questions-2"]);
    expect(second).toMatchObject({ ok: false, error: "insufficient" });
    expect(second.balance.total).toBe(10);
  });

  it("never charges the same request twice, and a failed action is refunded once", async () => {
    const e = "new.teacher@college.test";
    const again = await edu("edu_spend", [e, 30, "syllabus_ai", "req-syllabus-1"]);
    expect(again).toMatchObject({ ok: true, duplicate: true });
    expect(again.balance.total).toBe(10);
    await edu("edu_spend", [e, 10, "notes_ai", "req-notes-1"]);
    expect((await edu("edu_refund", [e, "req-notes-1"])).balance.total).toBe(10);
    expect((await edu("edu_refund", [e, "req-notes-1"])).balance.total).toBe(10);
  });

  it("spends the monthly allowance first, then gifts, then purchases, and the month resets without carry-over", async () => {
    const free = await edu("edu_check", ["paid@college.test", "Paid Teacher", true]);
    const cust = free.customerId as string;
    await sql("update public.subscriptions set plan_id = $1 where customer_id = $2", [await planId("basic"), cust]);
    await staff(owner, "cmd_credit_grant", [cust, 50, "purchased", "Top-up", "topup-1"]);
    expect((await edu("edu_check", ["paid@college.test"])).credits).toMatchObject({ monthly: 300, signup: 100, purchased: 50, total: 450 });
    const r = await edu("edu_spend", ["paid@college.test", 320, "questions_ai", "req-big-0001"]);
    expect(r.balance).toMatchObject({ monthly: 0, signup: 80, purchased: 50 });
    // a spend made last month no longer counts against this month's allowance
    await sql("alter table public.credit_ledger disable trigger credit_ledger_immutable");
    await sql("update public.credit_ledger set at = now() - interval '40 days' where customer_id = $1 and bucket = 'monthly' and kind = 'spend'", [cust]);
    await sql("alter table public.credit_ledger enable trigger credit_ledger_immutable");
    expect((await edu("edu_check", ["paid@college.test"])).credits.monthly).toBe(300);
  });

  it("blocks spending when the customer is suspended or has no plan", async () => {
    const c = (await sql("select id from public.customers where email = 'paid@college.test'")).rows[0].id;
    await sql("update public.customers set status = 'suspended' where id = $1", [c]);
    expect(await edu("edu_spend", ["paid@college.test", 1, "x", "req-blocked-1"])).toMatchObject({ ok: false, error: "not_entitled" });
    expect((await edu("edu_check", ["paid@college.test"])).entitled).toBe(false);
    await sql("update public.customers set status = 'active' where id = $1", [c]);
  });

  it("gives the Founding plan everything and a monthly allowance, and maps institute domains", async () => {
    const cust = (await edu("edu_check", ["susovan.mandal@heritageit.edu", "Dr Mandal", true])).customerId as string;
    await sql("update public.subscriptions set plan_id = $1 where customer_id = $2", [await planId("founding"), cust]);
    const e = await edu("edu_check", ["susovan.mandal@heritageit.edu"]);
    expect(e.plan.code).toBe("founding");
    expect(e.features.selfie_attendance).toBe(true);
    expect(e.limits.students_max).toBeNull();
    expect(e.credits.monthlyAllowance).toBe(1000);
    await sql("insert into public.customer_accounts (customer_id, email, edu_role) values ($1, 'susovan.mandal@heritageit.edu', 'teacher')", [cust]);
    const inst = (await sql("insert into public.customers (kind, name) values ('institute', 'HITK') returning id")).rows[0].id;
    await sql("insert into public.customer_domains (domain, customer_id) values ('heritageit.edu', $1)", [inst]);
    await sql("insert into public.subscriptions (customer_id, plan_id) values ($1, $2)", [inst, await planId("institute_contract")]);
    // an exact account link still wins over the domain
    expect((await edu("edu_check", ["someone.else@heritageit.edu"])).name).toBe("HITK");
    expect((await edu("edu_check", ["susovan.mandal@heritageit.edu"])).plan.code).toBe("founding");
  });

  it("keeps the ledger append-only and shows it only to staff", async () => {
    await expect(sql("delete from public.credit_ledger")).rejects.toThrow(/cannot be edited/);
    await expect(withRole("authenticated", owner, () => sql("insert into public.credit_ledger (customer_id, bucket, delta, kind) select id, 'purchased', 5, 'grant' from public.customers limit 1"))).rejects.toThrow(/permission denied/);
    expect((await withRole("authenticated", viewer, () => sql("select count(*)::int n from public.credit_ledger"))).rows[0].n).toBeGreaterThan(0);
    await expect(staff(viewer, "cmd_credit_grant", [(await sql("select id from public.customers limit 1")).rows[0].id, 5, "purchased", "x", null])).rejects.toThrow(/not allowed/);
  });

  it("shows credits offered and used by kind of user, to staff only", async () => {
    const t = await edu("edu_check", ["ov.teacher@college.test", "Ov Teacher", true]);
    expect(t.known).toBe(true);
    await edu("edu_spend", ["ov.teacher@college.test", 30, "syllabus_ai", "req-ov-1"]);
    const ov = await staff(viewer, "cmd_credit_overview", []);
    const g = Object.fromEntries(ov.groups.map((x: { group: string }) => [x.group, x]));
    expect(Object.keys(g)).toEqual(["teachers", "students", "promoted", "institutes", "other"]);
    const all = ov.groups.reduce((a: number, x: { used: number }) => a + x.used, 0);
    expect(all).toBeGreaterThanOrEqual(30);
    for (const x of ov.groups) expect(x.left).toBe(Math.max(0, x.offered - x.used));
    const u = await staff(viewer, "cmd_credit_usage", [null, 50]);
    expect(u.actions.find((a: { action: string }) => a.action === "syllabus_ai").credits).toBeGreaterThanOrEqual(30);
    expect(u.recent[0]).toHaveProperty("email");
    await expect(withRole("anon", null, () => sql("select public.cmd_credit_overview()"))).rejects.toThrow(/permission denied/);
    const stranger = (await sql("insert into auth.users (email) values ('x@nowhere.test') returning id")).rows[0].id;
    await expect(staff(stranger, "cmd_credit_overview", [])).rejects.toThrow();
  });

  it("gives a signed-in person only their own credits, and only through the Edu service call", async () => {
    await edu("edu_check", ["mine@college.test", "Mine", true]);
    await edu("edu_spend", ["mine@college.test", 30, "syllabus_ai", "req-mine-1"]);
    const r = await edu("edu_my_credits", ["Mine@college.test", 10]);
    expect(r).toMatchObject({ known: true, usedThisMonth: 30, balance: { total: 70 } });
    expect(r.actions).toEqual([{ action: "syllabus_ai", credits: 30, times: 1 }]);
    expect(r.recent.map((x: { kind: string }) => x.kind)).toContain("spend");
    expect(await edu("edu_my_credits", ["nobody@nowhere.test", 10])).toEqual({ known: false });
    await expect(withRole("authenticated", owner, () => sql("select public.edu_my_credits('mine@college.test')"))).rejects.toThrow(/permission denied/);
  });
});
