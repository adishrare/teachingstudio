import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decideReset, handler, temporaryPassword, validateNewPassword } from "../../supabase/functions/account/index";

describe("account function: pure parts", () => {
  it("applies the same password rules as the app", () => {
    expect(validateNewPassword("short1")).toMatch(/at least 8/);
    expect(validateNewPassword("allletters")).toMatch(/letter and one number/);
    expect(validateNewPassword("12345678")).toMatch(/letter and one number/);
    expect(validateNewPassword("susovan.mandal2026", "susovan.mandal@x.in")).toMatch(/email name/);
    expect(validateNewPassword("Filters#2026", "a@b.in")).toBeNull();
    expect(validateNewPassword("x".repeat(80) + "1")).toMatch(/at most 72/);
    expect(validateNewPassword(undefined)).toMatch(/Enter/);
  });
  it("makes temporary passwords that pass the rules and have no look-alikes", () => {
    for (let i = 0; i < 200; i++) {
      const p = temporaryPassword();
      expect(p).toHaveLength(12);
      expect(validateNewPassword(p)).toBeNull();
      expect(p).not.toMatch(/[0O1lI]/);
    }
    expect(new Set(Array.from({ length: 50 }, () => temporaryPassword())).size).toBe(50);
  });
  it("lets only the teacher who added the student (or an admin) reset a registered student", () => {
    const s = { created_by: "t1", user_id: "u1" };
    const base = { student: s, callerId: "t1", callerIsAdmin: false, targetRole: "student" };
    expect(decideReset(base)).toEqual({ ok: true });
    expect(decideReset({ ...base, callerId: "t2" })).toMatchObject({ ok: false, reason: "not_yours" });
    expect(decideReset({ ...base, callerId: "t2", callerIsAdmin: true })).toEqual({ ok: true });
    expect(decideReset({ ...base, student: { ...s, user_id: null } })).toMatchObject({ ok: false, reason: "not_registered" });
    expect(decideReset({ ...base, targetRole: "teacher" })).toMatchObject({ ok: false, reason: "not_student" });
    expect(decideReset({ ...base, student: null })).toMatchObject({ ok: false, reason: "not_found" });
  });
});

