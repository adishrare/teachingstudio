/**
 * Migration 065: a student's combined Bloom's profile and subject-wise response time (DA-16, DA-17).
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

d("Student profile across subjects (migration 065)", () => {
  let HOD: string, OTHER: string;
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
    await sql("insert into public.role_grants (email, role) select e, 'teacher' from unnest(array['hod@i.edu','other@i.edu']) e");
    HOD = await signUp("hod@i.edu", "Dr HoD"); OTHER = await signUp("other@i.edu", "Dr Other");
    await sql("update public.profiles set department = 'ECE' where id = $1", [HOD]);
    await sql("update public.profiles set department = 'CSE' where id = $1", [OTHER]);
    await sql("select public.adm_provision('hod@i.edu', 'dept_admin', 'ECE')");
    const c = await makeCourse(HOD, "EC501", "A", ["R1", "R2", "R3", "R4", "R5", "R6"], [10, 20, 30, 40, 50, 60]);
    const co = (await sql("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO1', 'x', 3) returning id", [c])).rows[0].id;
    const studs = (await sql("select s.id, upper(s.institute_roll_no) as roll from public.students s join public.course_enrollments e on e.student_id = s.id where e.course_id = $1", [c])).rows;
    const qs: string[] = [];
    for (let i = 0; i < 4; i++) qs.push((await sql("insert into public.questions (course_id, co_id, text, options, correct_index, bloom_level, band, verb, time_sec) values ($1, $2, 'Q', '[\"a\",\"b\",\"c\",\"d\"]'::jsonb, 0, $3, 'LOCQ', 'apply', 30) returning id", [c, co, i < 2 ? 2 : 4])).rows[0].id);
    for (let s = 0; s < 3; s++) {
      const sess = (await sql("insert into public.ca_sessions (course_id, question_ids, state) values ($1, $2::uuid[], 'completed') returning id", [c, qs])).rows[0].id;
      for (const q of qs) for (const st of studs) {
        // R1: fast and always right; R2: slow and always wrong; others in the middle
        const fast = st.roll === "R1", slow = st.roll === "R2";
        await sql("insert into public.ca_responses (session_id, question_id, student_id, selected_option, is_correct, marks, response_time_ms, nonce) values ($1,$2,$3,$4,$5,$6,$7, gen_random_uuid()::text)",
          [sess, q, st.id, slow ? 1 : 0, !slow, slow ? 0 : 1, fast ? 3000 : slow ? 25000 : 10000 + (st.roll.charCodeAt(1) % 5) * 500]);
      }
    }
  });
  afterAll(async () => { await db?.end(); await dropDb?.(); });

  it("is for admins of the department only, and opening it is logged", async () => {
    expect(await rpc(OTHER, "adm_student_profile", ["ECE", Y, "R1"])).toEqual({ denied: "not_admin" });
    expect(await rpc(HOD, "adm_student_profile", ["CSE", Y, "R1"])).toEqual({ denied: "department" });
    expect(await rpc(HOD, "adm_student_profile", ["ECE", Y, "ZZ"])).toEqual({ denied: "not_found" });
    await rpc(HOD, "adm_student_profile", ["ECE", Y, "R1"]);
    expect((await sql("select count(*)::int as n from public.admin_audit_log where action = 'view_student_profile'")).rows[0].n).toBe(1);
  });
  it("gives FC to a fast and correct student, FW or CW to a slow and wrong one, and the Bloom accuracy", async () => {
    const a = (await rpc(HOD, "adm_student_profile", ["ECE", Y, "R1"])) as R;
    expect(a.subjects).toHaveLength(1);
    expect(a.subjects[0]).toMatchObject({ code: "EC501", answers: 12, sessions: 3, profile: "FC" });
    expect(a.profileCounts).toMatchObject({ FC: 1, CW: 0, notEnough: 0 });
    expect(a.bloom).toEqual([expect.objectContaining({ level: 2, accuracy: 100 }), expect.objectContaining({ level: 4, accuracy: 100 })]);
    const b = (await rpc(HOD, "adm_student_profile", ["ECE", Y, "R2"])) as R;
    expect(b.subjects[0].profile).toBe("CW");
    expect(b.subjects[0].medianMs).toBe(25000);
    expect(b.bloom[0].accuracy).toBe(0);
  });
  it("shows no profile on too few answers", async () => {
    await sql("delete from public.ca_responses where session_id = (select id from public.ca_sessions order by created_at limit 1)");
    await sql("delete from public.ca_sessions where id = (select id from public.ca_sessions order by created_at limit 1)");
    const a = (await rpc(HOD, "adm_student_profile", ["ECE", Y, "R1"])) as R;
    expect(a.subjects[0].profile).toBeNull();
    expect(a.profileCounts.notEnough).toBe(1);
  });

  it("marks a profile consistent when it holds in 3 of the last 4 sessions, and counts rapid guesses", async () => {
    // restore: 3 sessions were reduced to 2 by the previous test, so add a third and a fourth identical session for R1 and the class
    const c = (await sql("select id from public.courses where code = 'EC501'")).rows[0].id;
    const qs = (await sql("select id from public.questions where course_id = $1 order by created_at", [c])).rows.map((r) => r.id);
    const studs = (await sql("select s.id, upper(s.institute_roll_no) as roll from public.students s join public.course_enrollments e on e.student_id = s.id where e.course_id = $1", [c])).rows;
    for (let k = 0; k < 2; k++) {
      const sess = (await sql("insert into public.ca_sessions (course_id, question_ids, state) values ($1, $2::uuid[], 'completed') returning id", [c, qs])).rows[0].id;
      for (const q of qs) for (const st of studs) {
        const fast = st.roll === "R1", slow = st.roll === "R2";
        await sql("insert into public.ca_responses (session_id, question_id, student_id, selected_option, is_correct, marks, response_time_ms, nonce) values ($1,$2,$3,$4,$5,$6,$7, gen_random_uuid()::text)", [sess, q, st.id, slow ? 1 : 0, !slow, slow ? 0 : 1, fast ? 2000 : slow ? 25000 : 10000 + (st.roll.charCodeAt(1) % 5) * 500]);
      }
    }
    const a = (await rpc(HOD, "adm_student_profile", ["ECE", Y, "R1"])) as R;
    expect(a.subjects[0]).toMatchObject({ profile: "FC", consistent: true });
    expect(a.subjects[0].guesses).toBe(8);
    expect(a.profileCounts.possibleGuessing).toBe(1);
    const b = (await rpc(HOD, "adm_student_profile", ["ECE", Y, "R2"])) as R;
    expect(b.profileCounts.possibleGuessing).toBe(0);
  });

  it("lists duplicate records and lets only the head or institute admin resolve them", async () => {
    await makeCourse(HOD, "EC502", "A", ["R1"], [50], Y, ["different@x.in"]);
    const list = (await rpc(HOD, "adm_duplicates", ["ECE", Y])) as R[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ roll: "r1", decision: null });
    expect(await rpc(OTHER, "adm_identity_resolve", ["ECE", "r1", "same", "a@x.in", ""])).toEqual({ denied: "not_admin" });
    expect(await rpc(HOD, "adm_identity_resolve", ["ECE", "r1", "same", "", ""])).toEqual({ ok: false, error: "email" });
    expect(await rpc(HOD, "adm_identity_resolve", ["ECE", "r1", "same", "A@x.in", "Checked with the office"])).toEqual({ ok: true });
    expect(((await rpc(HOD, "adm_duplicates", ["ECE", Y])) as R[])[0]).toMatchObject({ decision: "same", canonicalEmail: "a@x.in" });
    expect(await rpc(HOD, "adm_identity_resolve", ["ECE", "r1", "different", "", "Two students"])).toEqual({ ok: true });
    expect(await rpc(HOD, "adm_identity_resolve", ["ECE", "r1", "clear", "", ""])).toEqual({ ok: true });
    expect(((await rpc(HOD, "adm_duplicates", ["ECE", Y])) as R[])[0]!.decision).toBeNull();
    await expect(as(HOD, "aal2", async () => sql("select * from public.identity_resolutions"))).rejects.toThrow(/permission denied/);
  });
});
