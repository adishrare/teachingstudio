/**
 * Migration 017: the Drive permission (refresh token) is readable only by the server. Signed-in users,
 * even the owner, cannot read, add or change rows. Runs only when TEST_DATABASE_URL is set.
 */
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
    await sql("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    const out = await fn();
    await sql("commit");
    return out;
  } catch (e) {
    await sql("rollback");
    throw e;
  }
}

d("Google Drive connections (migration 017)", () => {
  let t: string;
  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('dt@institute.edu.in','teacher')");
    t = (await sql("insert into auth.users (email) values ('dt@institute.edu.in') returning id")).rows[0].id;
    // As the server (service role / owner) would store it
    await sql("insert into public.drive_connections (user_id, google_email, refresh_token) values ($1, 'dt@gmail.com', '1//secret-refresh-token')", [t]);
  });
  afterAll(async () => {
    await dropDb?.();
  });

  it("the owner cannot read their own refresh token from the browser", async () => {
    await expect(as(t, () => sql("select refresh_token from public.drive_connections"))).rejects.toThrow(/permission denied/);
  });

  it("nobody signed in can add or change a connection", async () => {
    await expect(as(t, () => sql("insert into public.drive_connections (user_id, refresh_token) values ($1, '1//another-token')", [t]))).rejects.toThrow();
    await expect(as(t, () => sql("update public.drive_connections set refresh_token = '1//x-x-x-x-x' where user_id = $1", [t]))).rejects.toThrow();
  });

  it("a deleted user's connection goes with them", async () => {
    await sql("delete from auth.users where id = $1", [t]);
    expect((await sql("select count(*)::int as n from public.drive_connections")).rows[0].n).toBe(0);
  });
});
