/** Migration 052: student requests (ST-3 phone change, ST-8 correction and deletion). Runs only when TEST_DATABASE_URL is set. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip;
let db: Client;
let dropDb: (() => Promise<void>) | undefined;
const sql = (text: string, params: unknown[] = []) => db.query(text, params);
async function as<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  await sql("begin");
  try {
    await sql("set local role authenticated");
    await sql("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    const out = await fn();
    await sql("commit");
    return out;
  } catch (e) {
    await sql("rollback");
    throw e;
  }
}
const call = (user: string, fn: string, args: unknown[] = []) =>
  as(user, async () => (await sql(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args)).rows[0].r);
const signUp = async (email: string, name: string) =>
  (await sql("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [email, JSON.stringify({ full_name: name })])).rows[0].id as string;
const face = Array.from({ length: 128 }, (_, i) => Math.sin(i * 0.7) * 0.2);

d("Student requests (migration 052)", () => {
  let T: string, T2: string, A: string, B: string, course: string;
  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('t1@institute.edu.in','teacher'), ('t2@institute.edu.in','teacher')");
    T = await signUp("t1@institute.edu.in", "Dr One");
    T2 = await signUp("t2@institute.edu.in", "Dr Two");
    A = await signUp("sta@institute.edu.in", "Student A");
    B = await signUp("stb@institute.edu.in", "Student B");
    await as(T, async () => {
      const ay = await sql("insert into public.academic_years (teacher_id, label) values (auth.uid(), '2026-2027') returning id");
      const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, auth.uid(), 'Odd', '2026-07-15') returning id", [ay.rows[0].id])).rows[0].id;
      course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, auth.uid(), 'Signals', 'EC501', 5, 3) returning id", [sem])).rows[0].id;
      const id = (await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ('Student A','R-a','U-a','sta@institute.edu.in', auth.uid()) returning id")).rows[0].id;
      await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [course, id]);
    });
  });
  afterAll(async () => {
    await db?.end();
    await dropDb?.();
  });

  it("the table is closed to clients; only students make requests, one open per kind", async () => {
    await expect(as(A, async () => sql("select * from public.student_requests"))).rejects.toThrow(/permission denied/);
    expect(await call(T, "student_request_create", ["phone_change", ""])).toMatchObject({ ok: false, error: "not_student" });
    expect(await call(A, "student_request_create", ["phone_change", "Lost my phone"])).toMatchObject({ ok: true });
    expect(await call(A, "student_request_create", ["phone_change", ""])).toMatchObject({ ok: false, error: "already_open" });
    expect(await call(A, "student_request_create", ["deletion", "x"])).toMatchObject({ ok: false, error: "message" });
    expect(await call(A, "student_request_create", ["bogus", "xxxxxx"])).toMatchObject({ ok: false, error: "kind" });
    expect(await call(A, "student_request_create", ["correction", "My roll number is wrong"])).toMatchObject({ ok: true });
    expect(((await call(A, "student_requests_mine")) as unknown[]).length).toBe(2);
  });

  it("only a teacher of the student sees and answers; approving a phone change frees the phone", async () => {
    await sql("insert into public.face_enrolments (user_id, embedding, model, device_hash, status) values ($1, $2, 'm', encode(sha256(convert_to('phone-1-aaaaaaaaaaaaaaaaaaaa','UTF8')),'hex'), 'approved')", [A, face]);
    const mine = (await call(T, "teacher_student_requests")) as { id: string; kind: string; student: string; roll: string; courses: string[] }[];
    expect(mine.map((x) => x.kind).sort()).toEqual(["correction", "phone_change"]);
    expect(mine[0]!.student).toBe("Student A");
    expect(mine[0]!.courses).toEqual(["EC501"]);
    expect(await call(T2, "teacher_student_requests")).toEqual([]);
    expect(await call(B, "student_requests_mine")).toEqual([]);
    const phone = mine.find((x) => x.kind === "phone_change")!;
    await expect(call(T2, "teacher_student_request_decide", [phone.id, "approve", ""])).rejects.toThrow(/teacher of this student/);
    await expect(call(A, "teacher_student_request_decide", [phone.id, "approve", ""])).rejects.toThrow(/teacher of this student/);
    expect(await call(A, "face_my_status", ["phone-1-aaaaaaaaaaaaaaaaaaaa"])).toMatchObject({ phoneReset: false });
    expect(await call(T, "teacher_student_request_decide", [phone.id, "approve", "Go ahead"])).toEqual({ ok: true });
    expect(await call(A, "face_my_status", ["phone-9-aaaaaaaaaaaaaaaaaaaa"])).toMatchObject({ phoneReset: true });
    expect(await call(T, "teacher_student_request_decide", [phone.id, "approve", ""])).toMatchObject({ ok: false, error: "not_open" });
    const corr = mine.find((x) => x.kind === "correction")!;
    expect(await call(T, "teacher_student_request_decide", [corr.id, "decline", "Please bring your ID card"])).toEqual({ ok: true });
    const list = (await call(A, "student_requests_mine")) as { kind: string; status: string; response: string }[];
    expect(list.find((x) => x.kind === "correction")).toMatchObject({ status: "declined", response: "Please bring your ID card" });
    expect(list.find((x) => x.kind === "phone_change")).toMatchObject({ status: "approved" });
    // after an answer the student may ask again
    expect(await call(A, "student_request_create", ["phone_change", ""])).toMatchObject({ ok: true });
  });
});
