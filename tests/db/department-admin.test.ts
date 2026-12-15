/**
 * Migration 035: department admin console. Admin access comes only from admin_assignments, needs a two-step
 * (aal2) session, is limited to the department, and every opening of a person is logged.
 * Runs only when TEST_DATABASE_URL is set.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip;
let db: Client;
let dropDb: (() => Promise<void>) | undefined;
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

d("Department admin (migration 035)", () => {
  let HOD: string, T2: string, T3: string, IA: string, OTHER: string, STU: string;
  const Y = "2026-2027";

  async function makeCourse(teacher: string, code: string, section: string, rolls: string[], marks: number[], year = Y, emails?: string[]) {
    const ay = (await sql("insert into public.academic_years (teacher_id, label) values ($1, $2) on conflict (teacher_id, label) do update set label = excluded.label returning id", [teacher, year])).rows[0].id;
    const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, $2, 'Odd', '2026-07-15') returning id", [ay, teacher])).rows[0].id;
    const course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study, section) values ($1, $2, $3, $4, 5, 3, $5) returning id", [sem, teacher, `Subject ${code}`, code, section])).rows[0].id as string;
    const test = (await sql("insert into public.tests (course_id, name, test_date, full_marks) values ($1, 'CT1', '2026-08-10', 100) returning id", [course])).rows[0].id;
    const sess = (await sql("insert into public.attendance_sessions (course_id, session_date, created_by) values ($1, '2026-08-01', $2) returning id", [course, teacher])).rows[0].id;
    for (let i = 0; i < rolls.length; i++) {
      const st = (await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ($1,$2,$3,$4,$5) returning id", [`Student ${rolls[i]}`, rolls[i], `U-${rolls[i]}`, emails?.[i] ?? `${rolls[i]!.toLowerCase()}@x.in`, teacher])).rows[0].id;
      await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [course, st]);
      await sql("insert into public.attendance_entries (session_id, student_id, present) values ($1, $2, $3)", [sess, st, i % 2 === 0]);
      if (marks[i] !== undefined) await sql("insert into public.test_marks (test_id, student_id, item_id, marks_obtained) values ($1,$2,'q1',$3)", [test, st, marks[i]]);
    }
    return course;
  }

  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) select e, 'teacher' from unnest(array['hod@i.edu','t2@i.edu','t3@i.edu','ia@i.edu','other@i.edu']) e");
    HOD = await signUp("hod@i.edu", "Dr HoD");
    T2 = await signUp("t2@i.edu", "Dr Two");
    T3 = await signUp("t3@i.edu", "Dr Three");
    IA = await signUp("ia@i.edu", "Inst Admin");
    OTHER = await signUp("other@i.edu", "Dr Other");
    STU = await signUp("stu@i.edu", "A Student");
    await sql("update public.profiles set department = 'ECE' where id in ($1, $2)", [HOD, T2]);
    await sql("update public.profiles set department = 'CSE' where id = $1", [T3]);
    await sql("update public.profiles set role = 'student' where id = $1", [STU]);
    await makeCourse(HOD, "EC501", "A", ["R1", "R2", "R3", "R4", "R5", "R6", "R7"], [10, 40, 50, 60, 70, 95, 80]);
    await makeCourse(T2, "EC502", "A", ["R1", "R2", "R3", "R4", "R5", "R6"], [20, 45, 55, 65, 75, 90], Y, ["r1@x.in", "r2@x.in", "other-r3@x.in", "r4@x.in", "r5@x.in", "r6@x.in"]);
    await makeCourse(T2, "EC599", "B", [], []);
    await makeCourse(T3, "CS501", "A", ["C1", "C2"], [50, 60]);
    await sql("select public.adm_provision('hod@i.edu', 'dept_admin', 'ECE')");
    await sql("select public.adm_provision('ia@i.edu', 'institute_admin')");
  });
  afterAll(async () => {
    await db?.end();
    await dropDb?.();
  });

  it("is reachable only to admins with a two-step session, and refusals are logged", async () => {
    expect(await rpc(OTHER, "adm_overview", ["ECE", Y])).toEqual({ denied: "not_admin" });
    expect(await rpc(T2, "adm_students", ["ECE", Y])).toEqual({ denied: "not_admin" });
    expect(await rpc(HOD, "adm_overview", ["ECE", Y], "aal1")).toEqual({ denied: "two_step" });
    expect(await rpc(HOD, "adm_overview", ["CSE", Y])).toEqual({ denied: "department" });
    const log = (await sql("select action, actor, detail ->> 'reason' as reason from public.admin_audit_log where action = 'refused' order by at")).rows;
    expect(log.map((l) => l.reason)).toEqual(["not_admin", "not_admin", "two_step", "department"]);
    // nobody can read the tables or call the provisioning function from a client
    await expect(rpc(HOD, "adm_provision", ["x@y.in", "institute_admin"])).rejects.toThrow(/permission denied/);
    await expect(as(HOD, "aal2", async () => sql("select * from public.admin_assignments"))).rejects.toThrow(/permission denied/);
    await expect(as(HOD, "aal2", async () => sql("select * from public.admin_audit_log"))).rejects.toThrow(/permission denied/);
    await expect(rpc(HOD, "adm_rows", ["ECE", null])).rejects.toThrow(/permission denied/);
  });

  it("tells a signed-in user what access they have", async () => {
    const mine = (await rpc(HOD, "adm_my_access", [], "aal1")) as { twoStep: boolean; departments: string[]; assignments: { role: string }[] };
    expect(mine.twoStep).toBe(false);
    expect(mine.departments).toEqual(["ECE"]);
    expect(mine.assignments[0]!.role).toBe("dept_admin");
    expect(((await rpc(OTHER, "adm_my_access", [])) as { assignments: unknown[] }).assignments).toEqual([]);
    const ia = (await rpc(IA, "adm_my_access", [])) as { instituteAdmin: boolean; departments: string[] };
    expect(ia.instituteAdmin).toBe(true);
    expect(ia.departments).toEqual(["CSE", "ECE"]);
  });

  it("classifies students across subjects by their within-class percentile", async () => {
    const o = (await rpc(HOD, "adm_overview", ["ECE", Y])) as Record<string, number>;
    expect(o).toMatchObject({ teachers: 2, courses: 2, students: 7, slow: 2, fast: 1, unclassified: 1, emptyCourses: 1 });
    const list = (await rpc(HOD, "adm_students", ["ECE", Y])) as { roll: string; status: string; subjects: number; combined: number | null }[];
    const by = Object.fromEntries(list.map((s) => [s.roll, s]));
    expect(by["r1"]).toMatchObject({ status: "slow", subjects: 2, combined: 0 });
    expect(by["r6"]).toMatchObject({ status: "fast", subjects: 2, combined: 100 });
    expect(by["r2"]!.status).toBe("slow");
    expect(by["r3"]!.status).toBe("none");
    expect(by["r7"]!.status).toBe("unclassified");
    expect(by["r7"]!.subjects).toBe(1);
  });

  it("shows one student across all subjects, with the teachers, and logs the opening", async () => {
    const s = (await rpc(HOD, "adm_student", ["ECE", Y, "R1"])) as { name: string; status: string; subjects: { code: string; teacher: string; percentile: number | null; tests: number }[] };
    expect(s.status).toBe("slow");
    expect(s.subjects.map((x) => x.code)).toEqual(["EC501", "EC502"]);
    expect(s.subjects.map((x) => x.teacher)).toEqual(["Dr HoD", "Dr Two"]);
    expect(s.subjects.every((x) => x.percentile === 0)).toBe(true);
    expect(await rpc(HOD, "adm_student", ["ECE", Y, "NOPE"])).toEqual({ denied: "not_found" });
    const log = (await sql("select actor_name, subject, department from public.admin_audit_log where action = 'view_student'")).rows;
    expect(log).toEqual([{ actor_name: "Dr HoD", subject: "r1", department: "ECE" }]);
  });

  it("shows a teacher's courses with their context and no ranking", async () => {
    const list = (await rpc(HOD, "adm_teachers", ["ECE", Y])) as { id: string; name: string; courses: number }[];
    expect(list.map((t) => t.name)).toEqual(["Dr HoD", "Dr Two"]);
    expect(JSON.stringify(list)).not.toMatch(/rank/i);
    const t = (await rpc(HOD, "adm_teacher", ["ECE", Y, T2])) as { courses: { code: string; classSize: number; classesHeld: number; testMean: number | null; attendance: number | null }[] };
    expect(t.courses.map((c) => c.code)).toEqual(["EC502", "EC599"]);
    expect(t.courses[0]).toMatchObject({ classSize: 6, classesHeld: 1 });
    expect(Number(t.courses[0]!.testMean)).toBeCloseTo(58.3, 1);
    expect(await rpc(HOD, "adm_teacher", ["ECE", Y, T3])).toEqual({ denied: "not_found" });
    expect((await sql("select count(*)::int as n from public.admin_audit_log where action = 'view_teacher'")).rows[0].n).toBe(1);
  });

  it("builds the allocation matrix and flags gaps and duplicate identities", async () => {
    const a = (await rpc(HOD, "adm_allocation", ["ECE", Y])) as { courses: { code: string }[]; students: { roll: string; courses: string[] }[]; emptyCourses: { code: string }[]; duplicates: { roll: string }[]; teachersWithoutCourses: string[] };
    expect(a.courses.map((c) => c.code)).toEqual(["EC501", "EC502"]);
    expect(a.students).toHaveLength(7);
    expect(a.students.find((s) => s.roll === "r1")!.courses).toHaveLength(2);
    expect(a.emptyCourses.map((c) => c.code)).toEqual(["EC599"]);
    expect(a.duplicates.map((x) => x.roll)).toEqual(["r3"]);
    expect(a.teachersWithoutCourses).toEqual([]);
  });

  it("lets the HoD appoint an authorised admin for a stated period, and the access ends on its own", async () => {
    const soon = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    expect(await rpc(HOD, "adm_appoint", ["ECE", "t2@i.edu", "authorised_admin", null])).toMatchObject({ ok: false, error: "dates" });
    expect(await rpc(HOD, "adm_appoint", ["ECE", "nobody@i.edu", "authorised_admin", soon])).toMatchObject({ ok: false, error: "no_account" });
    expect(await rpc(HOD, "adm_appoint", ["ECE", "stu@i.edu", "authorised_admin", soon])).toMatchObject({ ok: false, error: "no_account" });
    expect(await rpc(HOD, "adm_appoint", ["ECE", "t2@i.edu", "dept_admin", soon])).toMatchObject({ ok: false, error: "hod_by_institute" });
    const r = (await rpc(HOD, "adm_appoint", ["ECE", "t2@i.edu", "authorised_admin", soon, "NBA coordinator"])) as { ok: boolean; id: string };
    expect(r.ok).toBe(true);
    expect(await rpc(HOD, "adm_appoint", ["ECE", "t2@i.edu", "authorised_admin", soon])).toMatchObject({ ok: false, error: "duplicate" });
    // the authorised admin sees the department but cannot appoint, change settings or look at CSE
    expect(((await rpc(T2, "adm_overview", ["ECE", Y])) as { students: number }).students).toBe(7);
    expect(await rpc(T2, "adm_appoint", ["ECE", "other@i.edu", "authorised_admin", soon])).toEqual({ denied: "not_allowed" });
    expect(await rpc(T2, "adm_settings_save", ["ECE", 30, 80, 2])).toEqual({ denied: "not_allowed" });
    expect(await rpc(T2, "adm_overview", ["CSE", Y])).toEqual({ denied: "department" });
    const list = (await rpc(HOD, "adm_admins", ["ECE"])) as { canAppoint: boolean; list: { email: string; role: string; active: boolean }[] };
    expect(list.canAppoint).toBe(true);
    expect(list.list.map((x) => x.email).sort()).toEqual(["hod@i.edu", "t2@i.edu"]);
    expect(((await rpc(T2, "adm_admins", ["ECE"])) as { canAppoint: boolean }).canAppoint).toBe(false);
    // the end date passes
    await sql("update public.admin_assignments set valid_from = current_date - 10, valid_to = current_date - 1 where id = $1", [r.id]);
    expect(await rpc(T2, "adm_overview", ["ECE", Y])).toEqual({ denied: "not_admin" });
    await sql("update public.admin_assignments set valid_from = current_date, valid_to = current_date + 5 where id = $1", [r.id]);
    expect(((await rpc(T2, "adm_overview", ["ECE", Y])) as { students: number }).students).toBe(7);
    // revoking takes effect at once
    expect(await rpc(HOD, "adm_revoke", [r.id])).toEqual({ ok: true });
    expect(await rpc(T2, "adm_overview", ["ECE", Y])).toEqual({ denied: "not_admin" });
    const actions = (await sql("select action from public.admin_audit_log where action in ('appoint', 'revoke') order by at")).rows.map((x) => x.action);
    expect(actions).toEqual(["appoint", "revoke"]);
  });

  it("applies department settings to the learner lists", async () => {
    expect(await rpc(HOD, "adm_settings_save", ["ECE", 0, 80, 2])).toMatchObject({ ok: false });
    expect(await rpc(HOD, "adm_settings_save", ["ECE", 25, 80, 3])).toEqual({ ok: true });
    const o = (await rpc(HOD, "adm_overview", ["ECE", Y])) as Record<string, number>;
    expect(o.unclassified).toBe(7);
    expect((o.slow ?? 0) + (o.fast ?? 0)).toBe(0);
    expect(await rpc(HOD, "adm_settings_save", ["ECE", 25, 80, 2])).toEqual({ ok: true });
    expect(((await rpc(HOD, "adm_overview", ["ECE", Y])) as Record<string, number>).slow).toBe(2);
  });

  it("department framework settings: only the head of department writes; a teacher reads their own department's (DA-18, IA-5)", async () => {
    const verbs = { 1: ["define", "state", "list"], 2: ["explain", "describe", "classify"], 3: ["calculate", "solve", "apply"], 4: ["analyse", "compare", "derive"], 5: ["justify", "assess", "evaluate"], 6: ["design", "develop", "create"] };
    const norms = Object.fromEntries([1, 2, 3, 4, 5].map((y) => [y, { locq: [20, 30], iocq: [40, 50], hocq: [20, 30] }]));
    expect(await rpc(T3, "dept_settings_me")).toEqual({ speedProfilesVisible: true, verbBank: null, bandNorms: null, courseFileOrder: null, courseFileCovers: null });
    expect(await rpc(T2, "adm_framework_save", ["ECE", false, null, null])).toMatchObject({ denied: expect.any(String) });
    expect(await rpc(HOD, "adm_framework_save", ["ECE", false, { 1: ["x"] }, null])).toMatchObject({ ok: false, error: "range" });
    expect(await rpc(HOD, "adm_framework_save", ["ECE", false, verbs, { ...norms, 1: { locq: [50, 20], iocq: [40, 50], hocq: [20, 30] } }])).toMatchObject({ ok: false, error: "range" });
    expect(await rpc(HOD, "adm_framework_save", ["ECE", false, verbs, norms])).toEqual({ ok: true });
    const mine = (await rpc(T2, "dept_settings_me", [], "aal1")) as { speedProfilesVisible: boolean; verbBank: Record<string, string[]>; bandNorms: Record<string, unknown> };
    expect(mine.speedProfilesVisible).toBe(false);
    expect(mine.verbBank["3"]).toEqual(["calculate", "solve", "apply"]);
    expect(Object.keys(mine.bandNorms)).toHaveLength(5);
    // another department is unaffected, and the slow/fast settings are untouched
    expect(await rpc(T3, "dept_settings_me")).toEqual({ speedProfilesVisible: true, verbBank: null, bandNorms: null, courseFileOrder: null, courseFileCovers: null });
    expect(((await rpc(HOD, "adm_overview", ["ECE", Y])) as { settings: { slow_percentile: number } }).settings.slow_percentile).toBe(25);
    // switching back to the defaults
    expect(await rpc(HOD, "adm_framework_save", ["ECE", true, null, null])).toEqual({ ok: true });
    expect(await rpc(T2, "dept_settings_me", [], "aal1")).toEqual({ speedProfilesVisible: true, verbBank: null, bandNorms: null, courseFileOrder: null, courseFileCovers: null });
  });

  it("course file order and cover pages: only the head of department writes; the department's teachers read them (CF-2)", async () => {
    const covers = [{ title: "Institute cover", text: "Heritage Institute of Technology" }];
    expect(await rpc(T2, "adm_course_file_save", ["ECE", ["papers", "details"], JSON.stringify(covers)])).toMatchObject({ denied: expect.any(String) });
    expect(await rpc(HOD, "adm_course_file_save", ["ECE", ["papers", "nonsense"], null])).toMatchObject({ ok: false, error: "range" });
    expect(await rpc(HOD, "adm_course_file_save", ["ECE", ["papers", "papers"], null])).toMatchObject({ ok: false, error: "range" });
    expect(await rpc(HOD, "adm_course_file_save", ["ECE", null, JSON.stringify([{ title: "", text: "x" }])])).toMatchObject({ ok: false, error: "range" });
    expect(await rpc(HOD, "adm_course_file_save", ["ECE", ["papers", "details"], JSON.stringify(covers)])).toEqual({ ok: true });
    const mine = (await rpc(T2, "dept_settings_me", [], "aal1")) as { courseFileOrder: string[]; courseFileCovers: unknown; speedProfilesVisible: boolean };
    expect(mine.courseFileOrder).toEqual(["papers", "details"]);
    expect(mine.courseFileCovers).toEqual(covers);
    expect(mine.speedProfilesVisible).toBe(true);   // the framework settings are untouched
    expect((await rpc(T3, "dept_settings_me")) as { courseFileOrder: null }).toMatchObject({ courseFileOrder: null });
    expect(await rpc(HOD, "adm_course_file_save", ["ECE", null, null])).toEqual({ ok: true });
  });

  it("lets the institute admin see every department and appoint a head of department", async () => {
    expect(((await rpc(IA, "adm_overview", ["CSE", Y])) as { students: number }).students).toBe(2);
    expect(((await rpc(IA, "adm_overview", ["ECE", Y])) as { students: number }).students).toBe(7);
    expect(await rpc(IA, "adm_appoint", ["CSE", "t3@i.edu", "dept_admin", null, "HoD"])).toMatchObject({ ok: true });
    expect(((await rpc(T3, "adm_overview", ["CSE", Y])) as { students: number }).students).toBe(2);
    expect(await rpc(T3, "adm_overview", ["ECE", Y])).toEqual({ denied: "department" });
    const ia = (await rpc(IA, "adm_admins", ["ECE"])) as { list: { role: string }[] };
    expect(ia.list.some((x) => x.role === "institute_admin")).toBe(true);
    const audit = (await rpc(HOD, "adm_audit", ["ECE"])) as { action: string; actor: string }[];
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["appoint", "revoke", "view_student", "view_teacher", "settings"]));
    expect(audit.some((a) => a.action === "refused")).toBe(true);
    expect(((await rpc(IA, "adm_audit", ["CSE"])) as { action: string }[]).map((a) => a.action)).toContain("appoint");
    // the HoD's log never shows the other department's appointment
    expect(((await rpc(HOD, "adm_audit", ["ECE"])) as { subject: string }[]).some((a) => a.subject === T3)).toBe(false);
  });

  it("lets an operator switch the two-step rule off for a pilot, and nothing else", async () => {
    await sql("update public.app_settings set value = 'false'::jsonb where key = 'admin_require_2fa'");
    expect(((await rpc(HOD, "adm_overview", ["ECE", Y], "aal1")) as { students: number }).students).toBe(7);
    expect(await rpc(OTHER, "adm_overview", ["ECE", Y], "aal1")).toEqual({ denied: "not_admin" });
    await sql("update public.app_settings set value = 'true'::jsonb where key = 'admin_require_2fa'");
  });
});
