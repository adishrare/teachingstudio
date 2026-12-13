/** A throwaway PostgreSQL database with the Supabase stand-in and the Control migrations applied. */
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";

const HERE = path.resolve(__dirname, "../..");
const STUB = path.resolve(HERE, "../tests/db/supabase-stub.sql"); // shared with Wingfold Edu's tests

export async function freshDatabase(): Promise<{ db: Client; drop: () => Promise<void> }> {
  const base = process.env.TEST_DATABASE_URL!;
  const name = `ctl_test_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
  const admin = new Client({ connectionString: base });
  await admin.connect();
  await admin.query(`create database ${name}`);
  const url = new URL(base);
  url.pathname = `/${name}`;
  const db = new Client({ connectionString: url.toString() });
  await db.connect();
  await db.query("create extension if not exists pgcrypto");
  await db.query(fs.readFileSync(STUB, "utf8"));
  const dir = path.join(HERE, "supabase/migrations");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await db.query(fs.readFileSync(path.join(dir, f), "utf8"));
  return { db, drop: async () => { await db.end(); await admin.query(`drop database if exists ${name} with (force)`); await admin.end(); } };
}
