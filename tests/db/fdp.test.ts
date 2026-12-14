/**
 * Migration 039: Faculty Development Programmes. A teacher keeps their own FDP records and certificates;
 * nobody else can see or change them. Runs only when TEST_DATABASE_URL is set.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip;
let db: Client;
let drop: (() => Promise<void>) | undefined;
const sql = (t: string, p: unknown[] = []) => db.query(t, p);

async function as<T>(userId: string | null, fn: () => Promise<T>, role = "authenticated"): Promise<T> {
  await sql("begin");
  try {
    await sql(`set local role ${role}`);
    await sql("select set_config('request.jwt.claim.sub', $1, true)", [userId ?? ""]);
    const out = await fn();
    await sql("commit");
    return out;
  } catch (e) {
    await sql("rollback");
    throw e;
  }
}
const signUp = async (email: string) => (await sql("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [email, JSON.stringify({ full_name: email })])).rows[0].id as string;

const row = (over: Record<string, unknown> = {}) => ({
  kind: "participation", title: "AICTE ATAL FDP on Machine Learning", organised_by: "NIT Durgapur", sponsor: "AICTE ATAL", venue: "NIT Durgapur",
  mode: "offline", start_date: "2026-06-01", end_date: "2026-06-07", duration_days: 7, ...over,
});
const insert = (r: Record<string, unknown>) => {
  const keys = Object.keys(r);
  return sql(`insert into public.faculty_fdps (${keys.join(",")}) values (${keys.map((_, i) => `$${i + 1}`).join(",")}) returning id`, keys.map((k) => r[k]));
};

d("Faculty development programmes (migration 039)", () => {
  let A: string, B: string;
  beforeAll(async () => {
    const f = await freshDatabase();
    db = f.db;
    drop = f.drop;
    await sql("insert into public.role_grants (email, role) values ('a@institute.edu.in','teacher'), ('b@institute.edu.in','teacher')");
    A = await signUp("a@institute.edu.in");
    B = await signUp("b@institute.edu.in");
  });
  afterAll(async () => { await drop?.(); });

  it("lets a teacher add, change and read their own records, owned by them by default", async () => {
    const id = await as(A, async () => {
      const r = (await insert(row())).rows[0].id as string;
      await insert(row({ kind: "speaker", title: "Invited talk on VLSI", topic: "Low-power design", duration_days: 1, end_date: "2026-06-01" }));
      await insert(row({ kind: "organized", title: "FDP on Photonics", my_role: "Convener", participants_count: 80 }));
      await sql("update public.faculty_fdps set sponsor = 'AICTE' where id = $1", [r]);
      return r;
    });
    const mine = await as(A, async () => (await sql("select kind, teacher_id, sponsor from public.faculty_fdps order by kind")).rows);
    expect(mine.map((m) => m.kind)).toEqual(["organized", "participation", "speaker"]);
    expect(mine.every((m) => m.teacher_id === A)).toBe(true);
    expect(mine.find((m) => m.kind === "participation").sponsor).toBe("AICTE");
    expect(id).toBeTruthy();
  });

  it("hides one teacher's records from another and refuses changes to them", async () => {
    expect(await as(B, async () => (await sql("select count(*)::int n from public.faculty_fdps")).rows[0].n)).toBe(0);
    const target = (await sql("select id from public.faculty_fdps limit 1")).rows[0].id;
    expect(await as(B, async () => (await sql("update public.faculty_fdps set title = 'hacked' where id = $1", [target])).rowCount)).toBe(0);
    expect(await as(B, async () => (await sql("delete from public.faculty_fdps where id = $1", [target])).rowCount)).toBe(0);
    await expect(as(B, () => insert(row({ teacher_id: A })))).rejects.toThrow(/row-level security/);
    await expect(as(null, () => sql("select 1 from public.faculty_fdps"), "anon")).rejects.toThrow(/permission denied/);
  });

  it("refuses an unknown kind, a reversed date range and a day count outside 1 to 366", async () => {
    await expect(as(A, () => insert(row({ kind: "attended" })))).rejects.toThrow(/check constraint/);
    await expect(as(A, () => insert(row({ end_date: "2026-05-01" })))).rejects.toThrow(/check constraint/);
    await expect(as(A, () => insert(row({ duration_days: 0 })))).rejects.toThrow(/check constraint/);
    await expect(as(A, () => insert(row({ duration_days: 400 })))).rejects.toThrow(/check constraint/);
    await expect(as(A, () => insert(row({ title: " " })))).rejects.toThrow(/check constraint/);
  });

  it("keeps certificates in a private bucket where only the owner's folder is open", async () => {
    const bucket = (await sql("select public, file_size_limit from storage.buckets where id = 'fdp-certificates'")).rows[0];
    expect(bucket).toEqual({ public: false, file_size_limit: "5242880" });
    await as(A, () => sql("insert into storage.objects (bucket_id, name) values ('fdp-certificates', $1)", [`${A}/rec1/cert.pdf`]));
    await expect(as(A, () => sql("insert into storage.objects (bucket_id, name) values ('fdp-certificates', $1)", [`${B}/rec1/cert.pdf`]))).rejects.toThrow(/row-level security/);
    expect(await as(B, async () => (await sql("select count(*)::int n from storage.objects where bucket_id = 'fdp-certificates'")).rows[0].n)).toBe(0);
    expect(await as(A, async () => (await sql("select count(*)::int n from storage.objects where bucket_id = 'fdp-certificates'")).rows[0].n)).toBe(1);
  });

  it("deletes the record when the teacher account goes", async () => {
    const C = await signUp("c@institute.edu.in");
    await sql("insert into public.role_grants (email, role) values ('c@institute.edu.in','teacher') on conflict do nothing");
    await as(C, () => insert(row()));
    await sql("delete from auth.users where id = $1", [C]);
    expect((await sql("select count(*)::int n from public.faculty_fdps where teacher_id = $1", [C])).rows[0].n).toBe(0);
  });
});
