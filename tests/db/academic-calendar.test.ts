/**
 * Migration 075: academic calendar (institute and teacher scope) and course completion objectives.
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

const EV = [
  { from: "2026-10-20", to: "2026-10-24", kind: "holiday", title: "Durga Puja" },
  { from: "2026-07-15", kind: "semester_start", title: "Odd semester begins", noTeaching: false },
  { from: "2026-11-27", kind: "last_teaching_day", title: "Last day of classes", noTeaching: false },
  { from: "2026-13-40", kind: "holiday", title: "Not a date" },
  { from: "2026-12-05", to: "2026-12-01", kind: "exam", title: "Backwards" },
  { from: "2026-12-01", kind: "exam", title: "" },
];

d("Academic calendar and completion objective (migration 075)", () => {
  let IA: string, T: string, T2: string, S: string, course: string;
  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db; dropDb = fresh.drop;
    await sql("create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null)");
    await sql("insert into public.role_grants (email, role) values ('t@i.edu', 'teacher'), ('t2@i.edu', 'teacher'), ('ia@i.edu', 'teacher')");
    T = await signUp("t@i.edu", "Dr T"); T2 = await signUp("t2@i.edu", "Dr T2"); IA = await signUp("ia@i.edu", "Inst Admin"); S = await signUp("s@i.edu", "Stu");
    await sql("update public.profiles set role = 'student' where id = $1", [S]);
    await sql("select public.adm_provision('ia@i.edu', 'institute_admin')");
    const ay = (await sql("insert into public.academic_years (teacher_id, label) values ($1, '2026-2027') returning id", [T])).rows[0].id;
    const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, $2, 'Odd', '2026-07-15') returning id", [ay, T])).rows[0].id;
    course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, $2, 'EM', 'EC501', 5, 3) returning id", [sem, T])).rows[0].id;
  });
  afterAll(async () => { await db?.end(); await dropDb?.(); });

  it("lets the institute administrator publish the institute calendar and a teacher publish their own, and nobody else", async () => {
    expect(await rpc(IA, "cal_can_upload", ["institute"])).toBe(true);
    expect(await rpc(T, "cal_can_upload", ["institute"])).toBe(false);
    expect(await rpc(T, "cal_can_upload", ["teacher"])).toBe(true);
    expect(await rpc(S, "cal_can_upload", ["teacher"])).toBe(false);
    expect(await rpc(T, "cal_create", ["institute", "Fake", "x.pdf", "text", JSON.stringify(EV)])).toEqual({ denied: "not_admin" });
    expect(await rpc(S, "cal_create", ["teacher", "Fake", "x.pdf", "text", JSON.stringify(EV)])).toMatchObject({ ok: false, error: "not_allowed" });
    expect(await rpc(IA, "cal_create", ["institute", "Academic calendar 2026-27", "calendar.pdf", "ocr_ai", JSON.stringify(EV)])).toMatchObject({ ok: true, events: 3 });
  });

  it("keeps bad rows out and shows teachers the institute calendar as not yet reviewed", async () => {
    const t = (await rpc(T, "cal_overview")) as R;
    const inst = t.calendars.find((c: R) => c.scope === "institute");
    expect(inst.reviewed).toBe(false);
    expect(inst.events.map((e: R) => e.title)).toEqual(["Odd semester begins", "Durga Puja", "Last day of classes"]);
    expect(inst.events.find((e: R) => e.title === "Durga Puja")).toMatchObject({ noTeaching: true, kind: "holiday" });
    expect(await rpc(S, "cal_overview")).toEqual({ ok: false });
    expect(await rpc(T, "cal_review_mark", [inst.id])).toEqual({ ok: true });
    expect(((await rpc(T, "cal_overview")) as R).calendars.find((c: R) => c.scope === "institute").reviewed).toBe(true);
    expect(((await rpc(T2, "cal_overview")) as R).calendars.find((c: R) => c.scope === "institute").reviewed).toBe(false);
  });

  it("keeps a teacher's own calendar private to that teacher, and a new one replaces the old", async () => {
    await rpc(T, "cal_create", ["teacher", "My dates", "mine.docx", "text", JSON.stringify([{ from: "2026-09-10", kind: "no_class", title: "Department fest" }])]);
    const mine = ((await rpc(T, "cal_overview")) as R).calendars.filter((c: R) => c.scope === "teacher");
    expect(mine).toHaveLength(1);
    expect(((await rpc(T2, "cal_overview")) as R).calendars.filter((c: R) => c.scope === "teacher")).toHaveLength(0);
    await rpc(T, "cal_create", ["teacher", "My dates v2", "mine2.docx", "text", JSON.stringify([{ from: "2026-09-11", kind: "no_class", title: "Fest, day 2" }])]);
    const again = ((await rpc(T, "cal_overview")) as R).calendars.filter((c: R) => c.scope === "teacher");
    expect(again.map((c: R) => c.title)).toEqual(["My dates v2"]);
  });

  it("a new institute calendar replaces the old one, and only its owner or the administrator can withdraw", async () => {
    const before = ((await rpc(T, "cal_overview")) as R).calendars.find((c: R) => c.scope === "institute");
    expect(await rpc(T, "cal_withdraw", [before.id])).toEqual({ denied: "not_admin" });
    expect(await rpc(IA, "cal_create", ["institute", "Revised calendar", "v2.pdf", "ai_vision", JSON.stringify([{ from: "2026-10-20", kind: "holiday", title: "Puja" }])])).toMatchObject({ ok: true });
    const after = ((await rpc(T, "cal_overview")) as R).calendars.filter((c: R) => c.scope === "institute");
    expect(after.map((c: R) => c.title)).toEqual(["Revised calendar"]);
    expect(after[0].reviewed).toBe(false);
    expect(await rpc(IA, "cal_withdraw", [after[0].id])).toEqual({ ok: true });
    expect(((await rpc(T, "cal_overview")) as R).calendars.filter((c: R) => c.scope === "institute")).toHaveLength(0);
    // The administrator needs the two-step sign-in too.
    expect(await rpc(IA, "cal_create", ["institute", "Weak sign-in", "x", "text", JSON.stringify([{ from: "2026-10-20", kind: "holiday", title: "Puja" }])], "aal1")).toEqual({ denied: "two_step" });
  });

  it("is closed to direct reads", async () => {
    await expect(as(T, "aal2", () => sql("select * from public.calendar_events"))).rejects.toThrow(/permission denied/);
    await expect(as(T, "aal2", () => sql("select * from public.academic_calendars"))).rejects.toThrow(/permission denied/);
  });

  it("saves the completion objective for the course teacher only", async () => {
    const ms = JSON.stringify([{ moduleName: "Module 1", by: "2026-08-30" }]);
    expect(await rpc(T2, "objective_save", [course, "2026-11-13", 7, ms])).toMatchObject({ ok: false });
    expect(await rpc(T, "objective_save", [course, "2026-11-13", 7, ms])).toEqual({ ok: true });
    expect(await rpc(T, "objective_save", [course, "2026-11-13", 99, ms])).toMatchObject({ ok: false, error: "range" });
    expect(await rpc(T, "objective_get", [course])).toMatchObject({ ok: true, finishBy: "2026-11-13", revisionDays: 7, milestones: [{ moduleName: "Module 1", by: "2026-08-30" }] });
    expect(await rpc(T2, "objective_get", [course])).toEqual({ ok: false });
  });
});
