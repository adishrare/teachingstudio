/**
 * Phase 7 database rules: Forum Discussion (3.22), Appendix C.4 row by row, plus moderation,
 * editing, read-only after the semester, attachments storage and the archive.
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

d("Phase 7: forum (3.22, Appendix C.4)", () => {
  let T: string, S: string, S2: string, X: string, A: string, FX: string, FY: string, FZ: string;
  let c1: string, c2: string, c3: string, g1: string, sRec: string, sem: string;

  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    dropDb = fresh.drop;
    await sql(`insert into public.role_grants (email, role) values
      ('t7@heritageit.edu.in','teacher'), ('a7@heritageit.edu.in','institute_admin'),
      ('fx@heritageit.edu.in','teacher'), ('fy@heritageit.edu.in','teacher'), ('fz@heritageit.edu.in','teacher')`);
    T = await signUp("t7@heritageit.edu.in", "Dr Teacher");
    S = await signUp("s7@heritageit.edu.in", "Riya Sen");
    S2 = await signUp("s8@heritageit.edu.in", "Kabir Das");
    X = await signUp("x7@heritageit.edu.in", "Outsider");
    A = await signUp("a7@heritageit.edu.in", "Admin");
    FX = await signUp("fx@heritageit.edu.in", "Faculty X");
    FY = await signUp("fy@heritageit.edu.in", "Faculty Y");
    FZ = await signUp("fz@heritageit.edu.in", "Faculty Z");
    await as(T, async () => {
      const ay = await sql("insert into public.academic_years (teacher_id, label) values (auth.uid(), '2026-2027') returning id");
      sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, auth.uid(), 'Odd', '2026-07-15') returning id", [ay.rows[0].id])).rows[0].id;
      const mk = async (code: string) =>
        (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, auth.uid(), $2, $2, 5, 3) returning id", [sem, code])).rows[0].id as string;
      c1 = await mk("EC501");
      c2 = await mk("EC502");
      c3 = await mk("EC503");
      sRec = (await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ('Riya Sen','R1','U1','s7@heritageit.edu.in', auth.uid()) returning id")).rows[0].id;
      const s2Rec = (await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ('Kabir Das','R2','U2','s8@heritageit.edu.in', auth.uid()) returning id")).rows[0].id;
      await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2), ($1, $3)", [c1, sRec, s2Rec]);
      g1 = (await sql("insert into public.student_groups (course_id, name, kind, student_ids) values ($1, 'Team A', 'team', array[$2::uuid]) returning id", [c1, sRec])).rows[0].id;
    });
  });

  afterAll(async () => {
    await dropDb?.();
  });

  it("#1 signed out: every action is rejected, and the tables cannot be read directly", async () => {
    await expect(call(null, "forum_list", ["COURSE", c1, null])).rejects.toThrow(/Sign in/);
    await expect(call(null, "forum_create_post", ["COURSE", "COURSE_ALL", c1, null, "t", "c", false, []])).rejects.toThrow(/Sign in/);
    await expect(as(S, () => sql("select * from public.forum_posts"))).rejects.toThrow(/permission denied/);
    await expect(as(T, () => sql("insert into public.forum_posts (channel, scope, author_id, author_role, title) values ('FACULTY','PRIVATE_ADMIN', auth.uid(), 'teacher', 'x')"))).rejects.toThrow(
      /permission denied/,
    );
  });

  let classPost: string, privatePost: string;
  it("#2 a student of another course is refused and sees no post titles", async () => {
    classPost = (await call(S, "forum_create_post", ["COURSE", "COURSE_ALL", c1, null, "Doubt on ROC", "Why outside?", false, []])).ids[0];
    await expect(call(X, "forum_list", ["COURSE", c1, null])).rejects.toThrow(/do not have access/);
    await expect(call(X, "forum_thread", [classPost])).rejects.toThrow(/do not have access/);
  });

  it("#3 PRIVATE_TEACHER: only the author and the course teacher", async () => {
    privatePost = (await call(S, "forum_create_post", ["COURSE", "PRIVATE_TEACHER", c1, null, "Private question", "…", false, []])).ids[0];
    const reply = await call(T, "forum_reply", [privatePost, "Answer for you"]);
    expect(reply).toBeTruthy();
    const titles = async (u: string) => ((await call(u, "forum_list", ["COURSE", c1, null])).posts as { title: string }[]).map((p) => p.title);
    expect(await titles(S)).toContain("Private question");
    expect(await titles(T)).toContain("Private question");
    expect(await titles(S2)).not.toContain("Private question");
    await expect(call(S2, "forum_thread", [privatePost])).rejects.toThrow(/do not have access/);
    await expect(call(S2, "forum_reply", [privatePost, "peek"])).rejects.toThrow(/do not have access/);
  });

  it("#4 an institute admin cannot open a course or group forum", async () => {
    await expect(call(A, "forum_list", ["COURSE", c1, null])).rejects.toThrow(/do not have access/);
    await expect(call(A, "forum_list", ["GROUP", c1, g1])).rejects.toThrow(/do not have access/);
    await expect(call(A, "forum_thread", [classPost])).rejects.toThrow(/do not have access/);
  });

  it("#5 ALL_MY_COURSES creates one post in each of the teacher's 3 courses", async () => {
    const r = await call(T, "forum_create_post", ["COURSE", "ALL_MY_COURSES", c1, null, "Holiday notice", "No class Friday", false, []]);
    expect(r.ids).toHaveLength(3);
    for (const c of [c1, c2, c3]) {
      const posts = (await call(T, "forum_list", ["COURSE", c, null])).posts as { title: string }[];
      expect(posts.filter((p) => p.title === "Holiday notice")).toHaveLength(1);
    }
    expect(((await call(S, "forum_list", ["COURSE", c1, null])).posts as { title: string }[]).map((p) => p.title)).toContain("Holiday notice");
  });

  it("#6 a faculty post is forced to PRIVATE_ADMIN; another faculty member cannot see it", async () => {
    const id = (await call(FX, "forum_create_post", ["FACULTY", "BROADCAST_FACULTY", null, null, "Lab budget", "…", false, []])).ids[0];
    const mine = (await call(FX, "forum_list", ["FACULTY", null, null])).posts as { id: string; scope: string }[];
    expect(mine.find((p) => p.id === id)?.scope).toBe("PRIVATE_ADMIN");
    expect(((await call(A, "forum_list", ["FACULTY", null, null])).posts as { id: string }[]).map((p) => p.id)).toContain(id);
    expect(((await call(FY, "forum_list", ["FACULTY", null, null])).posts as { id: string }[]).map((p) => p.id)).not.toContain(id);
    await expect(call(FY, "forum_thread", [id])).rejects.toThrow(/do not have access/);
    await expect(call(S, "forum_list", ["FACULTY", null, null])).rejects.toThrow(/faculty and admins/);
  });

  it("#7 SELECTED_FACULTY reaches X and Y, not Z", async () => {
    const id = (await call(A, "forum_create_post", ["FACULTY", "SELECTED_FACULTY", null, null, "NBA visit", "…", false, [FX, FY]])).ids[0];
    const sees = async (u: string) => ((await call(u, "forum_list", ["FACULTY", null, null])).posts as { id: string }[]).some((p) => p.id === id);
    expect([await sees(FX), await sees(FY), await sees(FZ)]).toEqual([true, true, false]);
  });

  it("#8 Like twice removes it; the other reaction switches it", async () => {
    expect(await call(S2, "forum_react", ["post", classPost, "like"])).toBe("like");
    expect(await call(S2, "forum_react", ["post", classPost, "like"])).toBeNull();
    expect(await call(S2, "forum_react", ["post", classPost, "like"])).toBe("like");
    expect(await call(S2, "forum_react", ["post", classPost, "dislike"])).toBe("dislike");
    const post = (await call(S2, "forum_thread", [classPost])).post;
    expect(post).toMatchObject({ likes: 0, dislikes: 1, myReaction: "dislike" });
  });

  it("#9 mark-ups: refused in the faculty channel and on one's own post", async () => {
    const fac = (await call(T, "forum_create_post", ["FACULTY", "PRIVATE_ADMIN", null, null, "Leave", "…", false, []])).ids[0];
    await expect(call(T, "forum_markup", ["post", fac, 1, ""])).rejects.toThrow(/not used in the faculty forum/);
    const own = (await call(T, "forum_create_post", ["COURSE", "COURSE_ALL", c1, null, "Read chapter 3", "", false, []])).ids[0];
    await expect(call(T, "forum_markup", ["post", own, 1, ""])).rejects.toThrow(/own post/);
    await expect(call(S2, "forum_markup", ["post", classPost, 1, ""])).rejects.toThrow(/Only the course teacher/);
  });

  it("#10 a student's net mark-up score reaches 30 (roster shows it)", async () => {
    // 30 student posts each marked up once
    for (let i = 0; i < 30; i++) {
      const id = (await call(S, "forum_create_post", ["COURSE", "COURSE_ALL", c1, null, `Contribution ${i}`, "…", false, []])).ids[0];
      await call(T, "forum_markup", ["post", id, 1, "Helpful"]);
    }
    await call(T, "forum_markup", ["post", classPost, -1, "Off topic"]);
    await call(T, "forum_markup", ["post", classPost, -1, "Off topic"]); // same again removes it
    const roster = (await call(S2, "forum_list", ["COURSE", c1, null])).roster as { name: string; net: number }[];
    expect(roster.find((r) => r.name === "Riya Sen")?.net).toBe(30);
    expect(roster.find((r) => r.name === "Kabir Das")?.net).toBe(0);
  });

  it("FD-8 anonymous: hidden from classmates, shown to the teacher", async () => {
    const id = (await call(S, "forum_create_post", ["COURSE", "COURSE_ALL", c1, null, "Shy question", "…", true, []])).ids[0];
    const asClassmate = (await call(S2, "forum_thread", [id])).post;
    expect(asClassmate).toMatchObject({ authorName: "Anonymous classmate", authorId: null });
    expect((await call(T, "forum_thread", [id])).post.authorName).toBe("Riya Sen");
    expect((await call(S, "forum_thread", [id])).post.authorName).toBe("Riya Sen");
  });

  it("group posts: members and the teacher only", async () => {
    const id = (await call(S, "forum_create_post", ["GROUP", "GROUP", c1, g1, "Team plan", "…", false, []])).ids[0];
    expect(((await call(T, "forum_list", ["GROUP", c1, g1])).posts as { id: string }[]).map((p) => p.id)).toContain(id);
    await expect(call(S2, "forum_list", ["GROUP", c1, g1])).rejects.toThrow(/do not have access/);
    await expect(call(S2, "forum_thread", [id])).rejects.toThrow(/do not have access/);
    const groups = (await call(S2, "forum_list", ["COURSE", c1, null])).groups;
    expect(groups).toEqual([]);
    expect(((await call(S, "forum_list", ["COURSE", c1, null])).groups as { name: string }[]).map((g) => g.name)).toEqual(["Team A"]);
  });

  it("FD-7 edit window and delete rules, with deletions logged", async () => {
    const id = (await call(S2, "forum_create_post", ["COURSE", "COURSE_ALL", c1, null, "Typo", "x", false, []])).ids[0];
    await call(S2, "forum_edit", ["post", id, "Fixed title", "y"]);
    await expect(call(S, "forum_edit", ["post", id, "hack", "z"])).rejects.toThrow(/Only the author/);
    await sql("update public.forum_posts set created_at = now() - interval '16 minutes' where id = $1", [id]);
    await expect(call(S2, "forum_edit", ["post", id, "late", "z"])).rejects.toThrow(/15 minutes/);
    await call(S, "forum_reply", [id, "a reply"]);
    await expect(call(S2, "forum_delete", ["post", id])).rejects.toThrow(/cannot delete/);
    await call(T, "forum_delete", ["post", id]);
    const log = await sql("select excerpt, deleted_by from public.forum_deletions where item_id = $1", [id]);
    expect(log.rows[0]).toEqual({ excerpt: "Fixed title", deleted_by: T });
  });

  it("FD-9 moderation: pin, lock blocks replies, accept marks resolved; students cannot moderate", async () => {
    const r = await call(S2, "forum_reply", [classPost, "Because it is right-sided"]);
    await expect(call(S, "forum_moderate", [classPost, "pin", null])).rejects.toThrow(/Only the course teacher/);
    await call(T, "forum_moderate", [classPost, "pin", null]);
    await call(T, "forum_moderate", [classPost, "accept", r]);
    await call(T, "forum_moderate", [classPost, "lock", null]);
    await expect(call(S, "forum_reply", [classPost, "more"])).rejects.toThrow(/locked/);
    const post = (await call(S, "forum_thread", [classPost])).post;
    expect(post).toMatchObject({ pinned: true, locked: true, status: "resolved", acceptedReplyId: r });
    const first = ((await call(S, "forum_list", ["COURSE", c1, null])).posts as { id: string }[])[0];
    expect(first?.id).toBe(classPost);
  });

  it("FD-10 reports reach the teacher only; FD-17 unanswered count", async () => {
    const q = (await call(S2, "forum_create_post", ["COURSE", "COURSE_ALL", c1, null, "Unanswered", "?", false, []])).ids[0];
    await call(S, "forum_report", ["post", q, "Spam"]);
    const reports = await call(T, "forum_reports_for", [c1]);
    expect(reports.map((r: { postTitle: string; reason: string }) => [r.postTitle, r.reason])).toContainEqual(["Unanswered", "Spam"]);
    await expect(call(S, "forum_reports_for", [c1])).rejects.toThrow(/Only the course teacher/);
    const stats = await call(T, "forum_course_stats", [c1]);
    expect(Number(stats.unanswered)).toBeGreaterThan(0);
  });

  it("FD-18 the forum is read-only after the semester ends; the teacher can export the archive", async () => {
    await as(T, () => sql("update public.semesters set status = 'ended' where id = $1", [sem]));
    await expect(call(S, "forum_create_post", ["COURSE", "COURSE_ALL", c1, null, "late", "", false, []])).rejects.toThrow(/read-only/);
    expect((await call(S, "forum_list", ["COURSE", c1, null])).readOnly).toBe(true);
    const archive = await call(T, "forum_archive", [c1]);
    expect(archive.posts.length).toBeGreaterThan(30);
    expect(archive.markups.length).toBe(30);
    await expect(call(S, "forum_archive", [c1])).rejects.toThrow(/Only the course teacher/);
    await as(T, () => sql("update public.semesters set status = 'active' where id = $1", [sem]));
  });

  it("FD-4/5 attachments: files only in folders of posts you can see; attached by the author", async () => {
    await as(S, () => sql("insert into storage.objects (bucket_id, name) values ('forum', $1)", [`${classPost}/a.pdf`]));
    await expect(as(S2, () => sql("insert into storage.objects (bucket_id, name) values ('forum', $1)", [`${privatePost}/b.pdf`]))).rejects.toThrow(/row-level security/);
    expect((await as(S2, () => sql("select name from storage.objects where bucket_id = 'forum'"))).rowCount).toBe(1);
    expect((await as(X, () => sql("select name from storage.objects where bucket_id = 'forum'"))).rowCount).toBe(0);
    await call(S, "forum_attach", ["post", classPost, { name: "a.pdf", size: 1000, type: "application/pdf", path: `${classPost}/a.pdf` }]);
    await expect(call(S2, "forum_attach", ["post", classPost, { name: "b.pdf", size: 1, type: "x", path: `${classPost}/b.pdf` }])).rejects.toThrow(/Only the author/);
    await expect(call(S, "forum_attach", ["post", classPost, { name: "c.pdf", size: 6000000, type: "x", path: `${classPost}/c.pdf` }])).rejects.toThrow(/5 MB/);
    expect((await call(S2, "forum_thread", [classPost])).post.attachments).toHaveLength(1);
  });
});
