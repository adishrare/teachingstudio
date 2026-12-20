/**
 * Migration 079: Creative Design (student idea groups, tagged teachers as supervisors, needs list, sponsor, join requests, notes).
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

async function as<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  await sql("begin");
  try {
    await sql("set local role authenticated");
    await sql("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)", [userId, JSON.stringify({ sub: userId, aal: "aal1" })]);
    const out = await fn();
    await sql("commit");
    return out;
  } catch (e) {
    await sql("rollback");
    throw e;
  }
}
const rpc = (user: string, fn: string, args: unknown[] = []) =>
  as(user, async () => (await sql(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args)).rows[0].r) as Promise<R>;
const signUp = async (email: string, name: string) =>
  (await sql("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [email, JSON.stringify({ full_name: name })])).rows[0].id as string;

d("Creative Design (migration 079)", () => {
  let T: string, T2: string, S1: string, S2: string, S3: string, S4: string, P: string;
  const save = (u: string, over: Partial<Record<string, unknown>> = {}, teachers: string[] = [T]) =>
    rpc(u, "creative_save", [over.id ?? null, over.title ?? "Solar tracker", over.summary ?? "Tracks the sun", over.description ?? "", over.field ?? "Embedded", over.dept ?? "ECE",
      over.sponsor ?? "self", over.sponsorName ?? "", over.visibility ?? "institute", over.months ?? 6, teachers]);
  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db; dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('t@i.edu', 'teacher'), ('t2@i.edu', 'teacher')");
    T = await signUp("t@i.edu", "Dr T"); T2 = await signUp("t2@i.edu", "Dr T2");
    S1 = await signUp("s1@i.edu", "Stu One"); S2 = await signUp("s2@i.edu", "Stu Two"); S3 = await signUp("s3@i.edu", "Stu Three"); S4 = await signUp("s4@i.edu", "Stu Four");
    await sql("update public.profiles set role = 'student' where id in ($1, $2, $3, $4)", [S1, S2, S3, S4]);
    await sql("update public.profiles set department = 'ECE' where id = $1", [T]);
    await sql("update public.profiles set department = 'CSE' where id = $1", [T2]);
    let n = 0;
    for (const [u, name] of [[S1, "Stu One"], [S2, "Stu Two"], [S3, "Stu Three"], [S4, "Stu Four"]] as const) {
      n += 1;
      await sql("insert into public.students (user_id, name, institute_roll_no, university_roll_no, email, created_by) values ($1, $2, $3, $3, $4, $5)", [u, name, `R${n}`, `s${n}@i.edu`, T]);
    }
  });
  afterAll(async () => { await db?.end(); await dropDb?.(); });

  it("knows who is a student and who is a teacher, and lists teachers to tag", async () => {
    expect((await rpc(S1, "creative_who")).role).toBe("student");
    expect((await rpc(T, "creative_who")).role).toBe("teacher");
    const t = (await rpc(S1, "creative_teachers")).teachers as R[];
    expect(t.map((x) => x.name).sort()).toEqual(["Dr T", "Dr T2"]);
    expect(t.find((x) => x.name === "Dr T")?.department).toBe("ECE");
  });

  it("a student creates a project; the tagged teacher is a supervisor at once and sees it", async () => {
    const r = await save(S1);
    expect(r.ok).toBe(true); P = r.id;
    const mine = (await rpc(T, "creative_list", ["mine"])).projects as R[];
    expect(mine.map((p) => p.title)).toEqual(["Solar tracker"]);
    expect(mine[0]!.myRole).toBe("supervisor");
    const g = await rpc(T, "creative_get", [P]);
    expect(g.members.map((m: R) => `${m.name}:${m.role}`)).toEqual(["Stu One:lead"]);
    expect(g.supervisors.map((s: R) => s.name)).toEqual(["Dr T"]);
    expect((await rpc(T2, "creative_list", ["mine"])).projects).toEqual([]);
  });

  it("checks the sponsor and the people tagged", async () => {
    expect((await save(S1, { sponsor: "industry", sponsorName: "" })).error).toBe("sponsor_name");
    expect((await save(S1, { sponsor: "other" })).error).toBe("sponsor");
    expect((await save(S1, { title: "ab" })).error).toBe("title");
    expect((await save(S1, {}, [S2])).error).toBe("bad_teacher");
    const tIdea = await rpc(T, "creative_save", [null, "Teacher idea", "", "", "", "", "self", "", "private", null, []]); // teachers may start projects too (migration 080)
    expect(tIdea.ok).toBe(true);
    expect((await rpc(T, "creative_delete", [tIdea.id])).ok).toBe(true);
    const ok = await save(S1, { title: "Smart gate", sponsor: "industry", sponsorName: "Acme Ltd", visibility: "private" }, [T, T2]);
    expect(ok.ok).toBe(true);
    const g = await rpc(S1, "creative_get", [ok.id]);
    expect(g.project.sponsorType).toBe("industry"); expect(g.project.sponsorName).toBe("Acme Ltd");
    expect(g.supervisors).toHaveLength(2);
  });

  it("a private project is invisible to people outside it; an open one is readable but not its notes", async () => {
    const priv = (await rpc(S1, "creative_list", ["mine"])).projects.find((p: R) => p.title === "Smart gate").id;
    expect((await rpc(S2, "creative_get", [priv])).error).toBe("not_found");
    expect(((await rpc(S2, "creative_list", ["open"])).projects as R[]).map((p) => p.title)).toEqual(["Solar tracker"]);
    expect((await rpc(S2, "creative_get", [P])).project.title).toBe("Solar tracker");
    await rpc(S1, "creative_note_add", [P, "First sketch done"]);
    expect((await rpc(S2, "creative_get", [P])).notes).toEqual([]);
    expect((await rpc(S1, "creative_get", [P])).notes).toHaveLength(1);
  });

  it("join requests: a student asks, the lead or a supervisor accepts, then the name is in the member list", async () => {
    expect((await rpc(S2, "creative_join", [P, "CSE", "I can code the controller"])).ok).toBe(true);
    expect((await rpc(S2, "creative_join", [P, "CSE", ""])).error).toBe("already");
    expect((await rpc(S3, "creative_respond", [P, S2, true])).error).toBe("not_allowed");
    const asLead = await rpc(S1, "creative_get", [P]);
    expect(asLead.members.find((m: R) => m.name === "Stu Two")).toMatchObject({ status: "requested", department: "CSE", message: "I can code the controller" });
    expect((await rpc(S3, "creative_get", [P])).members.map((m: R) => m.name)).toEqual(["Stu One"]); // a pending request is not public
    expect((await rpc(T, "creative_who")).pendingRequests).toBe(1);
    expect((await rpc(T, "creative_respond", [P, S2, true])).ok).toBe(true);
    expect((await rpc(S3, "creative_get", [P])).members.map((m: R) => `${m.name}:${m.department}`)).toEqual(["Stu One:ECE", "Stu Two:CSE"]);
    expect((await rpc(S3, "creative_join", [P, "EE", ""])).ok).toBe(true);
    expect((await rpc(S1, "creative_respond", [P, S3, false])).ok).toBe(true);
    expect((await rpc(S1, "creative_get", [P])).members.map((m: R) => m.name)).toEqual(["Stu One", "Stu Two"]);
    expect((await rpc(T, "creative_join", [P, "", ""])).error).toBe("students_only");
  });

  it("the needs list is edited by participants only and keeps what it is given", async () => {
    const needs = [{ item: "Servo motor", kind: "component", qty: 2 }, { item: "Oscilloscope", kind: "instrument", qty: 1, status: "arranged", note: "Lab 3" }, { item: "   " }];
    expect((await rpc(S3, "creative_needs_save", [P, JSON.stringify(needs)])).error).toBe("not_allowed");
    expect((await rpc(S2, "creative_needs_save", [P, JSON.stringify(needs)])).ok).toBe(true);
    const g = await rpc(T, "creative_get", [P]);
    expect(g.needs).toEqual([{ item: "Servo motor", kind: "component", qty: 2, status: "needed", note: "" }, { item: "Oscilloscope", kind: "instrument", qty: 1, status: "arranged", note: "Lab 3" }]);
  });

  it("teachers offer to supervise and step down; the lead edits and removes a tagged teacher", async () => {
    expect((await rpc(T2, "creative_supervise", [P, true])).ok).toBe(true);
    expect((await rpc(S1, "creative_get", [P])).supervisors.map((s: R) => s.name)).toEqual(["Dr T", "Dr T2"]);
    expect((await rpc(S2, "creative_supervise", [P, true])).error).toBe("teachers_only");
    expect((await rpc(T2, "creative_supervise", [P, false])).ok).toBe(true);
    expect((await save(S2, { id: P })).error).toBe("not_allowed");
    expect((await save(S1, { id: P, title: "Solar tracker v2" }, [])).ok).toBe(true);
    const g = await rpc(S1, "creative_get", [P]);
    expect(g.project.title).toBe("Solar tracker v2"); expect(g.supervisors).toEqual([]);
    expect(((await rpc(T, "creative_list", ["mine"])).projects as R[]).some((p) => p.id === P)).toBe(false);
  });

  it("status, leaving and deleting follow the roles", async () => {
    expect((await rpc(S2, "creative_set_status", [P, "active"])).error).toBe("not_allowed");
    expect((await rpc(S4, "creative_set_status", [P, "closed"])).error).toBe("not_allowed"); // a stranger
    expect((await rpc(S4, "creative_note_add", [P, "hello"])).error).toBe("not_allowed");
    expect((await rpc(S1, "creative_set_status", [P, "active"])).ok).toBe(true);
    expect((await rpc(S1, "creative_leave", [P])).error).toBe("lead_cannot_leave");
    expect((await rpc(S2, "creative_leave", [P])).ok).toBe(true);
    expect((await rpc(S2, "creative_get", [P])).me.role).toBeNull();
    expect((await rpc(S2, "creative_delete", [P])).error).toBe("not_allowed");
    expect((await rpc(S1, "creative_set_status", [P, "bogus"])).error).toBe("status");
    expect((await rpc(S1, "creative_delete", [P])).ok).toBe(true);
    expect((await rpc(S1, "creative_get", [P])).error).toBe("not_found");
  });

  it("a teacher starts a project and adds students of their own classes; students then add others; they appear only in the project and the teacher's Creative list", async () => {
    const ay = (await sql("insert into public.academic_years (teacher_id, label) values ($1, '2026-2027') returning id", [T])).rows[0].id;
    const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, $2, 'Odd', '2026-07-15') returning id", [ay, T])).rows[0].id;
    const course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, $2, 'EM', 'EC501', 5, 3) returning id", [sem, T])).rows[0].id;
    const st1 = (await sql("select id from public.students where user_id = $1", [S1])).rows[0].id;
    await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [course, st1]);

    const made = await rpc(T, "creative_save", [null, "Gesture glove", "Control a robot arm", "", "Robotics", "ECE", "institute", "", "institute", 4, []]);
    expect(made.ok).toBe(true);
    const Q = made.id as string;
    const g = await rpc(T, "creative_get", [Q]);
    expect(g.project.owner).toBe(true); expect(g.me.role).toBe("supervisor"); expect(g.supervisors.map((x: R) => x.name)).toEqual(["Dr T"]);

    // The teacher sees only students of their own classes
    const found = (await rpc(T, "creative_student_search", [Q, ""])).students as R[];
    expect(found.map((x) => x.name)).toEqual(["Stu One"]);
    expect(found[0]!.classes).toBe("EC501"); expect(found[0]!.label).toBe("R1");
    expect((await rpc(T, "creative_add_students", [Q, [S2]])).error).toBe("not_your_class");
    expect((await rpc(T2, "creative_add_students", [Q, [S1]])).error).toBe("not_allowed");
    expect((await rpc(T, "creative_add_students", [Q, [T2]])).error).toBe("bad_student");
    expect((await rpc(T, "creative_add_students", [Q, [S1]])).ok).toBe(true);
    expect(((await rpc(S1, "creative_list", ["mine"])).projects as R[]).map((x) => x.title)).toContain("Gesture glove");

    // A student member adds a student from anywhere; the search needs two letters and leaves out people already in
    expect((await rpc(S1, "creative_student_search", [Q, "s"])).students).toEqual([]);
    const names = ((await rpc(S1, "creative_student_search", [Q, "stu"])).students as R[]).map((x) => x.name);
    expect(names).toEqual(["Stu Four", "Stu Three", "Stu Two"]);
    expect((await rpc(S1, "creative_add_students", [Q, [S2]])).ok).toBe(true);
    expect((await rpc(S3, "creative_add_students", [Q, [S4]])).error).toBe("not_allowed");

    // The teacher's separate list: both students, and which one is not in their class
    const mine = (await rpc(T, "creative_my_students")).students as R[];
    expect(mine.map((x) => `${x.name}:${x.inMyClass}`)).toEqual(["Stu One:true", "Stu Two:false"]);
    expect(mine[1]!.projects.map((x: R) => x.title)).toEqual(["Gesture glove"]);
    expect((await rpc(S1, "creative_my_students")).error).toBe("teachers_only");
    // ...and the class list of the teacher is untouched
    expect(Number((await sql("select count(*) from public.course_enrollments where course_id = $1", [course])).rows[0].count)).toBe(1);

    // Owner rules: only the teacher who started it edits or deletes it, and cannot leave
    expect((await rpc(S1, "creative_save", [Q, "Hacked", "", "", "", "", "self", "", "institute", null, []])).error).toBe("not_allowed");
    expect((await rpc(S1, "creative_delete", [Q])).error).toBe("not_allowed");
    expect((await rpc(T, "creative_leave", [Q])).error).toBe("lead_cannot_leave");
    expect((await rpc(T, "creative_supervise", [Q, false])).error).toBe("lead_cannot_leave");
    expect((await rpc(S2, "creative_leave", [Q])).ok).toBe(true);
    const edited = await rpc(T, "creative_save", [Q, "Gesture glove v2", "", "", "Robotics", "ECE", "self", "", "institute", 4, [T2]]);
    expect(edited.ok).toBe(true);
    expect((await rpc(T, "creative_get", [Q])).supervisors.map((x: R) => x.name)).toEqual(["Dr T", "Dr T2"]); // the owner stays a supervisor
    expect((await rpc(T, "creative_delete", [Q])).ok).toBe(true);
  });

  it("the supervisor list puts the teachers who teach the student first, and counts admins who teach", async () => {
    const IA = await signUp("ia2@i.edu", "Inst Admin");
    await sql("update public.profiles set role = 'institute_admin', department = 'ECE' where id = $1", [IA]);
    // S1 is enrolled with T (set up in the test above); S2 is with nobody. Courses of T2 enrol S2.
    const ay = (await sql("select id from public.academic_years limit 1")).rows[0].id;
    const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, $2, 'Even', '2027-01-15') returning id", [ay, T2])).rows[0].id;
    const course2 = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, $2, 'DSP', 'EC601', 6, 3) returning id", [sem, T2])).rows[0].id;
    await sql("insert into public.course_enrollments (course_id, student_id) select $1, id from public.students where user_id = $2", [course2, S2]);
    const as1 = (await rpc(S1, "creative_teachers")).teachers as R[];
    expect(as1.map((x) => `${x.name}:${x.teachesMe}`)).toEqual(["Dr T:true", "Dr T2:false", "Inst Admin:false"]);
    const as2 = (await rpc(S2, "creative_teachers")).teachers as R[];
    expect(as2.map((x) => `${x.name}:${x.teachesMe}`)).toEqual(["Dr T2:true", "Dr T:false", "Inst Admin:false"]);
    expect((await rpc(IA, "creative_who")).role).toBe("teacher");
    expect((await rpc(S3, "creative_teachers")).teachers.every((x: R) => x.teachesMe === false)).toBe(true);
  });

  it("the tables are closed to direct reads and writes", async () => {
    await expect(as(S1, async () => sql("select * from public.creative_projects"))).rejects.toThrow(/permission denied/);
    await expect(as(S1, async () => sql("insert into public.creative_notes (project_id, user_id, body) values (gen_random_uuid(), $1, 'x')", [S1]))).rejects.toThrow(/permission denied/);
  });
});
