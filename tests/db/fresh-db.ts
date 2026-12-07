/**
 * Creates a throwaway database with the Supabase stand-in and all migrations applied.
 * TEST_DATABASE_URL must point to a PostgreSQL server where the user may create databases.
 */
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";

const ROOT = path.resolve(__dirname, "../..");

export async function freshDatabase(): Promise<{ db: Client; drop: () => Promise<void> }> {
  const base = process.env.TEST_DATABASE_URL!;
  const name = `ts_test_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
  const admin = new Client({ connectionString: base });
  await admin.connect();
  await admin.query(`create database ${name}`);
  const url = new URL(base);
  url.pathname = `/${name}`;
  const db = new Client({ connectionString: url.toString() });
  await db.connect();
  await db.query("create extension if not exists pgcrypto");
  await db.query(fs.readFileSync(path.join(ROOT, "tests/db/supabase-stub.sql"), "utf8"));
  const dir = path.join(ROOT, "supabase/migrations");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    await db.query(fs.readFileSync(path.join(dir, f), "utf8"));
  }
  return {
    db,
    drop: async () => {
      await db.end();
      await admin.query(`drop database if exists ${name} with (force)`);
      await admin.end();
    },
  };
}
