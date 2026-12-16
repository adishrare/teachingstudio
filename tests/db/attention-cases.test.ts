/**
 * Migration 063: students needing attention, the plan and the teacher remedial inbox (DA-24 to DA-28).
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

d("Attention cases and remedial inbox (migration 063)", () => {
  let HOD: string, T2: string, IA: string, OTHER: string, STU: string;
  const Y = "2026-2027";
  const by = (list: R[], roll: string) => list.find((c) => c.roll === roll) as R;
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
    await sql("insert into public.role_grants (email, role) select e, 'teacher' from unnest(array['hod@i.edu','t2@i.edu','ia@i.edu','other@i.edu']) e");
    HOD = await signUp("hod@i.edu", "Dr HoD");
    T2 = await signUp("t2@i.edu", "Dr Two");
    IA = await signUp("ia@i.edu", "Inst Admin");
    OTHER = await signUp("other@i.edu", "Dr Other");
    STU = await signUp("stu@i.edu", "A Student");
    await sql("update public.profiles set department = 'ECE' where id in ($1, $2)", [HOD, T2]);
    await sql("update public.profiles set department = 'CSE' where id = $1", [OTHER]);
    await sql("update public.profiles set role = 'student' where id = $1", [STU]);
    await makeCourse(HOD, "EC501", "A", ["R1", "R2", "R3", "R4", "R5", "R6", "R7"], [10, 40, 50, 60, 70, 95, 80]);
    await makeCourse(T2, "EC502", "A", ["R1", "R2", "R3", "R4", "R5", "R6"], [20, 45, 55, 65, 75, 90]);
    await sql("select public.adm_provision('hod@i.edu', 'dept_admin', 'ECE')");
    await sql("select public.adm_provision('ia@i.edu', 'institute_admin')");
  });
  afterAll(async () => { await db?.end(); await dropDb?.(); });

  let caseId: string;
  it("only admins of the department can find or read cases", async () => {
    expect(await rpc(STU, "adm_attention_refresh", ["ECE", Y])).toEqual({ denied: "not_admin" });
    expect(await rpc(OTHER, "adm_attention", ["ECE", Y])).toEqual({ denied: "not_admin" });
    expect(await rpc(HOD, "adm_attention", ["CSE", Y])).toEqual({ denied: "department" });
    expect(await rpc(HOD, "adm_attention_refresh", ["ECE", Y], "aal1")).toEqual({ denied: "two_step" });
    await expect(as(HOD, "aal2", async () => sql("select * from public.attention_cases"))).rejects.toThrow(/permission denied/);
    await expect(as(T2, "aal2", async () => sql("select * from public.remedial_requests"))).rejects.toThrow(/permission denied/);
  });

  it("finds a student weak in two subjects as special attention and one with low attendance", async () => {
    expect(await rpc(HOD, "adm_attention_refresh", ["ECE", Y])).toMatchObject({ ok: true });
    const list = (await rpc(HOD, "adm_attention", ["ECE", Y])) as R[];
    expect(by(list, "r1")).toMatchObject({ category: "special", status: "proposed" });
    expect(by(list, "r1").evidence.subjects).toHaveLength(2);
    expect(by(list, "r4")).toMatchObject({ category: "attendance" });
    caseId = by(list, "r1").id;
    // running again does not duplicate
    await rpc(HOD, "adm_attention_refresh", ["ECE", Y]);
    expect(((await rpc(HOD, "adm_attention", ["ECE", Y])) as R[]).filter((c) => c.roll === "r1")).toHaveLength(1);
  });

  it("the AI input carries no name, roll number, email or teacher", async () => {
    const x = (await rpc(HOD, "adm_attention_ai_input", [caseId])) as R;
    const text = JSON.stringify(x);
    expect(x.ok).toBe(true);
    expect(text).not.toMatch(/Student R1|r1@|"r1"|Dr Two|Dr HoD|teacher/i);
    expect(x.subjects).toHaveLength(2);
    expect(await rpc(OTHER, "adm_attention_ai_input", [caseId])).toEqual({ denied: "not_admin" });
  });

  it("approval sends a request to each teacher, who sees only their own and must give a reason to decline", async () => {
    const list = (await rpc(HOD, "adm_attention", ["ECE", Y])) as R[];
    const subs = by(list, "r1").evidence.subjects as R[];
    const reqs = [...subs.map((s) => ({ courseId: s.courseId, note: `Please help with ${s.code}` })), { courseId: subs[0]!.courseId, note: "" }];
    expect(await rpc(OTHER, "adm_attention_approve", [caseId, "plan", JSON.stringify(reqs), true, false, false])).toEqual({ denied: "not_admin" });
    expect(await rpc(HOD, "adm_attention_approve", [caseId, "Weekly doubt class", JSON.stringify(reqs), true, false, false])).toEqual({ ok: true, requests: 2 });
    // a second approval does not repeat open requests
    expect(await rpc(HOD, "adm_attention_approve", [caseId, "Weekly doubt class", JSON.stringify(reqs), true, false, false])).toEqual({ ok: true, requests: 0 });
    const mine = (await rpc(T2, "my_remedial_requests")) as R[];
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ code: "EC502", roll: "r1", status: "sent" });
    expect(JSON.stringify(mine)).not.toMatch(/special|category|slow/i);
    expect(await rpc(OTHER, "my_remedial_requests")).toEqual([]);
    expect(await rpc(T2, "remedial_respond", [mine[0]!.id, "decline", ""])).toMatchObject({ ok: false, error: "reason" });
    expect(await rpc(HOD, "remedial_respond", [mine[0]!.id, "accept", ""])).toMatchObject({ ok: false, error: "not_yours" });
    expect(await rpc(T2, "remedial_respond", [mine[0]!.id, "decline", "Clash with lab hours"])).toEqual({ ok: true });
    expect(await rpc(T2, "remedial_respond", [mine[0]!.id, "accept", ""])).toMatchObject({ ok: false, error: "answered" });
    const row = (((await rpc(HOD, "adm_attention", ["ECE", Y])) as R[]).find((c) => c.id === caseId) as R);
    expect(row.status).toBe("approved");
    expect(row.requests.map((q: R) => q.status).sort()).toEqual(["declined", "sent"]);
  });

  it("closes an approved case once the student recovers, and can be closed or dismissed by hand", async () => {
    // lift R1's marks above the class in both subjects
    await sql("update public.test_marks m set marks_obtained = 99 from public.students s where s.id = m.student_id and s.institute_roll_no = 'R1'");
    await sql("update public.attendance_entries e set present = true from public.students s where s.id = e.student_id and s.institute_roll_no in ('R1', 'R4')");
    const r = (await rpc(HOD, "adm_attention_refresh", ["ECE", Y])) as R;
    expect(r.recovered).toBeGreaterThanOrEqual(1);
    const list = (await rpc(HOD, "adm_attention", ["ECE", Y])) as R[];
    expect(by(list, "r1")).toMatchObject({ status: "closed", closedReason: "Results recovered" });
    expect(by(list, "r4").status).toBe("dismissed");
    expect(await rpc(HOD, "adm_attention_close", [caseId, "again", false])).toMatchObject({ ok: false, error: "closed" });
    const log = (await sql("select action from public.admin_audit_log where action like 'attention_%'")).rows.map((x) => x.action);
    expect(log).toEqual(expect.arrayContaining(["attention_refresh", "attention_approve"]));
  });

  it("credits weight the combined score", async () => {
    await sql("update public.courses set theory_credits = 4 where code = 'EC501'");
    await sql("update public.courses set theory_credits = 1 where code = 'EC502'");
    const rows = (await rpc(HOD, "adm_students", ["ECE", Y])) as R[];
    expect(rows.find((x) => x.roll === "r6")?.combined).not.toBeNull();
  });
});
