/**
 * Migration 076: App Store (catalogue, orders confirmed by the institute admin, entitlements, per-course switches).
 * Runs only when TEST_DATABASE_URL is set.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip;
let db: Client;
let dropDb: (() => Promise<void>) | undefined;
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const sql = (text: string, params: unknown[] = []) => db.query(text, params);

async function as<T>(userId: string, aal: "aal1" | "aal2", fn: () => Promise<T>): Promise<T> {
  await sql("begin");
  try {
    await sql("set local role authenticated");
    await sql("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)", [userId, JSON.stringify({ sub: userId, aal })]);
    const out = await fn();
    await sql("commit");
    return out;
  } catch (e) {
    await sql("rollback");
    throw e;
  }
}
const rpc = (user: string, fn: string, args: unknown[] = [], aal: "aal1" | "aal2" = "aal2") =>
  as(user, aal, async () => (await sql(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args)).rows[0].r);
const signUp = async (email: string, name: string) =>
  (await sql("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [email, JSON.stringify({ full_name: name })])).rows[0].id as string;

d("App Store (migration 076)", () => {
  let IA: string, T: string, T2: string, S1: string, S2: string, course: string, course2: string;
  const app = (r: R, code: string) => (r.apps as R[]).find((a) => a.code === code) as R;
  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db; dropDb = fresh.drop;
    await sql("create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null)");
    await sql("insert into public.role_grants (email, role) values ('t@i.edu', 'teacher'), ('t2@i.edu', 'teacher'), ('ia@i.edu', 'teacher')");
    T = await signUp("t@i.edu", "Dr T"); T2 = await signUp("t2@i.edu", "Dr T2"); IA = await signUp("ia@i.edu", "Inst Admin");
    S1 = await signUp("s1@i.edu", "Stu One"); S2 = await signUp("s2@i.edu", "Stu Two");
    await sql("update public.profiles set role = 'student' where id in ($1, $2)", [S1, S2]);
    await sql("select public.adm_provision('ia@i.edu', 'institute_admin')");
    const mk = async (t: string) => {
      const ay = (await sql("insert into public.academic_years (teacher_id, label) values ($1, '2026-2027') returning id", [t])).rows[0].id;
      const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, $2, 'Odd', '2026-07-15') returning id", [ay, t])).rows[0].id;
      return (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, $2, 'EM', 'EC501', 5, 3) returning id", [sem, t])).rows[0].id as string;
    };
    course = await mk(T); course2 = await mk(T2);
    for (const [u, n, r] of [[S1, "Stu One", "R1"], [S2, "Stu Two", "R2"]] as const) {
      const st = (await sql("insert into public.students (user_id, name, institute_roll_no, university_roll_no, email, created_by) values ($1, $2, $3, $3, $4, $5) returning id", [u, n, r, `${r.toLowerCase()}@i.edu`, T])).rows[0].id;
      if (u === S1) await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [course, st]);
    }
    // Catalogue as the Control function would write it
    await sql("insert into public.store_apps (code, name, route, price_inr, institute_price_inr, category) values ('adv_sim', 'Advanced simulator', '/adv-sim/', 199, 4999, 'simulator'), ('teach_only', 'Marking helper', '/marking/', 0, null, 'tool')");
    await sql("update public.store_apps set audience = 'teacher' where code = 'teach_only'");
  });
  afterAll(async () => { await db?.end(); await dropDb?.(); });

  it("the Circuit lab is free for everyone; audience filters the list", async () => {
    const s = (await rpc(S1, "store_list")) as R;
    expect(s.role).toBe("student");
    expect(app(s, "circuit_lab").how).toBe("free");
    expect(app(s, "adv_sim").how).toBeNull();
    expect(app(s, "teach_only")).toBeUndefined();
    const t = (await rpc(T, "store_list")) as R;
    expect(t.role).toBe("staff");
    expect(app(t, "teach_only").how).toBe("free");
  });
  it("tables are closed to direct access", async () => {
    await expect(as(S1, "aal2", () => sql("select * from public.store_apps"))).rejects.toThrow();
    await expect(as(S1, "aal2", () => sql("insert into public.app_entitlements (app_code, holder, user_id) values ('adv_sim', 'user', $1)", [S1]))).rejects.toThrow();
    await expect(as(T, "aal2", () => sql("update public.store_apps set price_inr = 0"))).rejects.toThrow();
  });
  it("install needs ownership; free apps install and uninstall", async () => {
    expect(((await rpc(S1, "store_install", ["adv_sim"])) as R).error).toBe("not_owned");
    expect(((await rpc(S1, "store_install", ["circuit_lab"])) as R).ok).toBe(true);
    expect(app((await rpc(S1, "store_list")) as R, "circuit_lab").installed).toBe(true);
    await rpc(S1, "store_uninstall", ["circuit_lab"]);
    expect(app((await rpc(S1, "store_list")) as R, "circuit_lab").installed).toBe(false);
  });
  it("a student orders a paid app; payment is confirmed by the institute admin, then it opens", async () => {
    expect(((await rpc(S1, "store_access", ["adv_sim"])) as R).ok).toBe(false);
    const o = (await rpc(S1, "store_order_create", ["adv_sim", "self"])) as R;
    expect(o).toMatchObject({ ok: true, price: 199 });
    expect(((await rpc(S1, "store_order_create", ["adv_sim", "self"])) as R).error).toBe("pending");
    expect(app((await rpc(S1, "store_list")) as R, "adv_sim").pending).toBe(true);
    // not the buyer, not a teacher: only the institute admin (with two-step) confirms
    expect(((await rpc(S1, "adm_store_mark_paid", [o.id, "UPI-1"])) as R).denied).toBeTruthy();
    expect(((await rpc(T, "adm_store_mark_paid", [o.id, "UPI-1"])) as R).denied).toBeTruthy();
    expect(((await rpc(IA, "adm_store_mark_paid", [o.id, "UPI-1"], "aal1")) as R).denied).toBeTruthy();
    expect(((await rpc(IA, "adm_store_mark_paid", [o.id, " "])) as R).error).toBe("ref");
    expect(((await rpc(IA, "adm_store_mark_paid", [o.id, "UPI-1"])) as R).ok).toBe(true);
    expect(((await rpc(IA, "adm_store_mark_paid", [o.id, "UPI-1"])) as R).error).toBe("not_pending");
    expect(((await rpc(S1, "store_access", ["adv_sim"])) as R)).toMatchObject({ ok: true, how: "mine" });
    expect(app((await rpc(S1, "store_list")) as R, "adv_sim")).toMatchObject({ how: "mine", installed: true });
    expect(((await rpc(S2, "store_access", ["adv_sim"])) as R).ok).toBe(false);
    expect(((await rpc(S1, "store_order_create", ["adv_sim", "self"])) as R).error).toBe("owned");
    const log = (await sql("select action from public.admin_audit_log where action = 'store_paid'")).rows;
    expect(log).toHaveLength(1);
  });
  it("a student cannot buy for the institute; a plain teacher cannot either", async () => {
    expect(((await rpc(S2, "store_order_create", ["adv_sim", "institute"])) as R).error).toBe("not_allowed");
    expect(((await rpc(T, "store_order_create", ["adv_sim", "institute"])) as R).error).toBe("not_allowed");
    expect(((await rpc(S2, "store_order_create", ["circuit_lab", "self"])) as R).error).toBe("free");
    expect(((await rpc(S2, "store_order_create", ["teach_only", "self"])) as R).error).toBe("not_allowed");
  });
  it("a teacher's purchase reaches the students of a course only when it is switched on there", async () => {
    // S1 is enrolled in T's course; give S2 no enrolment
    const o = (await rpc(T, "store_order_create", ["adv_sim", "self"])) as R;
    expect(o.ok).toBe(true);
    // Teacher cannot switch a paid app on before owning it
    expect(((await rpc(T, "course_apps_save", [course, "adv_sim", true])) as R).error).toBe("not_owned");
    await rpc(IA, "adm_store_mark_paid", [o.id, "UPI-2"]);
    // A student who owns it already sees it via 'mine'; use S2-like check with a fresh student instead
    const S3 = await signUp("s3@i.edu", "Stu Three");
    await sql("update public.profiles set role = 'student' where id = $1", [S3]);
    const st3 = (await sql("insert into public.students (user_id, name, institute_roll_no, university_roll_no, email, created_by) values ($1, 'Stu Three', 'R3', 'R3', 's3@i.edu', $2) returning id", [S3, T])).rows[0].id;
    await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [course, st3]);
    expect(((await rpc(S3, "store_access", ["adv_sim", course])) as R).ok).toBe(false); // owned by the teacher but not switched on
    expect(((await rpc(T, "course_apps_save", [course, "adv_sim", true])) as R).ok).toBe(true);
    expect(((await rpc(S3, "store_access", ["adv_sim", course])) as R)).toMatchObject({ ok: true, how: "course" });
    expect(((await rpc(S3, "store_access", ["adv_sim"])) as R).ok).toBe(false); // outside the course it is still closed
    expect(((await rpc(S3, "store_access", ["adv_sim", course2])) as R).ok).toBe(false); // not enrolled there
    const view = (await rpc(S3, "course_apps", [course])) as R;
    expect(view.mode).toBe("student");
    expect((view.apps as R[]).map((a) => a.code).sort()).toEqual(["adv_sim", "circuit_lab", "photonforge", "virtual_lab"]);
    expect(((await rpc(S3, "course_apps_save", [course, "adv_sim", false])) as R).error).toBe("not_yours");
    expect(((await rpc(T2, "course_apps_save", [course, "circuit_lab", false])) as R).error).toBe("not_yours");
    // switch a free app off: a student no longer sees it in the course
    await rpc(T, "course_apps_save", [course, "circuit_lab", false]);
    expect(((await rpc(S3, "course_apps", [course])) as R).apps.map((a: R) => a.code).sort()).toEqual(["adv_sim", "photonforge", "virtual_lab"]);
    const tv = (await rpc(T, "course_apps", [course])) as R;
    expect(tv.mode).toBe("teacher");
    expect(tv.apps.find((a: R) => a.code === "circuit_lab").enabled).toBe(false);
    // a stranger sees nothing
    expect(((await rpc(S2, "course_apps", [course])) as R).ok).toBe(false);
  });
  it("an institute purchase opens the app for everyone", async () => {
    const o = (await rpc(IA, "store_order_create", ["adv_sim", "institute"])) as R;
    expect(o).toMatchObject({ ok: true, price: 4999 });
    await rpc(IA, "adm_store_mark_paid", [o.id, "NEFT-9"]);
    expect(((await rpc(S2, "store_access", ["adv_sim"])) as R)).toMatchObject({ ok: true, how: "institute" });
    expect(((await rpc(T2, "store_access", ["adv_sim"])) as R)).toMatchObject({ ok: true, how: "institute" });
    expect(((await rpc(IA, "store_order_create", ["adv_sim", "institute"])) as R).error).toBe("owned");
  });
  it("orders can be cancelled by the institute admin and listed", async () => {
    await sql("insert into public.store_apps (code, name, route, price_inr) values ('calc2', 'Calculator', '/calc/', 49)");
    const o = (await rpc(S2, "store_order_create", ["calc2", "self"])) as R;
    const list = (await rpc(IA, "adm_store_orders")) as R;
    expect(list.orders.find((x: R) => x.id === o.id).status).toBe("pending");
    expect(((await rpc(T, "adm_store_orders")) as R).denied).toBeTruthy();
    expect(((await rpc(IA, "adm_store_cancel", [o.id])) as R).ok).toBe(true);
    expect(((await rpc(S2, "store_my_orders")) as R[]).find((x) => x.status === "cancelled")).toBeTruthy();
  });
  it("an app switched off cannot be opened, even if owned", async () => {
    await sql("update public.store_apps set active = false where code = 'adv_sim'");
    expect(((await rpc(S1, "store_access", ["adv_sim"])) as R).ok).toBe(false);
    expect(app((await rpc(S1, "store_list")) as R, "adv_sim")).toBeUndefined();
  });
  it("the catalogue refuses an outside address or a bad code", async () => {
    await expect(sql("insert into public.store_apps (code, name, route) values ('bad1', 'Bad', 'https://evil.example/')")).rejects.toThrow();
    await expect(sql("insert into public.store_apps (code, name, route) values ('bad2', 'Bad', '//evil.example/')")).rejects.toThrow();
    await expect(sql("insert into public.store_apps (code, name, route) values ('Bad Code', 'Bad', '/ok/')")).rejects.toThrow();
    await expect(sql("insert into public.store_apps (code, name, route, price_inr) values ('neg', 'Neg', '/ok/', -5)")).rejects.toThrow();
  });
  it("a visitor who is not signed in can see the shop window, and nothing else", async () => {
    await sql("update public.store_apps set active = true where code = 'adv_sim'");
    await sql("begin");
    try {
      await sql("set local role anon");
      const r = (await sql("select public.store_public_list() as r")).rows[0].r as R[];
      expect(r.find((a) => a.code === "circuit_lab")).toBeTruthy();
      expect(Object.keys(r[0] as R).sort()).toEqual(["audience", "category", "code", "description", "icon", "name", "price", "tagline"]);
      await expect(sql("select public.store_list()")).rejects.toThrow();
      await expect(sql("select public.store_install('circuit_lab')")).rejects.toThrow();
    } finally { await sql("rollback"); }
  });
});
