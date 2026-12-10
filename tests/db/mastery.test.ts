/**
 * Migration 019: the Mastery check. 80% passes, only wrong ones come back as new versions,
 * "End now" counts what is right, and the next topic opens only when the check is done AND
 * the class has been taken. Runs only when TEST_DATABASE_URL is set.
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

d("Mastery check (migration 019)", () => {
  let T: string, S: string, S2: string, X: string, course: string, set: string, t1: string, t2: string, t3: string, matT1: string, matT2: string, matT3: string;
  const qids: Record<string, string> = {};

  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('mt@institute.edu.in','teacher')");
    T = await signUp("mt@institute.edu.in", "Dr Teacher");
    S = await signUp("ms1@institute.edu.in", "Riya Sen");
    S2 = await signUp("ms2@institute.edu.in", "Kabir Das");
    X = await signUp("mx@institute.edu.in", "Outsider");
    await as(T, async () => {
      const ay = await sql("insert into public.academic_years (teacher_id, label) values (auth.uid(), '2026-2027') returning id");
      const sem = (await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, auth.uid(), 'Odd', '2026-07-15') returning id", [ay.rows[0].id])).rows[0].id;
      course = (await sql("insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, auth.uid(), 'Signals', 'EC501', 5, 3) returning id", [sem])).rows[0].id;
      const sr1 = (await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ('Riya Sen','R1','U1','ms1@institute.edu.in', auth.uid()) returning id")).rows[0].id;
      const sr2 = (await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ('Kabir Das','R2','U2','ms2@institute.edu.in', auth.uid()) returning id")).rows[0].id;
      await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2), ($1, $3)", [course, sr1, sr2]);
      const mk = async (title: string, order: number, taught: string | null) =>
        (await sql("insert into public.topics (course_id, module_name, title, sort_order, actual_date) values ($1, 'M1', $2, $3, $4) returning id", [course, title, order, taught])).rows[0].id as string;
      t1 = await mk("Sampling", 1, "2026-08-01");
      t2 = await mk("Z-transform", 2, null);
      t3 = await mk("DFT", 3, null);
      const mat = async (topic: string) =>
        (await sql("insert into public.materials (course_id, kind, title, topic_ids, note_text, visibility) values ($1, 'note', 'N', array[$2::text], 'hello', 'visible') returning id", [course, topic])).rows[0].id as string;
      matT1 = await mat(t1);
      matT2 = await mat(t2);
      matT3 = await mat(t3);
      set = (await sql("insert into public.mastery_sets (course_id, topic_ids, title, status) values ($1, array[$2::text], 'Sampling check', 'ready') returning id", [course, t1])).rows[0].id;
      for (let slot = 1; slot <= 10; slot++)
        for (let v = 0; v < 3; v++) {
          const r = await sql(
            "insert into public.mastery_questions (set_id, slot, variant, text, options, correct_index, explanation) values ($1,$2,$3,$4,$5,$6,'because') returning id",
            [set, slot, v, `Question ${slot}.${v} text`, JSON.stringify(["a", "b", "c", "d"]), (slot + v) % 4]
          );
          qids[`${slot}.${v}`] = r.rows[0].id;
        }
    });
  });

  afterAll(async () => {
    await dropDb?.();
  });

  const correctOf = (slot: number, v: number) => (slot + v) % 4;

  it("students cannot read the questions table or the answers", async () => {
    expect((await as(S, () => sql("select * from public.mastery_questions"))).rowCount).toBe(0);
    expect((await as(S, () => sql("select * from public.mastery_answers"))).rowCount).toBe(0);
    expect((await as(S, () => sql("select * from public.mastery_attempts"))).rowCount).toBe(0);
  }, 20000);

  it("an outsider cannot start the check", async () => {
    await expect(call(X, "mastery_open", [set])).rejects.toThrow(/not enrolled/);
  });

  it("the next topic is locked until the check is done, and a later one too", async () => {
    expect(await call(S, "topic_lock", [t1])).toBeNull();
    expect(await call(S, "topic_lock", [t2])).toBe("mastery");
    expect(await call(S, "topic_lock", [t3])).toBe("mastery");
    const mine = await call(S, "my_course_materials", [course]);
    const ids = (mine.items as { id: string }[]).map((i) => i.id);
    expect(ids).toContain(matT1);
    expect(ids).not.toContain(matT2);
    expect((mine.topics as { id: string; lock: { reason: string } | null }[]).find((t) => t.id === t2)?.lock?.reason).toBe("mastery");
    await expect(call(S, "material_open", [matT2])).rejects.toThrow(/not available/);
    // the teacher is never locked
    expect(await call(T, "topic_lock", [t2])).toBeNull();
  });

  it("opening gives 10 questions, in a per-student order, without the answers", async () => {
    const v1 = await call(S, "mastery_open", [set]);
    const v2 = await call(S2, "mastery_open", [set]);
    expect(v1.questions).toHaveLength(10);
    expect(JSON.stringify(v1)).not.toMatch(/correctIndex/);
    expect(v1.questions.map((q: { qid: string }) => q.qid)).not.toEqual(v2.questions.map((q: { qid: string }) => q.qid));
    // opening again continues the same attempt
    const again = await call(S, "mastery_open", [set]);
    expect(again.attemptId).toBe(v1.attemptId);
  });

  it("below 80% brings back only the wrong ones, as new versions; cumulative score passes", async () => {
    const v = await call(S, "mastery_open", [set]);
    const slotOf = (qid: string) => Number(Object.entries(qids).find(([, id]) => id === qid)![0].split(".")[0]);
    // Round 1: 6 right, 4 wrong -> 60%
    let wrong = 0;
    let last: { roundDone: boolean; status: string; view: { round: number; questions: { qid: string }[] } } | null = null;
    for (const q of v.questions as { qid: string }[]) {
      const slot = slotOf(q.qid);
      const right = slot <= 6;
      if (!right) wrong++;
      const pick = right ? correctOf(slot, 0) : (correctOf(slot, 0) + 1) % 4;
      last = await call(S, "mastery_answer", [v.attemptId, q.qid, pick]);
      expect(last!.status === "in_progress" || last!.roundDone).toBe(true);
    }
    expect(wrong).toBe(4);
    expect(last!.roundDone).toBe(true);
    expect(last!.status).toBe("in_progress");
    expect(last!.view.round).toBe(2);
    expect(last!.view.questions).toHaveLength(4);
    // new versions, not the same questions
    for (const q of last!.view.questions) expect(Object.entries(qids).find(([, id]) => id === q.qid)![0].endsWith(".1")).toBe(true);
    // Round 2: answer all right -> 10/10 passes; first_round_pass is false
    let fin: { status: string; view: { correctCount: number; firstRoundPass: boolean } } | null = null;
    for (const q of last!.view.questions) {
      const slot = slotOf(q.qid);
      fin = await call(S, "mastery_answer", [v.attemptId, q.qid, correctOf(slot, 1)]);
    }
    expect(fin!.status).toBe("passed");
    expect(fin!.view.correctCount).toBe(10);
    expect(fin!.view.firstRoundPass).toBe(false);
  }, 30000);

  it("after passing, the next topic opens only once its class has been taken", async () => {
    expect(await call(S, "topic_lock", [t2])).toBe("class");
    await sql("update public.topics set actual_date = '2026-08-05' where id = $1", [t2]);
    expect(await call(S, "topic_lock", [t2])).toBeNull();
    // The DFT topic is gated by the same check, and its class is not taken yet.
    expect(await call(S, "topic_lock", [t3])).toBe("class");
    const mine = await call(S, "my_course_materials", [course]);
    const ids = (mine.items as { id: string }[]).map((i) => i.id);
    expect(ids).toContain(matT2);
    expect(ids).not.toContain(matT3);
    await call(S, "material_open", [matT2]);
    // The other student is still locked
    expect(await call(S2, "topic_lock", [t2])).toBe("mastery");
  });

  it("End now: counts what is right so far and opens the way", async () => {
    const v = await call(S2, "mastery_open", [set]);
    const first = v.questions[0].qid as string;
    const slot = Number(Object.entries(qids).find(([, id]) => id === first)![0].split(".")[0]);
    await call(S2, "mastery_answer", [v.attemptId, first, correctOf(slot, 0)]);
    const ended = await call(S2, "mastery_force_end", [v.attemptId]);
    expect(ended.status).toBe("forced");
    expect(ended.correctCount).toBe(1);
    expect(await call(S2, "topic_lock", [t2])).toBeNull();
    await expect(call(S2, "mastery_answer", [v.attemptId, v.questions[1].qid, 0])).rejects.toThrow(/ended/);
  });

  it("a student cannot answer for another student", async () => {
    const v = await call(S, "mastery_open", [set]);
    await expect(call(S2, "mastery_force_end", [v.attemptId])).rejects.toThrow(/not yours/);
  });

  it("a set that is not ready locks nothing", async () => {
    await sql("update public.mastery_sets set status = 'off' where id = $1", [set]);
    expect(await call(S2, "topic_lock", [t3])).toBeNull();
    await expect(call(S2, "mastery_open", [set])).rejects.toThrow(/not available/);
  });
});
