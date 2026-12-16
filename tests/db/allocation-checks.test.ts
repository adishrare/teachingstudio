/**
 * Migration 064: allocation checks (offerings without a course, roster students not enrolled, students missing from a subject) and lab groups.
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

d("Allocation checks (migration 064)", () => {
  let HOD: string, T2: string, OTHER: string;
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
    db = fresh.db; dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) select e, 'teacher' from unnest(array['hod@i.edu','t2@i.edu','other@i.edu']) e");
    HOD = await signUp("hod@i.edu", "Dr HoD"); T2 = await signUp("t2@i.edu", "Dr Two"); OTHER = await signUp("other@i.edu", "Dr Other");
    await sql("update public.profiles set department = 'ECE' where id in ($1, $2)", [HOD, T2]);
    await sql("update public.profiles set department = 'CSE' where id = $1", [OTHER]);
    await sql("select public.adm_provision('hod@i.edu', 'dept_admin', 'ECE')");
    const c1 = await makeCourse(HOD, "EC501", "A", ["R1", "R2", "R3"], [10, 20, 30]);
    await makeCourse(T2, "EC502", "A", ["R1", "R2"], [10, 20]);
    // a lab group in EC501 containing R1 and R2
    const ids = (await sql("select id from public.students where institute_roll_no in ('R1','R2') and created_by = $1", [HOD])).rows.map((r) => r.id);
    await sql("insert into public.student_groups (course_id, name, kind, student_ids, lab_day, lab_time, room) values ($1, 'Group 1', 'lab', $2, 'Tue', '2-5', 'L-204')", [c1, ids]);
    await sql("insert into public.course_offerings (department, academic_year, semester_no, course_code, course_name, section) values ('ECE', $1, 5, 'EC503', 'Unassigned subject', 'A')", [Y]);
    await sql("insert into public.student_roster (department, institute_roll_no, name, semester_no, section) values ('ECE', 'R9', 'Roster only', 5, 'A'), ('ECE', 'R1', 'Student R1', 5, 'A')");
  });
  afterAll(async () => { await db?.end(); await dropDb?.(); });

  it("is for admins of the department only", async () => {
    expect(await rpc(OTHER, "adm_allocation_checks", ["ECE", Y])).toEqual({ denied: "not_admin" });
    expect(await rpc(HOD, "adm_allocation_checks", ["CSE", Y])).toEqual({ denied: "department" });
    expect(await rpc(HOD, "adm_student_groups", ["ECE", Y, "r1"], "aal1")).toEqual({ denied: "two_step" });
  });
  it("flags offerings without a course, roster students in no course, and students missing from a subject", async () => {
    const x = (await rpc(HOD, "adm_allocation_checks", ["ECE", Y])) as R;
    expect(x.offeringsWithoutCourse).toEqual([{ code: "EC503", name: "Unassigned subject", semester: 5, section: "A" }]);
    expect(x.rosterNotEnrolled.map((s: R) => s.roll)).toEqual(["r9"]);
    expect(x.missingFromSubject).toEqual([expect.objectContaining({ roll: "r3", missing: ["EC502"] })]);
  });
  it("lists the lab groups of one student", async () => {
    const g = (await rpc(HOD, "adm_student_groups", ["ECE", Y, "R1"])) as R[];
    expect(g).toEqual([expect.objectContaining({ code: "EC501", group: "Group 1", day: "Tue", room: "L-204" })]);
    expect(await rpc(HOD, "adm_student_groups", ["ECE", Y, "r3"])).toEqual([]);
  });
});
