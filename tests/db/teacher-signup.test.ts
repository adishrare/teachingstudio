/**
 * Migration 036: teachers anywhere can register with their own email, and a teacher who set up an authenticator app
 * reaches teaching data only in a session that passed the code step.
 * Runs only when TEST_DATABASE_URL is set.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip;
let db: Client;
let dropDb: (() => Promise<void>) | undefined;
const sql = (text: string, params: unknown[] = []) => db.query(text, params);

async function as<T>(userId: string | null, aal: "aal1" | "aal2", fn: () => Promise<T>, role = "authenticated"): Promise<T> {
  await sql("begin");
  try {
    await sql(`set local role ${role}`);
    await sql("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)", [userId ?? "", JSON.stringify({ sub: userId, aal })]);
    const out = await fn();
    await sql("commit");
    return out;
  } catch (e) {
    await sql("rollback");
    throw e;
  }
}
const register = (user: string, name = "Dr Test", inst = "Some University", country = "Kenya") =>
  as(user, "aal1", async () => (await sql("select public.register_as_teacher($1, $2, $3) as r", [name, inst, country])).rows[0].r as { ok: boolean; reason?: string; already?: boolean });
const signUp = async (email: string, name = "") =>
  (await sql("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [email, JSON.stringify({ full_name: name })])).rows[0].id as string;
const setOpen = (v: boolean) => sql("update public.app_settings set value = $1::jsonb where key = 'open_teacher_signup'", [JSON.stringify(v)]);

d("Teacher registration and two-step enforcement (migration 036)", () => {
  beforeAll(async () => {
    const f = await freshDatabase();
    db = f.db;
    dropDb = f.drop;
    // The sign-in service keeps authenticator factors here; the stand-in database has no such table.
    await sql("create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null)");
  });
  afterAll(async () => {
    await dropDb?.();
  });

  it("is closed by default: only institute emails can sign up, and nobody can make themselves a teacher", async () => {
    await sql("update public.app_settings set value = '[\"college.edu\"]'::jsonb where key = 'allowed_email_domains'");
    await expect(signUp("outsider@gmail.com")).rejects.toThrow(/limited to institute/);
    const insider = await signUp("insider@college.edu");
    expect(await register(insider)).toMatchObject({ ok: false, reason: "closed" });
    const role = (await sql("select role from public.profiles where id = $1", [insider])).rows[0].role;
    expect(role).toBe("student");
  });

  it("tells the registration page whether it is open, even before sign-in", async () => {
    expect((await as(null, "aal1", async () => (await sql("select public.teacher_signup_open() as o")).rows[0].o, "anon"))).toBe(false);
    await setOpen(true);
    expect((await as(null, "aal1", async () => (await sql("select public.teacher_signup_open() as o")).rows[0].o, "anon"))).toBe(true);
  });

  it("when open, any email can register and becomes a teacher with the details given", async () => {
    const t = await signUp("sara@university.ac.ke", "");
    const r = await register(t, "Dr Sara Otieno", "University of Nairobi", "Kenya");
    expect(r).toMatchObject({ ok: true, already: false });
    const p = (await sql("select role, full_name from public.profiles where id = $1", [t])).rows[0];
    expect(p).toMatchObject({ role: "teacher", full_name: "Dr Sara Otieno" });
    const reg = (await sql("select institution, country, verified_at from public.teacher_registrations where user_id = $1", [t])).rows[0];
    expect(reg).toMatchObject({ institution: "University of Nairobi", country: "Kenya", verified_at: null });
    // Registering again is harmless.
    expect(await register(t)).toMatchObject({ ok: true, already: true });
  });

  it("refuses a student's account, a guest collaborator's account and missing details", async () => {
    const s = await signUp("student1@gmail.com");
    const owner = await signUp("owner@college.edu");
    await sql("update public.profiles set role = 'teacher' where id = $1", [owner]);
    await sql("insert into public.students (user_id, email, name, institute_roll_no, university_roll_no, created_by) values ($1, 'student1@gmail.com', 'S One', 'R1', 'U1', $2)", [s, owner]);
    expect(await register(s)).toMatchObject({ ok: false, reason: "student_account" });

    const g = await signUp("guest@industry.com");
    await sql("insert into public.role_grants (email, role) values ('guest@industry.com', 'collaborator') on conflict (email) do nothing");
    await sql("update public.profiles set role = 'collaborator' where id = $1", [g]);
    expect(await register(g)).toMatchObject({ ok: false, reason: "collaborator" });

    const blank = await signUp("blank@example.org");
    expect(await register(blank, "X", "", "")).toMatchObject({ ok: false, reason: "details" });
    expect((await sql("select role from public.profiles where id = $1", [blank])).rows[0].role).toBe("student");
  });

  it("still blocks anyone from changing their own role directly", async () => {
    const u = await signUp("sneaky@example.org");
    await expect(as(u, "aal1", () => sql("update public.profiles set role = 'teacher' where id = $1", [u]))).rejects.toThrow(/Only an institute admin/);
    await expect(as(u, "aal1", () => sql("update public.profiles set role = 'institute_admin' where id = $1", [u]))).rejects.toThrow(/Only an institute admin/);
    expect((await sql("select role from public.profiles where id = $1", [u])).rows[0].role).toBe("student");
  });

  it("keeps the registration list away from every client", async () => {
    const u = await signUp("peek@example.org");
    await expect(as(u, "aal1", () => sql("select * from public.teacher_registrations"))).rejects.toThrow(/permission denied/);
  });

  describe("two-step sign-in is enforced for teachers who set it up", () => {
    let T: string, N: string;
    beforeAll(async () => {
      T = await signUp("withmfa@university.edu");
      N = await signUp("nomfa@university.edu");
      for (const u of [T, N]) {
        await register(u, "Dr Name", "Uni", "India");
        await sql("insert into public.academic_years (teacher_id, label) values ($1, '2026-2027')", [u]);
      }
    });
    const count = (u: string, aal: "aal1" | "aal2") => as(u, aal, async () => Number((await sql("select count(*) as n from public.academic_years")).rows[0].n));

    it("a teacher with no authenticator app is not affected", async () => {
      expect(await count(N, "aal1")).toBe(1);
    });
    it("an unfinished set-up does not lock the teacher out", async () => {
      await sql("insert into auth.mfa_factors (user_id, status) values ($1, 'unverified')", [T]);
      expect(await count(T, "aal1")).toBe(1);
    });
    it("a verified authenticator app hides the data until the code is entered", async () => {
      await sql("update auth.mfa_factors set status = 'verified' where user_id = $1", [T]);
      expect(await count(T, "aal1")).toBe(0);
      expect(await count(T, "aal2")).toBe(1);
    });
    it("also blocks changes made with a session that skipped the code", async () => {
      await expect(as(T, "aal1", () => sql("insert into public.academic_years (teacher_id, label) values ($1, '2027-2028')", [T]))).rejects.toThrow(/row-level security/);
      await as(T, "aal2", () => sql("insert into public.academic_years (teacher_id, label) values ($1, '2027-2028')", [T]));
      expect(await count(T, "aal2")).toBe(2);
    });
    it("does not touch other people's sessions", async () => {
      expect(await count(N, "aal1")).toBe(1);
    });
  });
});
