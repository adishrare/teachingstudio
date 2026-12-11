/**
 * Migration 021: points, ranks, the leaderboard students all see, badges for holding first place,
 * and the teacher's report. Runs only when TEST_DATABASE_URL is set.
 */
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
const signUp = async (email: string) => (await sql("insert into auth.users (email) values ($1) returning id", [email])).rows[0].id as string;

d("Mastery ranking (migration 021)", () => {
  let T: string, course: string, set: string;
  const U: Record<string, string> = {};
  const qids: Record<string, string> = {};
  const slotOf = (qid: string) => Number(Object.entries(qids).find(([, id]) => id === qid)![0].split(".")[0]);
  const right = (slot: number, v: number) => (slot + v) % 4;

  async function play(user: string, firstRoundRight: number, secondRoundAllRight: boolean) {
    const v = await call(user, "mastery_open", [set]);
    let last: { roundDone: boolean; status: string; view: { questions: { qid: string }[] } } | null = null;
    for (const q of v.questions as { qid: string }[]) {
      const slot = slotOf(q.qid);
      last = await call(user, "mastery_answer", [v.attemptId, q.qid, slot <= firstRoundRight ? right(slot, 0) : (right(slot, 0) + 1) % 4]);
    }
    if (last!.status === "in_progress" && secondRoundAllRight)
      for (const q of last!.view.questions) await call(user, "mastery_answer", [v.attemptId, q.qid, right(slotOf(q.qid), 1)]);
    return v.attemptId as string;
  }

  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('rt@institute.edu.in','teacher')");
    T = await signUp("rt@institute.edu.in");
    for (const k of ["a", "b", "c", "d"]) U[k] = await signUp(`r${k}@institute.edu.in`);
    U.x! = await signUp("rx@institute.edu.in");
    await as(T, async () => {
      const ay = await sql("insert into public.academic_years (teacher_id, label) values (auth.uid(), '2026-2027') returning id");
      const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, auth.uid(), 'Odd', '2026-07-15') returning id", [ay.rows[0].id])).rows[0].id;
      course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, auth.uid(), 'Signals', 'EC501', 5, 3) returning id", [sem])).rows[0].id;
      const people: [string, string, string][] = [["a", "Riya Sen", "HIT21ECE0412"], ["b", "Kabir Das", "HIT21ECE0377"], ["c", "Meera Nair", "HIT21ECE0105"], ["d", "Arun Paul", "HIT21ECE0999"]];
      for (const [k, name, roll] of people) {
        const sid = (await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ($1,$2,$3,$4, auth.uid()) returning id", [name, roll, `U${roll}`, `r${k}@institute.edu.in`])).rows[0].id;
        await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [course, sid]);
      }
      const topic = (await sql("insert into public.topics (course_id, module_name, title, sort_order, actual_date) values ($1, 'M1', 'Sampling', 1, '2026-08-01') returning id", [course])).rows[0].id;
      set = (await sql("insert into public.mastery_sets (course_id, topic_ids, title, status, released_at) values ($1, array[$2::text], 'Sampling check', 'ready', now()) returning id", [course, topic])).rows[0].id;
      for (let slot = 1; slot <= 10; slot++)
        for (let v = 0; v < 2; v++) {
          const r = await sql("insert into public.mastery_questions (set_id, slot, variant, text, options, correct_index, explanation) values ($1,$2,$3,$4,$5,$6,'because') returning id", [
            set, slot, v, `Question ${slot}.${v} text`, JSON.stringify(["a", "b", "c", "d"]), right(slot, v),
          ]);
          qids[`${slot}.${v}`] = r.rows[0].id;
        }
    });
  });
  afterAll(async () => {
    await dropDb?.();
  });

  it("scores: first-round pass beats a second-round pass beats ending early; no finish means no rank", async () => {
    await play(U.a!, 10, false); // all right in round 1
    await play(U.b!, 6, true); // 6 right, then the 4 wrong ones right
    const c = await call(U.c!, "mastery_open", [set]);
    const first = c.questions[0].qid as string;
    await call(U.c!, "mastery_answer", [c.attemptId, first, right(slotOf(first), 0)]);
    await call(U.c!, "mastery_force_end", [c.attemptId]);
    await call(U.d!, "mastery_open", [set]); // started, not finished

    const board = await call(U.a!, "mastery_leaderboard", [course]);
    const rows = board.rows as { rank: number | null; label: string; points: number; finished: number; progress: number; me: boolean; leader: boolean }[];
    expect(rows.map((r) => r.label)).toEqual(["Riya 0412", "Kabir 0377", "Meera 0105", "Arun 0999"]);
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3, null]);
    expect(rows[0]!.points).toBe(350); // 100 + 100 first round + 100 speed + 50 within a day
    expect(rows[1]!.points).toBe(310); // 100 + 60 second round + 100 + 50
    expect(rows[2]!.points).toBe(10); // one right answer, ended early
    expect(rows[3]!.points).toBe(0);
    expect(rows.map((r) => r.progress)).toEqual([100, 100, 100, 0]);
    expect(rows[0]).toMatchObject({ me: true, leader: true });
    expect(rows[1]!.me).toBe(false);
  });

  it("students see each other only as first name and the last 4 characters of the roll number", async () => {
    const board = await call(U.b!, "mastery_leaderboard", [course]);
    const text = JSON.stringify(board);
    expect(text).not.toMatch(/Sen|Das|Nair|Paul|@institute|HIT21|U HIT/);
    expect((board.rows as { me: boolean }[]).filter((r) => r.me)).toHaveLength(1);
    await expect(call(U.x!, "mastery_leaderboard", [course])).rejects.toThrow(/not enrolled/);
  });

  it("holding first place earns gold after 7 days, diamond after 14, mastery after 30 with the topics", async () => {
    expect((await call(U.a!, "mastery_leaderboard", [course])).myBadges).toEqual([]);
    const log = (await sql("select id, student_id from public.mastery_leader_log where course_id = $1", [course])).rows;
    expect(log).toHaveLength(1);
    const back = async (days: number) => {
      await sql("update public.mastery_leader_log set since = now() - make_interval(days => $2) where course_id = $1", [course, days]);
      // The test moves the streak's start; badges already earned keep following the same streak.
      await sql("update public.mastery_badges set held_since = (select since from public.mastery_leader_log where course_id = $1 order by since desc limit 1) where course_id = $1", [course]);
      await sql("update public.mastery_attempts set finished_at = now() - make_interval(days => $2) where set_id = $1 and student_id = (select id from public.students where email = 'ra@institute.edu.in' limit 1)", [set, days - 1]);
    };
    await back(8);
    expect((await call(U.a!, "mastery_leaderboard", [course])).myBadges.map((b: { kind: string }) => b.kind)).toEqual(["gold"]);
    await back(15);
    expect((await call(U.a!, "mastery_leaderboard", [course])).myBadges.map((b: { kind: string }) => b.kind).sort()).toEqual(["diamond", "gold"]);
    await back(31);
    const badges = (await call(U.a!, "mastery_leaderboard", [course])).myBadges as { kind: string; topics: string[] }[];
    expect(badges.map((b) => b.kind).sort()).toEqual(["diamond", "gold", "mastery"]);
    expect(badges.find((b) => b.kind === "mastery")!.topics).toEqual(["Sampling check"]);
    // Asking again gives no second badge.
    expect((await call(U.a!, "mastery_leaderboard", [course])).myBadges).toHaveLength(3);
    // The badges show beside the name on the board.
    const rows = (await call(U.b!, "mastery_leaderboard", [course])).rows as { label: string; gold: number; mastery: number }[];
    expect(rows.find((r) => r.label === "Riya 0412")).toMatchObject({ gold: 1, mastery: 1 });
  });

  it("a new leader starts the clock again", async () => {
    await sql("update public.mastery_attempts set status = 'forced', correct_count = 0 where set_id = $1 and student_id = (select id from public.students where email = 'ra@institute.edu.in' limit 1)", [set]);
    await sql("select public.mastery_refresh($1)", [course]);
    const log = (await sql("select s.name from public.mastery_leader_log l join public.students s on s.id = l.student_id where l.course_id = $1 order by l.since desc limit 1", [course])).rows[0];
    expect(log.name).toBe("Kabir Das");
  });

  it("the teacher's report has every student and each check; students cannot read it", async () => {
    const rep = await call(T, "mastery_report", [course]);
    expect(rep.students).toBe(4);
    expect(rep.sets).toHaveLength(1);
    expect(rep.sets[0]).toMatchObject({ title: "Sampling check", started: 4, finished: 3, forced: 2 });
    expect(rep.rows).toHaveLength(4);
    expect(rep.rows.find((r: { name: string }) => r.name === "Kabir Das")).toMatchObject({ rank: 1, finished: 1 });
    expect(rep.sets[0].missed.length).toBeGreaterThan(0);
    await expect(call(U.a!, "mastery_report", [course])).rejects.toThrow(/Only the course teacher/);
    expect((await as(U.a!, () => sql("select * from public.mastery_badges"))).rowCount).toBe(0);
  });
  it("the ranking is live: a student part-way through a check is ranked at once, above one who has done nothing", async () => {
    const before = (await call(U.a!, "mastery_leaderboard", [course])).rows as { label: string; rank: number | null; points: number; progress: number }[];
    expect(before.find((r) => r.label === "Arun 0999")).toMatchObject({ rank: null, points: 0 });
    const v = await call(U.d!, "mastery_open", [set]);
    const first = (v.questions as { qid: string }[])[0]!.qid;
    await call(U.d!, "mastery_answer", [v.attemptId, first, right(slotOf(first), 0)]);
    const after = (await call(U.a!, "mastery_leaderboard", [course])).rows as { label: string; rank: number | null; points: number; progress: number }[];
    const arun = after.find((r) => r.label === "Arun 0999")!;
    expect(arun.points).toBe(10);
    expect(arun.progress).toBeGreaterThan(0);
    expect(arun.rank).not.toBeNull();
  });
});
