/**
 * Migration 015: paid transcription is recorded in the AI usage meter, and a teacher reads back only
 * their own usage (to show "minutes this month"). Runs only when TEST_DATABASE_URL is set.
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

d("paid transcription usage (migration 015)", () => {
  let a: string, b: string;
  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('pa@institute.edu.in','teacher'), ('pb@institute.edu.in','teacher')");
    a = (await sql("insert into auth.users (email) values ('pa@institute.edu.in') returning id")).rows[0].id;
    b = (await sql("insert into auth.users (email) values ('pb@institute.edu.in') returning id")).rows[0].id;
  });
  afterAll(async () => {
    await dropDb?.();
  });

  it("records paid minutes and shows each teacher only their own", async () => {
    await as(a, () => sql("insert into public.ai_usage (task, provider, model, audio_seconds) values ('transcribe', 'paid', 'saaras:v4', 600)"));
    await as(b, () => sql("insert into public.ai_usage (task, provider, model, audio_seconds) values ('transcribe', 'paid', 'saaras:v4', 120)"));
    const mine = await as(a, () => sql("select sum(audio_seconds)::int as s from public.ai_usage where provider = 'paid'"));
    expect(mine.rows[0].s).toBe(600);
  });

  it("still refuses unknown providers", async () => {
    await expect(as(a, () => sql("insert into public.ai_usage (task, provider) values ('transcribe', 'other')"))).rejects.toThrow();
  });
});
