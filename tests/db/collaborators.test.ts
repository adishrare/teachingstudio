/**
 * Migration 034: collaborators. A teacher adds a guest to a course; the guest reads class-level metrics only, adds
 * materials and Mastery checks that wait for the teacher, writes in the forum and gives awards.
 * Runs only when TEST_DATABASE_URL is set.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const URL = process.env.TEST_DATABASE_URL;
const d = URL ? describe : describe.skip;

let db: Client;
let dropDb: (() => Promise<void>) | undefined;
const sql = (text: string, params: unknown[] = []) => db.query(text, params);

async function as<T>(userId: string | null, fn: () => Promise<T>): Promise<T> {
  await sql("begin");
  try {
    await sql("set local role authenticated");
    await sql("select set_config('request.jwt.claim.sub', $1, true)", [userId ?? ""]);
    const out = await fn();
    await sql("commit");
    return out;
  } catch (e) {
    await sql("rollback");
    throw e;
  }
}
const call = (user: string | null, fn: string, args: unknown[] = []) =>
  as(user, async () => (await sql(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args)).rows[0].r);
const signUp = async (email: string, name: string) =>
  (await sql("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [email, JSON.stringify({ full_name: name })])).rows[0].id as string;

const GUEST = { name: "Mr Rao", email: "rao@company.com", partnerType: "industry", organisation: "Acme Chips", designation: "Design lead", city: "Pune", country: "India", expertise: "Analog IC design", contributions: ["guest_lecturer", "industry_mentor"], details: { sector: "Semiconductors", size: "large" } };
const four = (text: string, correct = 1) => ({ text, options: ["one", "two", "three", "four"], correct, explanation: "because", bloom: 3 });

d("Collaborators (migration 034)", () => {
  let T: string, T2: string, A: string, B: string, C: string, G: string, course: string, collabId: string;
  let stA: string, stB: string, stC: string;

  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('ta@institute.edu.in','teacher'), ('tb@institute.edu.in','teacher')");
    T = await signUp("ta@institute.edu.in", "Dr Teacher");
    T2 = await signUp("tb@institute.edu.in", "Dr Other");
    A = await signUp("sta@institute.edu.in", "Student A");
    B = await signUp("stb@institute.edu.in", "Student B");
    C = await signUp("stc@institute.edu.in", "Student C");
    await as(T, async () => {
      const ay = await sql("insert into public.academic_years (teacher_id, label) values (auth.uid(), '2026-2027') returning id");
      const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, auth.uid(), 'Odd', '2026-07-15') returning id", [ay.rows[0].id])).rows[0].id;
      course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, auth.uid(), 'Signals', 'EC501', 5, 3) returning id", [sem])).rows[0].id;
      const ids: string[] = [];
      for (const n of ["a", "b", "c"]) {
        const id = (await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ($1,$2,$3,$4, auth.uid()) returning id", [`Student ${n.toUpperCase()}`, `R-${n}`, `U-${n}`, `st${n}@institute.edu.in`])).rows[0].id;
        await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [course, id]);
        ids.push(id);
      }
      [stA, stB, stC] = ids as [string, string, string];
    });
  });
  afterAll(async () => {
    await db?.end();
    await dropDb?.();
  });

  it("keeps the collaborator and award tables out of every client's reach", async () => {
    await expect(as(T, async () => sql("select * from public.course_collaborators"))).rejects.toThrow(/permission denied/);
    await expect(as(A, async () => sql("select * from public.student_awards"))).rejects.toThrow(/permission denied/);
  });

  it("lets only the course teacher add a collaborator, and checks the details", async () => {
    await expect(call(T2, "collab_save", [course, GUEST])).rejects.toThrow(/course teacher/);
    expect(await call(T, "collab_save", [course, { ...GUEST, email: "nonsense" }])).toMatchObject({ ok: false, error: "email" });
    expect(await call(T, "collab_save", [course, { ...GUEST, name: "" }])).toMatchObject({ ok: false, error: "name" });
    expect(await call(T, "collab_save", [course, { ...GUEST, partnerType: "alien" }])).toMatchObject({ ok: false, error: "type" });
    expect(await call(T, "collab_save", [course, { ...GUEST, website: "ftp://x" }])).toMatchObject({ ok: false, error: "website" });
    expect(await call(T, "collab_save", [course, { ...GUEST, startsOn: "2026-09-01", endsOn: "2026-08-01" }])).toMatchObject({ ok: false, error: "dates" });
    expect(await call(T, "collab_save", [course, { ...GUEST, email: "sta@institute.edu.in" }])).toMatchObject({ ok: false, error: "student" });
    expect(await call(T, "collab_save", [course, { ...GUEST, email: "ta@institute.edu.in" }])).toMatchObject({ ok: false, error: "self" });
    const r = (await call(T, "collab_save", [course, GUEST])) as { ok: boolean; id: string; status: string };
    expect(r).toMatchObject({ ok: true, status: "invited" });
    collabId = r.id;
    expect(await call(T, "collab_save", [course, GUEST])).toMatchObject({ ok: false, error: "duplicate" });
    const list = (await call(T, "collab_list", [course])) as { name: string; registered: boolean; contributions: string[]; details: { sector: string } }[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: "Mr Rao", registered: false, contributions: ["guest_lecturer", "industry_mentor"], details: { sector: "Semiconductors" } });
    await expect(call(T2, "collab_list", [course])).rejects.toThrow(/course teacher/);
  });

  it("makes the invited person a collaborator account when they register, even from outside the institute's email domain", async () => {
    await sql("update public.app_settings set value = '[\"institute.edu.in\"]'::jsonb where key = 'allowed_email_domains'");
    await expect(signUp("random@gmail.com", "Random")).rejects.toThrow(/institute email/);
    G = await signUp("rao@company.com", "Mr Rao");
    const p = (await sql("select role::text as role from public.profiles where id = $1", [G])).rows[0];
    expect(p.role).toBe("collaborator");
    expect(((await sql("select status, user_id from public.course_collaborators where id = $1", [collabId])).rows[0])).toMatchObject({ status: "active", user_id: G });
    const mine = (await call(G, "collab_my_courses")) as { courseId: string; code: string; teacher: string }[];
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ courseId: course, code: "EC501", teacher: "Dr Teacher" });
    // a collaborator is not a teacher
    expect(((await sql("select public.can_teach() as ok")).rows[0]).ok).toBe(false);
    await sql("update public.app_settings set value = '[]'::jsonb where key = 'allowed_email_domains'");
  });

  it("shows class-level metrics only to the collaborator, and hides figures from fewer than 3 students", async () => {
    await expect(call(A, "collab_course_metrics", [course])).rejects.toThrow(/not a collaborator/);
    await expect(call(T, "collab_course_metrics", [course])).rejects.toThrow(/not a collaborator/);
    const m = (await call(G, "collab_course_metrics", [course])) as { students: number; course: { code: string }; attendance: { classes: number; averagePercent: number | null }; tests: { name: string; meanPercent: number | null }[] };
    expect(m.students).toBe(3);
    expect(m.course.code).toBe("EC501");
    // add a class and a test
    await as(T, async () => {
      const s = (await sql("insert into public.attendance_sessions (course_id, session_date, created_by) values ($1, '2026-08-01', auth.uid()) returning id", [course])).rows[0].id;
      for (const [st, present] of [[stA, true], [stB, true], [stC, false]] as const) await sql("insert into public.attendance_entries (session_id, student_id, present) values ($1,$2,$3)", [s, st, present]);
      const t = (await sql("insert into public.tests (course_id, name, test_date, full_marks) values ($1, 'CT1', '2026-08-10', 20) returning id", [course])).rows[0].id;
      for (const [st, mk] of [[stA, 10], [stB, 20], [stC, 15]] as const) await sql("insert into public.test_marks (test_id, student_id, item_id, marks_obtained) values ($1,$2,'q1',$3)", [t, st, mk]);
    });
    const m2 = (await call(G, "collab_course_metrics", [course])) as typeof m;
    expect(m2.attendance.classes).toBe(1);
    expect(Number(m2.attendance.averagePercent)).toBeCloseTo(66.7, 1);
    expect(m2.tests[0]).toMatchObject({ name: "CT1" });
    expect(Number(m2.tests[0]!.meanPercent)).toBeCloseTo(75, 1);
    // the metrics never carry a student's name or own marks
    expect(JSON.stringify(m2)).not.toMatch(/Student A|R-a/);
    // two students only: the averages are withheld
    await as(T, async () => sql("delete from public.test_marks where student_id = $1", [stC]));
    await as(T, async () => sql("delete from public.course_enrollments where course_id = $1 and student_id = $2", [course, stC]));
    const m3 = (await call(G, "collab_course_metrics", [course])) as typeof m;
    expect(m3.attendance.averagePercent).toBeNull();
    expect(m3.tests[0]!.meanPercent).toBeNull();
    await as(T, async () => sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [course, stC]));
  });

  it("lets the collaborator add materials that stay hidden until the teacher shares them", async () => {
    const id = "aaaaaaaa-0000-4000-8000-000000000001";
    expect(await call(G, "collab_material_add", [id, course, "link", "Datasheet", "https://acme.example/ds", null, null])).toMatchObject({ ok: true });
    expect(await call(G, "collab_material_add", ["aaaaaaaa-0000-4000-8000-000000000002", course, "link", "Bad", "javascript:alert(1)", null, null])).toMatchObject({ ok: false, error: "url" });
    expect(await call(G, "collab_material_add", ["aaaaaaaa-0000-4000-8000-000000000003", course, "file", "Slides", null, null, { storagePath: `${course}/elsewhere/v1/x.pdf`, fileName: "x.pdf" }])).toMatchObject({ ok: false, error: "file" });
    const fid = "aaaaaaaa-0000-4000-8000-000000000004";
    expect(await call(G, "collab_material_add", [fid, course, "file", "Slides", null, null, { storagePath: `${course}/${fid}/v1/slides.pdf`, fileName: "slides.pdf", mimeType: "application/pdf", size: 1234 }])).toMatchObject({ ok: true });
    await expect(call(A, "collab_material_add", ["aaaaaaaa-0000-4000-8000-000000000005", course, "note", "x", null, "hi", null])).rejects.toThrow(/not a collaborator/);
    const mine = (await call(G, "collab_materials", [course])) as { id: string; shared: boolean }[];
    expect(mine.map((x) => x.shared)).toEqual([false, false]);
    const seen = (await call(A, "my_course_materials", [course])) as { items: unknown[] };
    expect(seen.items).toHaveLength(0);
    // the teacher releases one; the student sees it with the giver's name; it can no longer be taken back
    await as(T, async () => sql("update public.materials set visibility = 'visible' where id = $1", [id]));
    const seen2 = (await call(A, "my_course_materials", [course])) as { items: { title: string; addedBy: string }[] };
    expect(seen2.items).toHaveLength(1);
    expect(seen2.items[0]).toMatchObject({ title: "Datasheet", addedBy: "Mr Rao, Acme Chips" });
    expect(await call(G, "collab_material_remove", [id])).toMatchObject({ ok: false, error: "shared" });
    expect(await call(G, "collab_material_remove", [fid])).toMatchObject({ ok: true });
    await expect(call(T2, "collab_materials", [course])).rejects.toThrow(/not a collaborator/);
  });

  it("stores a collaborator's Mastery check like an AI one, as a draft the teacher releases", async () => {
    const qs = [four("What is the unit of capacitance?", 2), four("Define a pole of a transfer function.", 0), four("Which filter passes low frequencies?", 1)];
    expect(await call(G, "collab_mastery_save", [course, "ab", JSON.stringify(qs)])).toMatchObject({ ok: false });
    expect(await call(G, "collab_mastery_save", [course, "Op-amp basics", "[]"])).toMatchObject({ ok: false });
    expect(await call(G, "collab_mastery_save", [course, "Op-amp basics", JSON.stringify([{ text: "Only two options here", options: ["a", "b"], correct: 0 }])])).toMatchObject({ ok: false, error: expect.stringMatching(/four options/) });
    expect(await call(G, "collab_mastery_save", [course, "Op-amp basics", JSON.stringify([{ ...four("Which is right?"), correct: 7 }])])).toMatchObject({ ok: false, error: expect.stringMatching(/correct/) });
    const r = (await call(G, "collab_mastery_save", [course, "Op-amp basics", JSON.stringify(qs)])) as { ok: boolean; id: string; count: number };
    expect(r).toMatchObject({ ok: true, count: 3 });
    const rows = (await sql("select slot, variant, correct_index, bloom_level, jsonb_array_length(options) as n from public.mastery_questions where set_id = $1 order by slot", [r.id])).rows;
    expect(rows.map((x) => [x.slot, x.variant, x.correct_index, x.bloom_level, x.n])).toEqual([[1, 0, 2, 3, 4], [2, 0, 0, 3, 4], [3, 0, 1, 3, 4]]);
    expect(((await sql("select status, added_by_label, class_note_id from public.mastery_sets where id = $1", [r.id])).rows[0])).toMatchObject({ status: "draft", added_by_label: "Mr Rao, Acme Chips", class_note_id: null });
    // students cannot open a draft
    await expect(call(A, "mastery_open", [r.id])).rejects.toThrow(/not available/);
    // the collaborator edits the draft, then the teacher releases it
    expect(await call(G, "collab_mastery_save", [course, "Op-amp basics (v2)", JSON.stringify(qs.slice(0, 2)), r.id])).toMatchObject({ ok: true, count: 2 });
    const got = (await call(G, "collab_mastery_get", [r.id])) as { title: string; questions: { text: string; correct: number }[] };
    expect(got.title).toBe("Op-amp basics (v2)");
    expect(got.questions).toHaveLength(2);
    await expect(call(A, "collab_mastery_get", [r.id])).rejects.toThrow(/not your check/);
    await as(T, async () => sql("update public.mastery_sets set status = 'ready', released_at = now() where id = $1", [r.id]));
    const opened = (await call(A, "mastery_open", [r.id])) as { questions?: unknown[] };
    expect(opened).toBeTruthy();
    expect(await call(G, "collab_mastery_save", [course, "Too late", JSON.stringify(qs), r.id])).toMatchObject({ ok: false });
    expect(await call(G, "collab_mastery_delete", [r.id])).toMatchObject({ ok: false, error: "released" });
    const second = (await call(G, "collab_mastery_save", [course, "Another", JSON.stringify(qs)])) as { id: string };
    expect(await call(G, "collab_mastery_delete", [second.id])).toMatchObject({ ok: true });
    const list = (await call(G, "collab_mastery_list", [course])) as { title: string; status: string; questions: number }[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ status: "ready", questions: 2 });
    // the check does not gate any topic
    expect(((await sql("select topic_ids from public.mastery_sets where id = $1", [r.id])).rows[0]).topic_ids).toEqual([]);
  });

  it("lets a collaborator write to the class or to chosen people in the forum", async () => {
    const rec = (await call(G, "collab_recipients", [course])) as { id: string; name: string; note: string }[];
    expect(rec[0]).toMatchObject({ id: T, note: "Course teacher" });
    expect(rec.map((x) => x.id)).toEqual(expect.arrayContaining([T, A, B, C]));
    await expect(call(A, "collab_recipients", [course])).rejects.toThrow(/not a collaborator/);
    // broadcast
    const b = (await call(G, "forum_create_post", ["COURSE", "COLLAB_ALL", course, null, "Guest talk on Friday", "Join us.", false, []])) as { ids: string[] };
    expect(b.ids).toHaveLength(1);
    const asStudent = (await call(B, "forum_list", ["COURSE", course, null])) as { posts: { title: string; authorRole: string; authorName: string }[] };
    expect(asStudent.posts.map((p) => p.title)).toContain("Guest talk on Friday");
    expect(asStudent.posts.find((p) => p.title === "Guest talk on Friday")).toMatchObject({ authorRole: "collaborator", authorName: "Mr Rao, Acme Chips" });
    // to one student: others cannot see it, the teacher can
    const dm = (await call(G, "forum_create_post", ["COURSE", "COLLAB_DIRECT", course, null, "About your project", "Please send the report.", false, [A]])) as { ids: string[] };
    const titlesFor = async (u: string) => ((await call(u, "forum_list", ["COURSE", course, null])) as { posts: { title: string }[] }).posts.map((p) => p.title);
    expect(await titlesFor(A)).toContain("About your project");
    expect(await titlesFor(B)).not.toContain("About your project");
    expect(await titlesFor(T)).toContain("About your project");
    expect(await titlesFor(G)).toContain("About your project");
    // to the teacher
    await call(G, "forum_create_post", ["COURSE", "COLLAB_DIRECT", course, null, "For the teacher", "Syllabus idea.", false, [T]]);
    expect(await titlesFor(T)).toContain("For the teacher");
    expect(await titlesFor(A)).not.toContain("For the teacher");
    // replies work in both directions and carry the right role
    await call(A, "forum_reply", [dm.ids[0], "Will do."]);
    await call(G, "forum_reply", [dm.ids[0], "Thank you."]);
    const thread = (await call(G, "forum_thread", [dm.ids[0]])) as { replies: { authorRole: string; content: string }[] };
    expect(thread.replies.map((r) => r.authorRole)).toEqual(["student", "collaborator"]);
    // refusals
    await expect(call(B, "forum_thread", [dm.ids[0]])).rejects.toThrow(/access/);
    await expect(call(G, "forum_create_post", ["COURSE", "COLLAB_DIRECT", course, null, "x", "y", false, [T2]])).rejects.toThrow(/teacher and students of this course/);
    await expect(call(G, "forum_create_post", ["COURSE", "COLLAB_DIRECT", course, null, "x", "y", false, []])).rejects.toThrow(/Choose between/);
    await expect(call(G, "forum_create_post", ["COURSE", "PRIVATE_TEACHER", course, null, "x", "y", false, []])).rejects.toThrow(/whole class or to chosen people/);
    await expect(call(A, "forum_create_post", ["COURSE", "COLLAB_ALL", course, null, "x", "y", false, []])).rejects.toThrow(/Students post/);
    await expect(call(T2, "forum_list", ["COURSE", course, null])).rejects.toThrow(/access/);
    // the collaborator cannot read a student's private message to the teacher
    await call(B, "forum_create_post", ["COURSE", "PRIVATE_TEACHER", course, null, "My marks", "private", false, []]);
    expect(await titlesFor(G)).not.toContain("My marks");
  });

  it("lets a collaborator give awards that show beside the student on the leaderboard", async () => {
    expect(await call(G, "collab_award", [course, stA, "Best circuit design", "Clean layout"])).toMatchObject({ ok: true });
    expect(await call(G, "collab_award", [course, stA, "best circuit design", ""])).toMatchObject({ ok: false, error: "duplicate" });
    expect(await call(G, "collab_award", [course, stA, "x", ""])).toMatchObject({ ok: false, error: "title" });
    await expect(call(A, "collab_award", [course, stA, "Self award", ""])).rejects.toThrow(/not a collaborator/);
    const board = (await call(B, "mastery_leaderboard", [course])) as { rows: { label: string; awards: { title: string; by: string; org: string }[] }[] };
    const a = board.rows.find((r) => r.label.startsWith("Student"));
    const withAward = board.rows.filter((r) => r.awards.length > 0);
    expect(withAward).toHaveLength(1);
    expect(withAward[0]!.awards[0]).toMatchObject({ title: "Best circuit design", by: "Mr Rao", org: "Acme Chips" });
    expect(a).toBeTruthy();
    const mine = (await call(G, "collab_awards", [course])) as { id: string; student: string }[];
    expect(mine).toHaveLength(1);
    const all = (await call(T, "award_list", [course])) as { id: string; by: string }[];
    expect(all[0]).toMatchObject({ by: "Mr Rao" });
    await expect(call(A, "award_list", [course])).rejects.toThrow(/course teacher/);
    // the teacher can take an award off; the collaborator can take back their own
    await call(T, "award_remove", [all[0]!.id]);
    expect(((await call(G, "collab_awards", [course])) as unknown[]).length).toBe(0);
    await call(G, "collab_award", [course, stB, "Helpful in labs", ""]);
    const again = (await call(G, "collab_awards", [course])) as { id: string }[];
    await call(G, "collab_award_remove", [again[0]!.id]);
    expect(((await call(G, "collab_awards", [course])) as unknown[]).length).toBe(0);
    // thirty a day at most
    for (let i = 0; i < 30; i++) await call(G, "collab_award", [course, stC, `Award number ${i}`, ""]);
    expect(await call(G, "collab_award", [course, stC, "One more", ""])).toMatchObject({ ok: false, error: "limit" });
  });

  it("ends access on the end date, and removing a collaborator deletes their details but keeps what they gave", async () => {
    await sql("update public.course_collaborators set ends_on = current_date - 1 where id = $1", [collabId]);
    await expect(call(G, "collab_course_metrics", [course])).rejects.toThrow(/not a collaborator/);
    expect(await call(G, "collab_my_courses")).toEqual([]);
    await sql("update public.course_collaborators set ends_on = null where id = $1", [collabId]);
    expect(await call(G, "collab_course_metrics", [course])).toBeTruthy();
    await expect(call(T2, "collab_remove", [collabId])).rejects.toThrow(/course teacher/);
    await call(T, "collab_remove", [collabId]);
    await expect(call(G, "collab_course_metrics", [course])).rejects.toThrow(/not a collaborator/);
    expect(await call(T, "collab_list", [course])).toEqual([]);
    // the study material shared earlier and the awards remain, still showing who gave them
    const seen = (await call(A, "my_course_materials", [course])) as { items: { addedBy: string | null }[] };
    expect(seen.items).toHaveLength(1);
    const left = (await sql("select count(*)::int as n, min(by_name) as who from public.student_awards where course_id = $1", [course])).rows[0];
    expect(left.n).toBe(30);
    expect(left.who).toBe("Mr Rao");
  });
});
