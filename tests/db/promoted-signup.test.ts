/** Migration 050: a teacher granted the role can be created although sign-up is limited to institute domains; Claude is a usage provider. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip;
let db: Client;
let drop: (() => Promise<void>) | undefined;
d("Promoted sign-up (migration 050)", () => {
  beforeAll(async () => {
    const f = await freshDatabase();
    db = f.db;
    drop = f.drop;
    await db.query("insert into public.app_settings (key, value) values ('allowed_email_domains', '[\"institute.edu.in\"]'::jsonb) on conflict (key) do update set value = excluded.value");
    await db.query("insert into public.app_settings (key, value) values ('open_teacher_signup', 'false'::jsonb) on conflict (key) do update set value = excluded.value");
  });
  afterAll(async () => { await drop?.(); });
  it("refuses an outside address, but accepts one that was granted the teacher role", async () => {
    await expect(db.query("insert into auth.users (email) values ('stranger@gmail.com')")).rejects.toThrow(/limited to institute/);
    await db.query("insert into public.role_grants (email, role) values ('guest.prof@gmail.com', 'teacher')");
    const u = await db.query("insert into auth.users (email) values ('guest.prof@gmail.com') returning id");
    expect((await db.query("select role from public.profiles where id = $1", [u.rows[0].id])).rows[0].role).toBe("teacher");
  });
  it("accepts Claude in the usage meter", async () => {
    const u = await db.query("select id from auth.users limit 1");
    await expect(db.query("insert into public.ai_usage (user_id, task, provider, model, input_tokens, output_tokens) values ($1, 'qp_paper', 'claude', 'claude-haiku-5-5', 10, 10)", [u.rows[0].id])).resolves.toBeTruthy();
  });
});
