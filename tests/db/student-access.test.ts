/**
 * First sign-in for students (migration 022 and the Edge Function "student-access"), against a real
 * database and a real PostgREST, with the mail service and Supabase's account API as stand-ins.
 * Runs when TEST_DATABASE_URL and POSTGREST_BIN are set.
 */
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const run = Boolean(process.env.TEST_DATABASE_URL && process.env.POSTGREST_BIN);
const d = run ? describe : describe.skip;
const SECRET = "test-secret-for-postgrest-only-0123456789abcdef";
const PORT = 3913;

const serviceJwt = () => {
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const body = `${enc({ alg: "HS256", typ: "JWT" })}.${enc({ role: "service_role", exp: Math.floor(Date.now() / 1000) + 3600 })}`;
  return `${body}.${crypto.createHmac("sha256", SECRET).update(body).digest("base64url")}`;
};

d("Student first sign-in (real DB, PostgREST, function code)", () => {
  let db: Client;
  let drop: () => Promise<void>;
  let pgrst: ChildProcess;
  let handler: (r: Request) => Promise<Response>;
  const mails: { to: string; from: string; subject: string; text: string }[] = [];
  let mailStatus = 200;
  const realFetch = globalThis.fetch;
  const env: Record<string, string> = {
    SUPABASE_URL: "http://sb.local",
    SUPABASE_SERVICE_ROLE_KEY: "",
    APP_URL: "https://wingfold.example",
    MAIL_API_KEY: "test-only",
    MAIL_FROM: "no-reply@wingfold.example",
  };
  const sql = (q: string, p: unknown[] = []) => db.query(q, p);
  const call = async (body: object) => {
    const res = await handler(new Request("http://fn.local/student-access", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const start = (email: string, inst = "HIT21ECE0412", uni = "211234567890") => call({ action: "start", instituteRollNo: inst, universityRollNo: uni, email });
  const tokenFrom = (i = -1) => mails.at(i)!.text.match(/token=([A-Za-z0-9_-]+)/)![1]!;

  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    drop = fresh.drop;
    await sql(`do $$ begin
      if not exists (select 1 from pg_roles where rolname = 'authenticator') then begin create role authenticator login noinherit; exception when duplicate_object or unique_violation then null; end; end if;
      if not exists (select 1 from pg_roles where rolname = 'service_role') then begin create role service_role nologin bypassrls; exception when duplicate_object or unique_violation then null; end; end if;
    end $$`);
    await sql("grant anon, authenticated, service_role to authenticator");
    await sql("grant usage on schema public to service_role");
    await sql("grant all on all tables in schema public to service_role");
    await sql("grant execute on all functions in schema public to service_role");
    await sql("insert into public.role_grants (email, role) values ('t@institute.edu.in','teacher')");
    const teacher = (await sql("insert into auth.users (email) values ('t@institute.edu.in') returning id")).rows[0].id as string;
    await sql("insert into public.app_settings (key, value) values ('university', '{\"name\":\"Heritage Institute\"}') on conflict (key) do update set value = excluded.value");
    await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ('Riya Sen','HIT21ECE0412','211234567890','riya.sen@institute.edu.in',$1), ('Kabir Das','HIT21ECE0377','211234567811','kabir@institute.edu.in',$1)", [teacher]);
    // The same student in a second teacher's list.
    await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ('Riya Sen','hit21ece0412','211234567890','riya.sen@institute.edu.in',$1)", [teacher]).catch(() => undefined);

    const base = new URL(process.env.TEST_DATABASE_URL!);
    const dbUri = `postgres://authenticator@/${db.database}?host=${base.searchParams.get("host") ?? "/tmp/pg"}&port=${base.port || 5432}`;
    pgrst = spawn(process.env.POSTGREST_BIN!, [], {
      env: { PGRST_DB_URI: dbUri, PGRST_DB_SCHEMAS: "public", PGRST_DB_ANON_ROLE: "anon", PGRST_JWT_SECRET: SECRET, PGRST_SERVER_PORT: String(PORT), PGRST_LOG_LEVEL: "error" } as unknown as NodeJS.ProcessEnv,
      stdio: "ignore",
    });
    for (let i = 0; i < 50; i++) {
      try {
        if ((await realFetch(`http://localhost:${PORT}/`)).ok) break;
      } catch {
        /* starting */
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    env.SUPABASE_SERVICE_ROLE_KEY = serviceJwt();

    globalThis.fetch = (async (input: RequestInit | RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
      if (url.startsWith("http://sb.local/rest/v1/")) {
        const h = new Headers(init?.headers);
        h.delete("apikey");
        return realFetch(`http://localhost:${PORT}/${url.slice("http://sb.local/rest/v1/".length)}`, { ...init, headers: h });
      }
      if (url === "http://sb.local/auth/v1/admin/users") {
        const b = JSON.parse(String(init?.body)) as { email: string; user_metadata?: { full_name?: string } };
        const dup = await sql("select 1 from auth.users where lower(email) = $1", [b.email]);
        if (dup.rowCount) return new Response(JSON.stringify({ code: 422, error_code: "email_exists" }), { status: 422 });
        const r = await sql("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [b.email, JSON.stringify(b.user_metadata ?? {})]);
        return new Response(JSON.stringify({ id: r.rows[0].id }), { status: 200 });
      }
      if (url === "https://api.resend.com/emails") {
        const b = JSON.parse(String(init?.body)) as { from: string; to: string[]; subject: string; text: string };
        if (mailStatus === 200) mails.push({ to: b.to[0]!, from: b.from, subject: b.subject, text: b.text });
        return new Response("{}", { status: mailStatus });
      }
      throw new Error(`unexpected request ${url}`);
    }) as typeof fetch;
    (globalThis as { Deno?: unknown }).Deno = { env: { get: (k: string) => env[k] }, serve: (h: (r: Request) => Promise<Response>) => (handler = h) };
    await import("../../supabase/functions/student-access/index");
  }, 60000);

  afterAll(async () => {
    globalThis.fetch = realFetch;
    delete (globalThis as { Deno?: unknown }).Deno;
    pgrst?.kill();
    await drop?.();
  });

  it("rejects roll numbers nobody added, politely, and sends nothing", async () => {
    const r = await start("riya.sen@institute.edu.in", "HIT21ECE9999");
    expect(r.body).toMatchObject({ ok: false, reason: "not_found" });
    expect(String(r.body.message)).toMatch(/could not find these roll numbers/);
    expect(mails).toHaveLength(0);
    expect((await call({ action: "start", instituteRollNo: "a%", universityRollNo: "x", email: "a@b.in" })).body.reason).toBe("not_found");
  });

  it("sends the link only to the email on record, and says so politely for another email", async () => {
    const r = await start("someone.else@gmail.com");
    expect(r.body).toMatchObject({ ok: false, reason: "email_mismatch", hint: "r***@institute.edu.in" });
    expect(mails).toHaveLength(0);
  });

  it("mails a one-time link from the Wingfold Edu address, naming the institute", async () => {
    const r = await start("Riya.Sen@Institute.edu.in", "hit21ece0412");
    expect(r.body).toMatchObject({ ok: true, sentTo: "r***@institute.edu.in" });
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: "riya.sen@institute.edu.in", from: "Wingfold Edu <no-reply@wingfold.example>" });
    expect(mails[0]!.subject).toContain("Heritage Institute");
    expect(mails[0]!.text).toContain("https://wingfold.example/student-verify/?token=");
    // Only a hash of the token is stored.
    const t = (await sql("select token_hash, email from public.student_access_tokens")).rows;
    expect(t).toHaveLength(1);
    expect(t[0].token_hash).toBe(crypto.createHash("sha256").update(tokenFrom()).digest("hex"));
    expect(t[0].token_hash).not.toContain(tokenFrom());
  });

  it("the link registers the email once: account created, student records linked", async () => {
    const token = tokenFrom();
    const ok = await call({ action: "verify", token });
    expect(ok.body).toMatchObject({ ok: true, email: "riya.sen@institute.edu.in" });
    const linked = await sql("select s.user_id, p.role from public.students s join public.profiles p on p.id = s.user_id where s.email = 'riya.sen@institute.edu.in'");
    expect(linked.rowCount).toBeGreaterThan(0);
    expect(linked.rows.every((x) => x.role === "student")).toBe(true);
    const again = await call({ action: "verify", token });
    expect(again.body).toMatchObject({ ok: false, reason: "invalid_link" });
    expect((await call({ action: "verify", token: "x".repeat(43) })).body.reason).toBe("invalid_link");
  });

  it("someone already registered is told to sign in", async () => {
    const r = await start("riya.sen@institute.edu.in");
    expect(r.body).toMatchObject({ ok: false, reason: "already_registered" });
  });

  it("an expired link does not work", async () => {
    await start("kabir@institute.edu.in", "HIT21ECE0377", "211234567811");
    const token = tokenFrom();
    await sql("update public.student_access_tokens set expires_at = now() - interval '1 minute'");
    expect((await call({ action: "verify", token })).body.reason).toBe("invalid_link");
  });

  it("two clicks at the same moment: the link works once", async () => {
    await sql("delete from public.student_access_log");
    await start("kabir@institute.edu.in", "HIT21ECE0377", "211234567811");
    const token = tokenFrom();
    const [a, b] = await Promise.all([call({ action: "verify", token }), call({ action: "verify", token })]);
    expect([a.body.ok, b.body.ok].sort()).toEqual([false, true]);
  });

  it("limits requests per email per hour", async () => {
    await sql("delete from public.student_access_log");
    for (let i = 0; i < 4; i++) await start("kabir@institute.edu.in", "HIT21ECE0377", "211234567811");
    const r = await start("kabir@institute.edu.in", "HIT21ECE0377", "211234567811");
    expect(r.body.reason).toBe("too_many");
  });

  it("a teacher's email cannot be used, and a mail failure is reported kindly", async () => {
    await sql("delete from public.student_access_log");
    await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ('Mr T','HIT00T0001','210000000001','t@institute.edu.in',(select id from auth.users where email='t@institute.edu.in'))");
    expect((await start("t@institute.edu.in", "HIT00T0001", "210000000001")).body.reason).toBe("not_student");
    await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ('Mina Roy','HIT21ECE0500','211234500500','mina@institute.edu.in',(select id from auth.users where email='t@institute.edu.in'))");
    mailStatus = 500;
    expect((await start("mina@institute.edu.in", "HIT21ECE0500", "211234500500")).body.reason).toBe("mail_failed");
    mailStatus = 200;
  });

  it("nobody but the service role can read the tokens", async () => {
    await sql("begin");
    await sql("set local role authenticated");
    await expect(sql("select * from public.student_access_tokens")).rejects.toThrow(/permission denied/);
    await sql("rollback");
  });
});
