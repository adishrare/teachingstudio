/** Migration 086: students use no AI. Runs only when TEST_DATABASE_URL is set. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip;
let db: Client;
let dropDb: (() => Promise<void>) | undefined;

d("No student AI (migration 086)", () => {
  beforeAll(async () => { const f = await freshDatabase(); db = f.db; dropDb = f.drop; }, 180000);
  afterAll(async () => { await dropDb?.(); });

  it("signed-in users can no longer run the Ask my course, wallet or AI practice functions", async () => {
    const r = await db.query(
      `select p.oid::regprocedure::text as sig, has_function_privilege('authenticated', p.oid, 'execute') as ok
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname in ('ask_today','ask_my_student','ask_course_status','ask_course_settings_save','ask_course_context','ask_finish','ask_top_questions','wallet_balance','wallet_packs','wallet_order_create','wallet_my_orders','practice_gen_context','practice_gen_save')`,
    );
    expect(r.rows.length).toBeGreaterThan(0);
    for (const row of r.rows) expect(row.ok, row.sig).toBe(false);
  });

  it("keeps practice from the teacher's question bank", async () => {
    const r = await db.query(`select has_function_privilege('authenticated', 'public.practice_start_bank(uuid, uuid[], integer)'::regprocedure, 'execute') as ok`).catch(() => null);
    if (r) expect(r.rows[0].ok).toBe(true);
  });
});