describe("account function: the handler, with Supabase stood in", () => {
  const realFetch = globalThis.fetch;
  const log: { url: string; method: string; body?: unknown }[] = [];
  let meta: Record<string, unknown> = {};
  let wrongTries = 0;
  let currentOk = "Old#Pass1";
  let callerRole = "student";
  let studentRow: Record<string, unknown>[] = [];
  let adminPutStatus = 200;

  beforeEach(() => {
    log.length = 0;
    wrongTries = 0;
    meta = { password_set: true };
    callerRole = "student";
    adminPutStatus = 200;
    studentRow = [];
    const env: Record<string, string> = { SUPABASE_URL: "http://sb.local", SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service" };
    (globalThis as { Deno?: unknown }).Deno = { env: { get: (k: string) => env[k] }, serve: () => undefined };
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      log.push({ url, method, body });
      const j = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization ?? "";
      if (url.endsWith("/auth/v1/user")) return auth === "Bearer good" ? j({ id: "u1", email: "riya.sen@institute.edu.in", user_metadata: meta }) : j({}, 401);
      if (url.includes("/auth/v1/token")) return body.password === currentOk ? j({ access_token: "x" }) : (wrongTries++, j({ error_code: "invalid_credentials" }, 400));
      if (url.includes("/auth/v1/admin/users/") && method === "PUT") return adminPutStatus === 200 ? j({}) : j({ error_code: "weak_password", msg: "weak" }, adminPutStatus);
      if (url.includes("/auth/v1/admin/users/")) return j({ user_metadata: { password_set: true, keep: "me" } });
      if (url.includes("student_access_log") && method === "GET") return j(Array.from({ length: wrongTries }, (_, i) => ({ id: String(i) })));
      if (url.includes("student_access_log")) return j(null, 201);
      if (url.includes("profiles?select=role&id=eq.u1")) return j([{ role: callerRole }]);
      if (url.includes("profiles?select=role&id=eq.stu1")) return j([{ role: "student" }]);
      if (url.includes("students?select=")) return j(studentRow);
      return j(null);
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  const call = async (body: object, token = "good") => {
    const r = await handler(new Request("http://fn.local/account", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) }));
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  const puts = () => log.filter((l) => l.method === "PUT");

  it("refuses a caller who is not signed in", async () => {
    expect((await call({ action: "change_password", next: "New#Pass22" }, "bad")).status).toBe(401);
  });

  it("changes the password only when the current one is right, and says why not otherwise", async () => {
    const wrong = await call({ action: "change_password", current: "nope", next: "New#Pass22" });
    expect(wrong.body).toMatchObject({ ok: false, reason: "wrong_current" });
    expect(puts()).toHaveLength(0);
    const missing = await call({ action: "change_password", next: "New#Pass22" });
    expect(missing.body).toMatchObject({ ok: false, reason: "wrong_current" });
    const same = await call({ action: "change_password", current: currentOk, next: currentOk });
    expect(same.body).toMatchObject({ ok: false, reason: "same" });
    const ok = await call({ action: "change_password", current: currentOk, next: "New#Pass22" });
    expect(ok.body).toEqual({ ok: true });
    expect(puts()[0]!.body).toMatchObject({ password: "New#Pass22", user_metadata: { password_set: true, must_change_password: false } });
  });

  it("stops after 5 wrong tries, even with the right password", async () => {
    for (let i = 0; i < 5; i++) await call({ action: "change_password", current: "nope", next: "New#Pass22" });
    const r = await call({ action: "change_password", current: currentOk, next: "New#Pass22" });
    expect(r.body).toMatchObject({ ok: false, reason: "too_many" });
    expect(puts()).toHaveLength(0);
  });

  it("sets a first password with no current one, applies the rules, and explains a weak one", async () => {
    meta = {};
    expect((await call({ action: "change_password", next: "short" })).body).toMatchObject({ reason: "weak" });
    expect((await call({ action: "change_password", next: "New#Pass22" })).body).toEqual({ ok: true });
    adminPutStatus = 422;
    expect((await call({ action: "change_password", next: "Password1" })).body).toMatchObject({ ok: false, reason: "weak", message: expect.stringContaining("too easy") });
  });

  it("resets a registered student's password for the teacher who added them, with a flag to change it", async () => {
    callerRole = "teacher";
    studentRow = [{ created_by: "u1", user_id: "stu1", email: "riya@institute.edu.in", name: "Riya Sen" }];
    const r = await call({ action: "reset_student_password", studentId: "11111111-1111-4111-8111-111111111111" });
    expect(r.body).toMatchObject({ ok: true, email: "riya@institute.edu.in", name: "Riya Sen" });
    const tmp = r.body.temporaryPassword as string;
    expect(validateNewPassword(tmp)).toBeNull();
    expect(puts()[0]!.url).toContain("/admin/users/stu1");
    expect(puts()[0]!.body).toMatchObject({ password: tmp, user_metadata: { keep: "me", must_change_password: true } });
  });

  it("refuses a reset by a student, by another teacher, or for a student who has not registered", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect((await call({ action: "reset_student_password", studentId: id })).body).toMatchObject({ ok: false, reason: "not_yours" });
    callerRole = "teacher";
    studentRow = [{ created_by: "someone-else", user_id: "stu1", email: "r@x.in", name: "R" }];
    expect((await call({ action: "reset_student_password", studentId: id })).body).toMatchObject({ ok: false, reason: "not_yours" });
    studentRow = [{ created_by: "u1", user_id: null, email: "r@x.in", name: "R" }];
    expect((await call({ action: "reset_student_password", studentId: id })).body).toMatchObject({ ok: false, reason: "not_registered" });
    expect((await call({ action: "reset_student_password", studentId: "x'; drop" })).body).toMatchObject({ ok: false });
    expect(puts()).toHaveLength(0);
  });
});
