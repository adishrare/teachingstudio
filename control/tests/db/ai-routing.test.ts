/** Control migration 004: AI routes, credit charging, the Claude cap, cost log and the Promoted plan. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip;
let db: Client;
let drop: (() => Promise<void>) | undefined;
const sql = (t: string, p: unknown[] = []) => db.query(t, p);
const j = async (t: string, p: unknown[] = []) => (await sql(t, p)).rows[0] as Record<string, any>;
async function asStaff<T>(fn: () => Promise<T>): Promise<T> {
  await sql("begin");
  try {
    await sql("set local role authenticated");
    await sql("select set_config('request.jwt.claim.sub', $1, true)", [owner]);
    const out = await fn();
    await sql("commit");
    return out;
  } catch (e) {
    await sql("rollback");
    throw e;
  }
}
let owner = "";
const begin = async (email: string, task: string, idem: string, units = 1) => (await j("select public.edu_ai_begin($1,$2,$3,$4) r", [email, task, idem, units])).r;
const end = async (email: string, task: string, idem: string, ok: boolean, usage: unknown[] = []) => (await j("select public.edu_ai_end($1,$2,$3,$4,$5::jsonb) r", [email, task, idem, ok, JSON.stringify(usage)])).r;
const balance = async (email: string) => (await j("select public.edu_check($1, null, false) r", [email])).r.credits;
const providers = (r: any) => (r.steps as { provider: string }[]).map((s) => s.provider);

d("Control: AI routing, credits, cap and Promoted (migration 004)", () => {
  beforeAll(async () => {
    const f = await freshDatabase();
    db = f.db;
    drop = f.drop;
    owner = (await j("insert into auth.users (email) values ('owner@wingfold.test') returning id")).id;
    await sql("insert into public.control_staff (user_id, email, role) values ($1, 'owner@wingfold.test', 'owner')", [owner]);
    // Claude may spend: a ceiling of Rs 3000 and a revenue to take 60% of
    await sql("insert into public.customers (kind, name, email) values ('person','Payer','payer@x.test')");
    await sql("insert into public.payments (customer_id, channel, amount_minor, status) select id, 'manual', 1000000, 'succeeded' from public.customers where email='payer@x.test'");
  });
  afterAll(async () => {
    await drop?.();
  });

  it("the free route can never hold Claude, but a paid route can", async () => {
    await asStaff(async () => {
      await expect(sql("select public.cmd_ai_route_set('qp_paper','free','[{\"provider\":\"claude\"}]'::jsonb)")).rejects.toThrow(/never use Claude/);
    });
    await asStaff(async () => {
      await sql("select public.cmd_ai_route_set('qp_paper','pro','[{\"provider\":\"claude\",\"model\":\"claude-sonnet-5-5\"}]'::jsonb)");
    });
    expect((await j("select steps from public.ai_routes where task='qp_paper' and tier='pro'")).steps[0].model).toBe("claude-sonnet-5-5");
  });

  it("a new teacher is on Free: 100 credits, free AIs only, student answers never to Gemini", async () => {
    const r = await begin("free1@school.test", "qp_paper", "idem-free-0001");
    expect(r.ok).toBe(true);
    expect(r.tier).toBe("free");
    expect(providers(r)).toEqual(["gemini", "groq"]);
    expect(r.cost).toBe(12);
    expect(r.balance.total).toBe(88);
    const m = await begin("free1@school.test", "asg_marks", "idem-free-0002", 3);
    expect(providers(m)).toEqual(["groq"]);
    expect(m.cost).toBe(3);
  });

  it("rubric scoring is Groq only on every plan and costs 1 credit per batch of 15 answers (migration 007)", async () => {
    for (const tier of ["free", "basic", "pro"]) {
      expect((await j("select steps from public.ai_routes where task='asg_rubric' and tier=$1", [tier])).steps).toEqual([{ provider: "groq" }]);
    }
    const one = await begin("free1@school.test", "asg_rubric", "idem-rubric-0001", 1);
    expect(one.ok).toBe(true);
    expect(providers(one)).toEqual(["groq"]);
    expect(one.cost).toBe(1);
    const four = await begin("free1@school.test", "asg_rubric", "idem-rubric-0002", 4);   // 60 answers = 4 batches
    expect(four.cost).toBe(4);
  });

  it("the same idempotency key never charges twice", async () => {
    await begin("free1@school.test", "ca_notes", "idem-free-0003");
    const before = (await balance("free1@school.test")).total;
    const again = await begin("free1@school.test", "ca_notes", "idem-free-0003");
    expect(again.duplicate).toBe(true);
    expect((await balance("free1@school.test")).total).toBe(before);
  });

  it("a failed operation is refunded and the cost is logged", async () => {
    const before = (await balance("free1@school.test")).total;
    await begin("free1@school.test", "qp_paper", "idem-free-0004");
    const out = await end("free1@school.test", "qp_paper", "idem-free-0004", false, [{ provider: "gemini", model: "gemini-flash-latest", input: 1000, cached: 0, output: 10 }]);
    expect(out.ok).toBe(true);
    expect((await balance("free1@school.test")).total).toBe(before);
    expect(Number((await j("select cost_inr from public.ai_cost_log where idem_key='idem-free-0004'")).cost_inr)).toBe(0);
  });

  it("a Free teacher with no credits left is told so, and nothing is charged", async () => {
    await sql("insert into public.credit_ledger (customer_id, bucket, delta, kind, reason) select id, 'signup', -(select sum(delta) from public.credit_ledger where customer_id = c.id and bucket='signup'), 'adjust', 'test' from public.customers c where email='free1@school.test'");
    const r = await begin("free1@school.test", "ca_notes", "idem-free-0005");
    expect(r.ok).toBe(false);
    expect(r.error).toBe("insufficient");
  });

  it("credits a Free teacher buys are served by Claude Haiku, with free AIs behind it", async () => {
    await sql("insert into public.credit_ledger (customer_id, bucket, delta, kind, reason) select id, 'purchased', 100, 'grant', 'top-up' from public.customers where email='free1@school.test'");
    const r = await begin("free1@school.test", "ca_notes", "idem-free-0006");
    expect(r.ok).toBe(true);
    expect(r.tier).toBe("basic");
    expect(providers(r)).toEqual(["claude", "gemini", "groq"]);
    expect(r.steps[0].model).toBe("claude-haiku-5-5");
  });

  it("Claude's cost is worked out in rupees from the token counts", async () => {
    const out = await end("free1@school.test", "ca_notes", "idem-free-0006", true, [{ provider: "claude", model: "claude-haiku-5-5", input: 10000, cached: 0, output: 2000 }]);
    expect(Number(out.costInr)).toBeCloseTo(0.17, 4);   // (10000*0.10 + 2000*0.50) / 1e6 * 85
    const s = await asStaff(async () => (await j("select public.ai_spend_summary() r")).r);
    expect(s.claude.spentInr).toBeCloseTo(0.17, 3);
  });

  it("when the cap is reached Claude is skipped and the free AIs are used", async () => {
    await asStaff(async () => { await sql("select public.cmd_setting_set('ai_claude_cap_abs_inr','0'::jsonb)"); });
    const r = await begin("free1@school.test", "ca_notes", "idem-free-0007");
    expect(r.claudeBlocked).toBe(true);
    expect(providers(r)).toEqual(["gemini", "groq"]);
    await asStaff(async () => { await sql("select public.cmd_setting_set('ai_claude_cap_abs_inr','3000'::jsonb)"); });
  });

  it("the Claude switch turns Claude off everywhere", async () => {
    await asStaff(async () => { await sql("select public.cmd_setting_set('ai_claude_switch','false'::jsonb)"); });
    expect(providers(await begin("free1@school.test", "ca_notes", "idem-free-0008"))).not.toContain("claude");
    await asStaff(async () => { await sql("select public.cmd_setting_set('ai_claude_switch','true'::jsonb)"); });
  });

  it("the cap is the lower of the rupee ceiling and a share of recorded revenue", async () => {
    await asStaff(async () => { await sql("select public.cmd_setting_set('ai_claude_cap_percent','0'::jsonb)"); });
    expect((await begin("free1@school.test", "ca_notes", "idem-free-0009")).claudeBlocked).toBe(true);
    await asStaff(async () => { await sql("select public.cmd_setting_set('ai_claude_cap_percent','60'::jsonb)"); });
    const r = await begin("free1@school.test", "ca_notes", "idem-free-0010");
    expect(r.claudeBlocked).toBe(false);
    const s = (await j("select public.ai_claude_state() r")).r;
    expect(s.capInr).toBe(3000);                      // 60% of Rs 10,000 is 6,000, the ceiling 3,000 is lower
  });

  it("Basic and Pro teachers are served by Claude: Sonnet for papers, Haiku for the rest", async () => {
    for (const [email, plan] of [["basic1@school.test", "basic"], ["pro1@school.test", "pro"]] as const) {
      await sql("select public.edu_check($1, 'T', true)", [email]);
      await sql("update public.subscriptions set status='cancelled' where customer_id = (select id from public.customers where email=$1)", [email]);
      await sql("insert into public.subscriptions (customer_id, plan_id, status, channel) select c.id, p.id, 'active', 'manual' from public.customers c, public.plans p where c.email=$1 and p.code=$2", [email, plan]);
    }
    const paper = await begin("basic1@school.test", "qp_paper", "idem-basic-001");
    expect(paper.tier).toBe("basic");
    expect(paper.steps[0]).toEqual({ provider: "claude", model: "claude-sonnet-5-5" });
    expect(paper.balance.monthly).toBe(300 - 12);
    const notes = await begin("basic1@school.test", "ca_notes", "idem-basic-002");
    expect(notes.steps[0].model).toBe("claude-haiku-5-5");
    const model = await begin("pro1@school.test", "asg_model", "idem-pro-001");
    expect(model.steps[0].model).toBe("claude-sonnet-5-5");
    expect((await begin("basic1@school.test", "asg_model", "idem-basic-003")).steps[0].model).toBe("claude-haiku-5-5");
  });

  it("Promoted: pasted emails become Promoted users with 200 credits, everything on, never Claude", async () => {
    const r = await asStaff(async () => (await j("select public.cmd_promoted_add($1) r", ["Anna.Roy@inst.edu.in, bob@inst.edu.in;\n  not-an-email  anna.roy@inst.edu.in\npro1@school.test"])).r);
    expect(r.added.sort()).toEqual(["anna.roy@inst.edu.in", "bob@inst.edu.in"]);
    expect(r.invalid).toEqual(["not-an-email"]);
    expect(r.skipped[0].reason).toMatch(/Pro plan/);
    const c = (await j("select public.edu_check('anna.roy@inst.edu.in', null, false) r")).r;
    expect(c.entitled).toBe(true);
    expect(c.plan.code).toBe("promoted");
    expect(c.credits.monthlyAllowance).toBe(0);
    expect(c.credits.signup).toBe(200);          // 200 once, no monthly refill
    expect(Object.values(c.features).every((v) => v === true)).toBe(true);
    await sql("insert into public.credit_ledger (customer_id, bucket, delta, kind, reason) select id, 'purchased', 100, 'grant', 'x' from public.customers where email='anna.roy@inst.edu.in'");
    await sql("insert into public.credit_ledger (customer_id, bucket, delta, kind, reason) select id, 'signup', -200, 'spend', 'x' from public.customers where email='anna.roy@inst.edu.in'");
    const b = await begin("anna.roy@inst.edu.in", "qp_paper", "idem-promo-001");
    expect(b.ok).toBe(true);
    expect(providers(b)).toEqual(["gemini", "groq"]);    // bought credits do not switch Promoted users to Claude
    const again = await asStaff(async () => (await j("select public.cmd_promoted_add('bob@inst.edu.in') r")).r);
    expect(again.already).toEqual(["bob@inst.edu.in"]);
  });

  it("a Promoted user's access can be changed for one person, and a person can be removed", async () => {
    {
      await sql("update public.subscriptions set features_override = '{\"selfie_attendance\": false}' where customer_id = (select id from public.customers where email='bob@inst.edu.in') and status='active'");
    }
    const c = (await j("select public.edu_check('bob@inst.edu.in', null, false) r")).r;
    expect(c.features.selfie_attendance).toBe(false);
    expect(c.features.nba_reports).toBe(true);
    const list = await asStaff(async () => (await j("select public.promoted_list() r")).r);
    expect(list.map((x: any) => x.email).sort()).toEqual(["anna.roy@inst.edu.in", "bob@inst.edu.in"]);
    expect(list.find((x: any) => x.email === "bob@inst.edu.in").overrides).toBe(true);
    const id = (await j("select id from public.customers where email='bob@inst.edu.in'")).id;
    await asStaff(async () => { await sql("select public.cmd_promoted_remove($1)", [id]); });
    expect((await asStaff(async () => (await j("select public.promoted_list() r")).r)).length).toBe(1);
  });

  it("free AI capacity: credits bought by Promoted users are kept back from the free users", async () => {
    await sql("update public.control_settings set value = '1000'::jsonb where key = 'ai_free_capacity'");
    await asStaff(async () => { await sql("select public.cmd_promoted_add('p1@inst.edu.in, p2@inst.edu.in')"); });
    for (const e of ["p1@inst.edu.in", "p2@inst.edu.in"])
      await sql("insert into public.credit_ledger (customer_id, bucket, delta, kind, reason) select id, 'purchased', 200, 'grant', 'bought' from public.customers where email=$1", [e]);
    // anna still holds 88 bought credits from the test above: reserved = 400 + 88
    const pool = (await j("select public.ai_free_pool_state() r")).r;
    expect(pool.reserved).toBe(488);
    expect(pool.available).toBe(1000 - 488 - pool.used);
    // a Promoted user's 200 is for all their use: with nothing left they cannot use more without buying
    await sql("insert into public.credit_ledger (customer_id, bucket, delta, kind, reason) select id, 'signup', -200, 'spend', 'x' from public.customers where email='bob@inst.edu.in'");
    // free users may use the rest, then get the busy message
    const room = (await j("select public.ai_free_pool_state() r")).r.available as number;
    await sql("select public.edu_check($1, null, true)", ["f2@school.test"]);
    const a1 = await begin("f1@school.test", "asg_generate", "idem-cap-0001");     // 5 credits, plenty of room
    expect(a1.ok).toBe(true);
    expect((await j("select public.ai_free_pool_state() r")).r.available).toBe(room - 5);
    await sql("update public.control_settings set value = to_jsonb($1::int) where key = 'ai_free_capacity'", [488 + 6]);   // room is now 1 credit
    const busy = await begin("f2@school.test", "asg_generate", "idem-cap-0002");
    expect(busy.ok).toBe(false);
    expect(busy.error).toBe("free_busy");
    expect(busy.renewsAt).toBeTruthy();
    expect((await balance("f2@school.test")).signup).toBe(100);                      // nothing was charged
    // Promoted users are not blocked by the free users' limit: their bought credits are reserved
    const ok = await begin("p1@inst.edu.in", "asg_generate", "idem-cap-0003");
    expect(ok.ok).toBe(true);
    expect(providers(ok)).toEqual(["gemini", "groq"]);
    // a failed call gives the capacity back
    await sql("update public.control_settings set value = '1000'::jsonb where key = 'ai_free_capacity'");
    const u0 = (await j("select public.ai_free_pool_state() r")).r.used;
    await begin("f2@school.test", "asg_generate", "idem-cap-0004");
    await end("f2@school.test", "asg_generate", "idem-cap-0004", false);
    expect((await j("select public.ai_free_pool_state() r")).r.used).toBe(u0);
  });

  it("only the service role may call what Edu calls; only staff may change routes", async () => {
    await sql("begin");
    await sql("set local role authenticated");
    await expect(sql("select public.edu_ai_begin('a@b.test','qp_paper','idem-xxxxxxx',1)")).rejects.toThrow(/permission denied/);
    await sql("rollback");
    await sql("begin");
    await sql("set local role anon");
    await expect(sql("select public.cmd_ai_route_set('qp_paper','pro','[{\"provider\":\"groq\"}]'::jsonb)")).rejects.toThrow(/permission denied/);
    await sql("rollback");
  });
});
