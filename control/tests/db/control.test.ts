/** Wingfold Control: roles, commands, entitlements, ledger rules. Runs only when TEST_DATABASE_URL is set. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip;
let db: Client;
let drop: (() => Promise<void>) | undefined;
const sql = (t: string, p: unknown[] = []) => db.query(t, p);

async function as<T>(user: string | null, fn: () => Promise<T>): Promise<T> {
  await sql("begin");
  try {
    await sql("set local role authenticated");
    await sql("select set_config('request.jwt.claim.sub', $1, true)", [user ?? ""]);
    const out = await fn();
    await sql("commit");
    return out;
  } catch (e) {
    await sql("rollback");
    throw e;
  }
}
const call = (user: string | null, fn: string, args: unknown[] = []) =>
  as(user, async () => (await sql(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args)).rows[0].r);
const signUp = async (email: string) => (await sql("insert into auth.users (email) values ($1) returning id", [email])).rows[0].id as string;
const planId = async (code: string) => (await sql("select id from public.plans where code = $1", [code])).rows[0].id as string;

const person = (id: string | null, name: string, email: string, status: string | null = null) => [id, "person", name, email, null, "Kolkata", "India", "", status];
const INST = (name: string) => [null, "institute", name, "office@heritage.test", null, "Kolkata", "India", "", null];

d("Wingfold Control", () => {
  let owner: string, dev: string, fin: string, sup: string, view: string, stranger: string;

  beforeAll(async () => {
    const f = await freshDatabase();
    db = f.db;
    drop = f.drop;
    owner = await signUp("owner@wingfold.test");
    dev = await signUp("dev@wingfold.test");
    fin = await signUp("fin@wingfold.test");
    sup = await signUp("sup@wingfold.test");
    view = await signUp("view@wingfold.test");
    stranger = await signUp("nobody@example.com");
    for (const [u, e, r] of [[owner, "owner@wingfold.test", "owner"], [dev, "dev@wingfold.test", "developer"], [fin, "fin@wingfold.test", "finance"], [sup, "sup@wingfold.test", "support"], [view, "view@wingfold.test", "viewer"]])
      await sql("insert into public.control_staff (user_id, email, role) values ($1, $2, $3)", [u, e, r]);
  });
  afterAll(async () => { await drop?.(); });

  it("lets staff read but not write tables, and shows nothing to outsiders", async () => {
    expect((await as(view, () => sql("select count(*)::int n from public.plans"))).rows[0].n).toBe(6);
    expect((await as(stranger, () => sql("select count(*)::int n from public.plans"))).rows[0].n).toBe(0);
    await expect(as(owner, () => sql("insert into public.customers (kind, name) values ('person', 'x')"))).rejects.toThrow(/permission denied/);
    await expect(as(owner, () => sql("update public.plans set name = 'x'"))).rejects.toThrow(/permission denied/);
    await expect(call(stranger, "dashboard_stats")).rejects.toThrow(/staff account/);
  });

  it("checks the role on every command", async () => {
    await expect(call(view, "cmd_customer_save", person(null, "A", "a@x.com"))).rejects.toThrow(/not allowed/);
    await expect(call(fin, "cmd_customer_save", person(null, "A", "a@x.com"))).rejects.toThrow(/not allowed/);
    expect(await call(sup, "cmd_customer_save", person(null, "Asha Rao", "asha@x.com"))).toMatchObject({ ok: true });
    await expect(call(sup, "cmd_plan_save", [null, "x", "X", "", "any", "free", 0, "INR", 0, {}, {}, null, true, true])).rejects.toThrow(/not allowed/);
    await expect(call(dev, "cmd_payment_record", ["00000000-0000-0000-0000-000000000000", null, "manual", null, 100, "INR", 0, 0, "succeeded", null, null, null, null, "", null])).rejects.toThrow(/not allowed/);
  });

  it("keeps one person customer per email and only the owner or a developer can suspend", async () => {
    const id = (await sql("select id from public.customers where email = 'asha@x.com'")).rows[0].id;
    await expect(call(dev, "cmd_customer_save", person(null, "Asha again", "asha@x.com"))).rejects.toThrow(/already exists/);
    await expect(call(sup, "cmd_customer_save", person(id, "Asha Rao", "asha@x.com", "suspended"))).rejects.toThrow(/Only the owner or a developer/);
    expect(await call(dev, "cmd_customer_save", person(id, "Asha Rao", "asha@x.com", "suspended"))).toMatchObject({ ok: true });
    await call(dev, "cmd_customer_save", person(id, "Asha Rao", "asha@x.com", "active"));
  });

  it("validates plan limits and features against the catalogue", async () => {
    const mk = (limits: object, features: object) => [null, "test_plan", "Test", "", "person", "monthly", 9900, "INR", 0, limits, features, null, false, true];
    await expect(call(dev, "cmd_plan_save", mk({ nonsense: 1 }, {}))).rejects.toThrow(/Unknown limit/);
    await expect(call(dev, "cmd_plan_save", mk({ students_max: -5 }, {}))).rejects.toThrow(/0 or more/);
    await expect(call(dev, "cmd_plan_save", mk({}, { selfie_attendance: "yes" }))).rejects.toThrow(/on or off/);
    expect(await call(dev, "cmd_plan_save", mk({ students_max: 50, ai_generations_month: null }, { selfie_attendance: true }))).toMatchObject({ ok: true });
  });

  it("works out what a customer may use: plan, overrides, dates, grace, suspension, domains", async () => {
    const pro = await planId("pro");
    await call(dev, "cmd_plan_save", [pro, "pro", "Pro", "", "person", "monthly", 49900, "INR", 0, { students_max: 100, storage_gb: 5 }, { selfie_attendance: true, collaborations: false }, null, false, true]);
    const cid = (await sql("select id from public.customers where email = 'asha@x.com'")).rows[0].id;
    const sub = (a: object) => [null, cid, pro, "active", "play_store", a["starts" as never], a["ends" as never], 7, a["lim" as never] ?? {}, a["feat" as never] ?? {}, null, false, "token-1", ""];
    const today = new Date();
    const day = (n: number) => new Date(today.getTime() + n * 864e5).toISOString().slice(0, 10);

    // none yet
    expect(await call(owner, "customer_entitlements", [cid])).toMatchObject({ entitled: false, status: "none" });

    const created = await call(fin, "cmd_subscription_save", sub({ starts: day(-5), ends: day(25), lim: { students_max: 150 }, feat: { collaborations: true } }));
    const e1 = await call(view, "customer_entitlements", [cid]);
    expect(e1).toMatchObject({ entitled: true, status: "active", plan: { code: "pro" }, limits: { students_max: 150, storage_gb: 5 }, features: { selfie_attendance: true, collaborations: true } });

    // ended 3 days ago, 7 days of grace: still entitled, marked grace
    await call(fin, "cmd_subscription_save", [created.id, cid, pro, "active", "play_store", day(-40), day(-3), 7, {}, {}, null, false, "token-1", ""]);
    expect(await call(view, "customer_entitlements", [cid])).toMatchObject({ entitled: true, status: "grace" });
    // ended 10 days ago: expired, and there is no permanent Free plan any more, so the customer has no plan until they subscribe
    await call(fin, "cmd_subscription_save", [created.id, cid, pro, "active", "play_store", day(-40), day(-10), 7, {}, {}, null, false, "token-1", ""]);
    expect(await call(view, "customer_entitlements", [cid])).toMatchObject({ entitled: false, status: "none" });
    // renewed, but customer suspended: nothing allowed
    await call(fin, "cmd_subscription_save", [created.id, cid, pro, "active", "play_store", day(-1), day(30), 7, {}, {}, null, false, "token-1", ""]);
    await call(dev, "cmd_customer_save", person(cid, "Asha Rao", "asha@x.com", "suspended"));
    expect(await call(view, "customer_entitlements", [cid])).toMatchObject({ entitled: false, status: "suspended" });
    await call(dev, "cmd_customer_save", person(cid, "Asha Rao", "asha@x.com", "active"));
    expect(await call(view, "entitlements_for_email", ["Asha@X.com"])).toMatchObject({ entitled: true });

    // institute: contract, domain ownership, one account linked to a different customer
    const inst = (await call(sup, "cmd_customer_save", INST("Heritage Institute"))).id;
    const ic = await planId("institute_contract");
    await call(fin, "cmd_subscription_save", [null, inst, ic, "active", "contract", day(-1), day(365), 30, { students_max: 2000 }, { department_admin_console: true }, "HITK-2026-01", false, null, ""]);
    await expect(call(sup, "cmd_domain_set", [inst, "heritage.test", true])).rejects.toThrow(/not allowed/);
    await call(dev, "cmd_domain_set", [inst, "heritage.test", true]);
    expect(await call(view, "entitlements_for_email", ["any.teacher@heritage.test"])).toMatchObject({ name: "Heritage Institute", entitled: true, limits: { students_max: 2000 } });
    await expect(call(dev, "cmd_domain_set", [cid, "x.test", true])).rejects.toThrow(/Only an institute/);
    expect(await call(view, "entitlements_for_email", ["stranger@elsewhere.test"])).toBeNull();
    await call(sup, "cmd_account_link", [cid, "asha.work@heritage.test", "teacher", "personal Pro"]);
    expect(await call(view, "entitlements_for_email", ["asha.work@heritage.test"])).toMatchObject({ name: "Asha Rao" });
  });

  it("has no permanent Free plan, and only Founding and Promoted can be given by hand", async () => {
    expect((await sql("select count(*)::int as n from public.plans where code = 'free'")).rows[0].n).toBe(0);
    const cid = (await sql("select id from public.customers where email = 'asha@x.com'")).rows[0].id;
    const args = (plan: string, status: string, channel: string) => [null, cid, plan, status, channel, null, null, 7, {}, {}, null, false, null, ""];
    const basic = await planId("basic"), promoted = await planId("promoted"), founding = await planId("founding"), trialPlan = await planId("free_trial");
    await expect(call(fin, "cmd_subscription_save", args(basic, "active", "manual"))).rejects.toThrow(/Only the Founding and Promoted/);
    await expect(call(fin, "cmd_subscription_save", args(trialPlan, "active", "manual"))).rejects.toThrow(/Only the Founding and Promoted/);
    expect(await call(fin, "cmd_subscription_save", args(basic, "active", "razorpay"))).toMatchObject({ ok: true });
    expect(await call(fin, "cmd_subscription_save", args(basic, "trial", "manual"))).toMatchObject({ ok: true });
    expect(await call(fin, "cmd_subscription_save", args(promoted, "active", "manual"))).toMatchObject({ ok: true });
    expect(await call(fin, "cmd_subscription_save", args(founding, "active", "manual"))).toMatchObject({ ok: true });
  });

  it("opens a real 30-day trial on a teacher's first sign-in", async () => {
    const r = await sql("select public.edu_check('new.teacher@x.com', 'New Teacher', true) as r");
    expect(r.rows[0].r).toMatchObject({ known: true, entitled: true, status: "trial", plan: { code: "free_trial" } });
    const sub = (await sql("select s.ends_on - s.starts_on as days, s.grace_days from public.subscriptions s join public.customers c on c.id = s.customer_id where c.email = 'new.teacher@x.com'")).rows[0];
    expect(sub).toMatchObject({ days: 30, grace_days: 0 });
  });

  it("keeps the payment ledger append-only and safe to repeat", async () => {
    const cid = (await sql("select id from public.customers where email = 'asha@x.com'")).rows[0].id;
    const args = (txn: string | null, amt = 49900) => [cid, null, "play_store", txn, amt, "INR", 0, 7485, "succeeded", null, "Asha Rao", "asha@x.com", "UPI", "", { orderId: "GPA.1" }];
    const first = await call(fin, "cmd_payment_record", args("GPA.3300-1111"));
    expect(first).toMatchObject({ ok: true, duplicate: false });
    expect(await call(fin, "cmd_payment_record", args("GPA.3300-1111"))).toMatchObject({ ok: true, duplicate: true, id: first.id });
    await expect(call(fin, "cmd_payment_record", args(null))).rejects.toThrow(/transaction id is needed/);
    await expect(call(fin, "cmd_payment_record", args("GPA.x", 0))).rejects.toThrow(/more than zero/);

    // no edits or deletes, even for the database owner
    await expect(sql("update public.payments set amount_minor = 1 where id = $1", [first.id])).rejects.toThrow(/cannot be edited/);
    await expect(sql("delete from public.payments where id = $1", [first.id])).rejects.toThrow(/cannot be deleted/);

    // refunds are new rows and cannot exceed the payment
    expect(await call(owner, "cmd_payment_refund", [first.id, 20000, "GPA.3300-1111-R1", "partial"])).toMatchObject({ ok: true });
    await expect(call(owner, "cmd_payment_refund", [first.id, 30000, null, ""])).rejects.toThrow(/more than what is left/);
    expect(await call(owner, "cmd_payment_refund", [first.id, 29900, null, "rest"])).toMatchObject({ ok: true });
    await expect(call(sup, "cmd_payment_refund", [first.id, 1, null, ""])).rejects.toThrow(/not allowed/);

    // a pending payment can be settled once
    const pend = await call(fin, "cmd_payment_record", [cid, null, "razorpay", "pay_PEND1", 10000, "INR", 0, 0, "pending", null, null, null, "UPI", "", null]);
    expect(await call(fin, "cmd_payment_settle", [pend.id, "succeeded"])).toMatchObject({ ok: true });
    await expect(call(fin, "cmd_payment_settle", [pend.id, "failed"])).rejects.toThrow(/Only a pending/);

    // the dashboard nets refunds off
    const dash = await call(view, "dashboard_stats");
    const net = dash.revenueThisMonth.reduce((a: number, r: any) => a + Number(r.net_minor), 0);
    expect(net).toBe(49900 - 20000 - 29900 + 10000);
  });

  it("writes an audit trail, protects the last owner, and turns invitations into staff", async () => {
    const log = (await sql("select action, actor_email from public.audit_log order by id")).rows;
    expect(log.map((r) => r.action)).toEqual(expect.arrayContaining(["customer.create", "plan.update", "subscription.create", "payment.record", "payment.refund"]));
    expect(log.find((r) => r.action === "payment.refund")?.actor_email).toBe("owner@wingfold.test");

    await expect(call(owner, "cmd_staff_set", [owner, "viewer", true])).rejects.toThrow(/one active owner/);
    await expect(call(dev, "cmd_staff_invite", ["new@wingfold.test", "viewer"])).rejects.toThrow(/not allowed/);
    expect(await call(owner, "cmd_staff_invite", ["New.Person@Wingfold.test", "finance"])).toMatchObject({ ok: true, active_now: false });
    const np = await signUp("new.person@wingfold.test");
    expect(await call(np, "claim_staff_invite")).toMatchObject({ ok: true, role: "finance" });
    expect(await call(np, "claim_staff_invite")).toMatchObject({ role: "finance" });
    expect(await call(owner, "cmd_staff_invite", ["dev@wingfold.test", "support"])).toMatchObject({ active_now: true });
    await call(owner, "cmd_staff_set", [np, "finance", false]);
    await expect(call(np, "dashboard_stats")).rejects.toThrow(/staff account/);
  });

  it("keeps GST off by default and only the owner can change settings", async () => {
    expect((await as(view, () => sql("select value from public.control_settings where key = 'gst_enabled'"))).rows[0].value).toBe(false);
    await expect(call(dev, "cmd_setting_set", ["gst_enabled", true])).rejects.toThrow(/not allowed/);
    expect(await call(owner, "cmd_setting_set", ["gst_enabled", true])).toMatchObject({ ok: true });
    await call(owner, "cmd_setting_set", ["gst_enabled", false]);
  });
});
