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
    expect((await rpc(T, "creative_save", [null, "Teacher idea", "", "", "", "", "self", "", "private", null, []])).error).toBe("students_only");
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

  it("the tables are closed to direct reads and writes", async () => {
    await expect(as(S1, async () => sql("select * from public.creative_projects"))).rejects.toThrow(/permission denied/);
    await expect(as(S1, async () => sql("insert into public.creative_notes (project_id, user_id, body) values (gen_random_uuid(), $1, 'x')", [S1]))).rejects.toThrow(/permission denied/);
  });
});
