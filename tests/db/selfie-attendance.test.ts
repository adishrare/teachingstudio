/**
 * Migrations 032 and 033: selfie attendance. Only face numbers (never a photo) are stored; a teacher approves each
 * enrolment; the QR code changes every 2 seconds; one phone serves one student.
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

let ip = "10.1.2.3"; // the address the request appears to come from
async function as<T>(userId: string | null, fn: () => Promise<T>): Promise<T> {
  await sql("begin");
  try {
    await sql("set local role authenticated");
    await sql("select set_config('request.jwt.claim.sub', $1, true)", [userId ?? ""]);
    await sql("select set_config('request.headers', $1, true)", [JSON.stringify({ "cf-connecting-ip": ip })]);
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

/** A face is 128 numbers; `base` shifts the whole face, `noise` moves it a little. */
const face = (base: number, noise = 0) => Array.from({ length: 128 }, (_, i) => Math.sin(i * 0.7 + base) * 0.2 + noise * Math.cos(i));
const PHONE = (n: number) => `phone-${n}-aaaaaaaaaaaaaaaaaaaa`;

d("Selfie attendance (migration 032)", () => {
  let T: string, T2: string, A: string, B: string, C: string, X: string, course: string, round: string;
  let stA: string, stB: string, stC: string;
  const tokenOf = async (rid: string) => ((await call(T, "selfie_round_token", [rid])) as { token: string }).token;

  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('sa@institute.edu.in','teacher'), ('sb@institute.edu.in','teacher')");
    T = await signUp("sa@institute.edu.in", "Dr Teacher");
    T2 = await signUp("sb@institute.edu.in", "Dr Other");
    A = await signUp("sta@institute.edu.in", "Student A");
    B = await signUp("stb@institute.edu.in", "Student B");
    C = await signUp("stc@institute.edu.in", "Student C");
    X = await signUp("stx@institute.edu.in", "Not in course");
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
    await sql("insert into public.campus_networks (teacher_id, label, cidr) values ($1, 'Campus', '10.1.2.0/24')", [T]);
  });
  afterAll(async () => {
    await db?.end();
    await dropDb?.();
  });

  it("keeps face numbers out of every client's reach", async () => {
    await expect(as(A, async () => sql("select * from public.face_enrolments"))).rejects.toThrow(/permission denied/);
    await expect(as(T, async () => sql("select * from public.selfie_checkins"))).rejects.toThrow(/permission denied/);
    await expect(as(T, async () => sql("select secret from public.selfie_rounds"))).rejects.toThrow(/permission denied/);
  });

  it("needs a student record, consent and 128 sane numbers", async () => {
    await sql("delete from public.face_enrolments");
    const stranger = await signUp("nobody@gmail.com", "Nobody");
    expect(await call(stranger, "face_enrol", [face(1), PHONE(9), "m", true])).toMatchObject({ ok: false, error: "not_a_student" });
    expect(await call(A, "face_enrol", [face(1), PHONE(1), "m", false])).toMatchObject({ ok: false, error: "consent_needed" });
    expect(await call(A, "face_enrol", [face(1).slice(0, 100), PHONE(1), "m", true])).toMatchObject({ ok: false, error: "bad_face_data" });
    expect(await call(A, "face_enrol", [new Array(128).fill(0), PHONE(1), "m", true])).toMatchObject({ ok: false, error: "bad_face_data" });
    expect(await call(A, "face_enrol", [face(1), "short", "m", true])).toMatchObject({ ok: false, error: "bad_device" });
  });

  it("lets the course teacher, and nobody else, approve; a phone belongs to one student", async () => {
    expect(await call(A, "face_enrol", [face(1), PHONE(1), "m", true])).toMatchObject({ ok: true, status: "pending" });
    expect(await call(B, "face_enrol", [face(2), PHONE(1), "m", true])).toMatchObject({ ok: false, error: "phone_in_use" });
    expect(await call(B, "face_enrol", [face(2), PHONE(2), "m", true])).toMatchObject({ ok: true });
    expect(await call(C, "face_enrol", [face(3), PHONE(3), "m", true])).toMatchObject({ ok: true });
    expect(await call(A, "face_my_status", [PHONE(1)])).toMatchObject({ enrolled: true, status: "pending", phoneOk: true });
    expect(await call(A, "face_my_status", [PHONE(7)])).toMatchObject({ phoneOk: false });

    const roster = (await call(T, "face_roster", [course])) as { studentId: string; status: string; name: string }[];
    expect(roster.map((r) => r.status)).toEqual(["pending", "pending", "pending"]);
    await expect(call(T2, "face_roster", [course])).rejects.toThrow(/course teacher/);
    await expect(call(A, "face_review", [course, stA, "approve"])).rejects.toThrow(/course teacher/);
    await expect(call(T2, "face_review", [course, stA, "approve"])).rejects.toThrow(/course teacher/);
    await call(T, "face_review", [course, stA, "approve"]);
    await call(T, "face_review", [course, stB, "approve"]);
    await call(T, "face_review", [course, stC, "reject"]);
    expect(await call(A, "face_my_status", [PHONE(1)])).toMatchObject({ status: "approved" });
    expect(await call(C, "face_my_status", [PHONE(3)])).toMatchObject({ status: "rejected" });
  });

  it("starts a round; the QR code changes every 2 seconds and only the teacher can read it", async () => {
    await expect(call(A, "selfie_round_start", [course, "Period 1"])).rejects.toThrow(/course teacher/);
    round = ((await call(T, "selfie_round_start", [course, "Period 1"])) as { id: string }).id;
    const t1 = (await call(T, "selfie_round_token", [round])) as { token: string; rotationSec: number; expiresInMs: number };
    expect(t1.rotationSec).toBe(2);
    expect(t1.expiresInMs).toBeGreaterThan(0);
    expect(t1.expiresInMs).toBeLessThanOrEqual(2000);
    expect(t1.token).toHaveLength(24);
    await expect(call(A, "selfie_round_token", [round])).rejects.toThrow(/Not your round/);
    await expect(call(T2, "selfie_round_token", [round])).rejects.toThrow(/Not your round/);
    expect(((await call(T, "selfie_round_active", [course])) as { id: string }).id).toBe(round);
  });

  it("refuses a code that has gone stale, a wrong code and a student who is not approved", async () => {
    const good = await tokenOf(round);
    expect(await call(A, "selfie_claim", [round, "0".repeat(24), PHONE(1)])).toMatchObject({ ok: false, error: "code_expired" });
    // the code from 3 slots ago is no longer accepted: wait out the rotation by moving the clock of the round
    expect(await call(C, "selfie_claim", [round, good, PHONE(3)])).toMatchObject({ ok: false, error: "enrolment_rejected" });
    expect(await call(X, "selfie_claim", [round, good, PHONE(9)])).toMatchObject({ ok: false, error: "not_enrolled" });
    expect(await call(A, "selfie_claim", [round, good, PHONE(8)])).toMatchObject({ ok: false, error: "other_phone" });
  });

  it("rejects a code once it is two rotations old", async () => {
    const old = await tokenOf(round);
    await new Promise((r) => setTimeout(r, 4300));
    expect(await call(A, "selfie_claim", [round, old, PHONE(1)])).toMatchObject({ ok: false, error: "code_expired" });
  }, 15000);

  it("marks the right face present and a different face as no match", async () => {
    const claim = (await call(A, "selfie_claim", [round, await tokenOf(round), PHONE(1)])) as { ok: boolean; checkinId: string; challenge: string };
    expect(claim.ok).toBe(true);
    expect(["left", "right"]).toContain(claim.challenge);
    // B's face sent from A's phone-claim does not match A
    const wrong = (await call(A, "selfie_submit", [claim.checkinId, face(2)])) as { status: string };
    expect(wrong.status).toBe("no_match");
    // retry with a fresh QR and A's real face (a little different each time)
    const claim2 = (await call(A, "selfie_claim", [round, await tokenOf(round), PHONE(1)])) as { checkinId: string };
    const right = (await call(A, "selfie_submit", [claim2.checkinId, face(1, 0.01)])) as { status: string };
    expect(right.status).toBe("matched");
    expect(await call(A, "selfie_claim", [round, await tokenOf(round), PHONE(1)])).toMatchObject({ ok: true, already: true });
    // the same check-in cannot be submitted twice, nor by someone else
    expect(await call(A, "selfie_submit", [claim2.checkinId, face(1)])).toMatchObject({ ok: false, error: "already_done" });
    expect(await call(B, "selfie_submit", [claim2.checkinId, face(2)])).toMatchObject({ ok: false, error: "unknown_checkin" });
  });

  it("does not let one phone check in two students in a round", async () => {
    await call(T, "face_review", [course, stB, "reset_phone"]); // B's phone binding is cleared, so B may use any phone
    const claim = await call(B, "selfie_claim", [round, await tokenOf(round), PHONE(1)]);
    expect(claim).toMatchObject({ ok: false, error: "phone_used_by_another" });
    const ok = (await call(B, "selfie_claim", [round, await tokenOf(round), PHONE(5)])) as { checkinId: string };
    const sub = (await call(B, "selfie_submit", [ok.checkinId, face(2, 0.02)])) as { status: string };
    expect(sub.status).toBe("matched");
    // the new phone is now bound to B
    expect(await call(B, "face_my_status", [PHONE(5)])).toMatchObject({ phoneOk: true, phoneReset: false });
    expect(await call(B, "face_my_status", [PHONE(2)])).toMatchObject({ phoneOk: false });
  });

  it("sends doubtful faces to the teacher, who accepts or rejects them", async () => {
    const r2 = ((await call(T, "selfie_round_start", [course, "Period 2"])) as { id: string }).id;
    expect(await call(T, "selfie_round_active", [course])).toMatchObject({ id: r2 });
    // a face a bit off the enrolled one: between 0.5 and 0.6 away
    const near = face(1).map((x, i) => x + (i % 2 === 0 ? 0.0485 : -0.0485));
    const c1 = (await call(A, "selfie_claim", [r2, await tokenOf(r2), PHONE(1)])) as { checkinId: string };
    const sub = (await call(A, "selfie_submit", [c1.checkinId, near])) as { status: string };
    expect(sub.status).toBe("uncertain");
    expect(await call(A, "selfie_claim", [r2, await tokenOf(r2), PHONE(1)])).toMatchObject({ ok: false, error: "awaiting_teacher" });
    const res = (await call(T, "selfie_round_results", [r2])) as { checkins: { id: string; status: string; name: string; distance: number }[]; enrolled: number; approved: number };
    expect(res.enrolled).toBe(3);
    expect(res.approved).toBe(2);
    expect(res.checkins).toHaveLength(1);
    expect(res.checkins[0]).toMatchObject({ status: "uncertain", name: "Student A" });
    expect(res.checkins[0]!.distance).toBeGreaterThan(0.5);
    await expect(call(A, "selfie_decide", [c1.checkinId, true])).rejects.toThrow(/course teacher/);
    await call(T, "selfie_decide", [c1.checkinId, true]);
    const after = (await call(T, "selfie_round_results", [r2])) as { checkins: { status: string }[] };
    expect(after.checkins[0]!.status).toBe("accepted");
    expect(await call(A, "selfie_claim", [r2, await tokenOf(r2), PHONE(1)])).toMatchObject({ ok: true, already: true });
  });

  it("ends a round: no more check-ins, and anything half done is closed", async () => {
    const r3 = ((await call(T, "selfie_round_start", [course, "Period 3"])) as { id: string }).id;
    const c = (await call(A, "selfie_claim", [r3, await tokenOf(r3), PHONE(1)])) as { checkinId: string };
    await expect(call(T2, "selfie_round_end", [r3])).rejects.toThrow(/course teacher/);
    await call(T, "selfie_round_end", [r3]);
    expect(await call(T, "selfie_round_token", [r3])).toMatchObject({ closed: true });
    expect(await call(A, "selfie_submit", [c.checkinId, face(1)])).toMatchObject({ ok: false });
    expect(await call(A, "selfie_claim", [r3, "x".repeat(24), PHONE(1)])).toMatchObject({ ok: false, error: "round_closed" });
  });

  it("allows only six tries per student in a round", async () => {
    const r4 = ((await call(T, "selfie_round_start", [course, "Period 4"])) as { id: string }).id;
    for (let i = 0; i < 6; i++) {
      const c = (await call(A, "selfie_claim", [r4, await tokenOf(r4), PHONE(1)])) as { checkinId: string };
      expect(((await call(A, "selfie_submit", [c.checkinId, face(9)])) as { status: string }).status).toBe("no_match");
    }
    expect(await call(A, "selfie_claim", [r4, await tokenOf(r4), PHONE(1)])).toMatchObject({ ok: false, error: "too_many_tries" });
  });

  it("lets a student withdraw their face data; a teacher can remove it too", async () => {
    await call(A, "face_delete_mine");
    expect(await call(A, "face_my_status", [PHONE(1)])).toMatchObject({ enrolled: false });
    await call(B, "face_enrol", [face(2), PHONE(2), "m", true]);
    await call(T, "face_review", [course, stB, "remove"]);
    expect(await call(B, "face_my_status", [PHONE(2)])).toMatchObject({ enrolled: false });
    await expect(call(T, "face_review", [course, stB, "approve"])).rejects.toThrow(/not enrolled a face/);
  });

  it("works only from the institute network (033)", async () => {
    const r5 = ((await call(T, "selfie_round_start", [course, "Period 5"])) as { id: string }).id;
    await call(A, "face_enrol", [face(1), PHONE(1), "m", true]);
    await call(T, "face_review", [course, stA, "approve"]);
    const tok = await tokenOf(r5);
    ip = "203.0.113.9"; // mobile data
    try {
      expect(await call(A, "campus_check")).toMatchObject({ onCampus: false });
      expect(await call(A, "face_enrol", [face(1), PHONE(1), "m", true])).toMatchObject({ ok: false, error: "off_campus" });
      expect(await call(A, "selfie_claim", [r5, tok, PHONE(1)])).toMatchObject({ ok: false, error: "off_campus" });
    } finally {
      ip = "10.1.2.77";
    }
    expect(await call(A, "campus_check")).toMatchObject({ onCampus: true });
    const c = (await call(A, "selfie_claim", [r5, await tokenOf(r5), PHONE(1)])) as { ok: boolean; checkinId: string };
    expect(c.ok).toBe(true);
    // leaving the network between the scan and the selfie is refused too
    ip = "203.0.113.9";
    try {
      expect(await call(A, "selfie_submit", [c.checkinId, face(1)])).toMatchObject({ ok: false, error: "off_campus" });
    } finally {
      ip = "10.1.2.3";
    }
    expect(await call(A, "selfie_submit", [c.checkinId, face(1)])).toMatchObject({ ok: true, status: "matched" });
    await call(T, "selfie_round_end", [r5]);
  });

  it("lets a teacher save, list and remove networks, and refuses a round without one", async () => {
    ip = "198.51.100.20";
    expect(await call(T2, "campus_add", ["x", null]).catch((e) => String(e))).toMatch(/Only teachers/);
    expect(await call(T, "campus_add", ["Library", null])).toMatchObject({ ok: true });
    const list = (await call(T, "campus_list")) as { myIp: string; onCampus: boolean; networks: { id: string; cidr: string }[] };
    expect(list.myIp).toBe("198.51.100.20");
    expect(list.onCampus).toBe(true);
    expect(list.networks.map((n) => n.cidr)).toContain("198.51.100.20/32");
    expect(await call(T, "campus_add", ["wide", "10.0.0.0/8"])).toMatchObject({ ok: false, error: "range_too_wide" });
    expect(await call(T, "campus_add", ["bad", "nonsense"])).toMatchObject({ ok: false, error: "bad_range" });
    expect(await call(T, "campus_add", ["Block", "172.16.4.0/24"])).toMatchObject({ ok: true });
    for (const n of list.networks) await call(T, "campus_remove", [n.id]);
    const after = (await call(T, "campus_list")) as { networks: unknown[] };
    for (const n of (after.networks as { id: string }[])) await call(T, "campus_remove", [n.id]);
    expect(await call(T, "selfie_round_start", [course, "No network"])).toMatchObject({ error: "network_not_set" });
    ip = "10.1.2.3";
  });
});
