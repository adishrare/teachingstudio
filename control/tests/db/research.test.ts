/** Wingfold Control: research import (migration 011). Runs only when TEST_DATABASE_URL is set. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip;
let db: Client;
let drop: (() => Promise<void>) | undefined;
const sql = (t: string, p: unknown[] = []) => db.query(t, p);
async function as<T>(user: string, fn: () => Promise<T>): Promise<T> {
  await sql("begin");
  try { await sql("set local role authenticated"); await sql("select set_config('request.jwt.claim.sub', $1, true)", [user]); const o = await fn(); await sql("commit"); return o; } catch (e) { await sql("rollback"); throw e; }
}
const rpc = (user: string, fn: string, args: unknown[]) => as(user, async () => (await sql(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args.map((a) => (a !== null && typeof a === "object" ? JSON.stringify(a) : a)))).rows[0].r);
const hex = (n: number) => n.toString(16).padStart(64, "0");
const row = (n: number, over: Record<string, unknown> = {}) => ({ key: hex(n), category: "test", student: "S-ABCDEF012345", institute: "Test Institute", academic_year: "2026-2027", semester: 3, year_of_study: 2, subject_type: "theory", subject_code: "EC301", subject: "EM", co: "CO1", bloom: 3, marks: 7, max_marks: 10, extra: { test_month: "2026-09" }, ...over });

d("Wingfold Control research import (011)", () => {
  let owner: string, viewer: string;
  beforeAll(async () => {
    const f = await freshDatabase(); db = f.db; drop = f.drop;
    owner = (await sql("insert into auth.users (email) values ('o@w.test') returning id")).rows[0].id;
    viewer = (await sql("insert into auth.users (email) values ('v@w.test') returning id")).rows[0].id;
    await sql("insert into public.control_staff (user_id, email, role) values ($1, 'o@w.test', 'owner'), ($2, 'v@w.test', 'viewer')", [owner, viewer]);
  });
  afterAll(async () => { await db?.end(); await drop?.(); });

  it("lets only the owner import, read and download", async () => {
    await expect(rpc(viewer, "cmd_research_save", ["test", [row(1)]])).rejects.toThrow();
    await expect(rpc(viewer, "cmd_research_summary", [])).rejects.toThrow();
    await expect(rpc(viewer, "cmd_research_page", ["test", "", 10])).rejects.toThrow();
    await sql("begin"); await sql("set local role authenticated");
    await expect(sql("select * from public.research_rows")).rejects.toThrow();
    await sql("rollback");
  });
  it("imports a category, counts only new rows and updates repeats in place", async () => {
    expect(await rpc(owner, "cmd_research_save", ["test", [row(1), row(2)]])).toMatchObject({ ok: true, received: 2, added: 2 });
    expect(await rpc(owner, "cmd_research_save", ["test", [row(2, { marks: 9 }), row(3)]])).toMatchObject({ ok: true, received: 2, added: 1 });
    const page = await rpc(owner, "cmd_research_page", ["test", "", 10]);
    expect(page).toHaveLength(3);
    expect(page.find((r: Record<string, unknown>) => r.key === hex(2)).marks).toBe(9);
    const s = await rpc(owner, "cmd_research_summary", []);
    expect(s.categories.test).toBe(3);
    expect(s.institutes[0]).toMatchObject({ institute: "Test Institute", category: "test", rows: 3, students: 1 });
  });
  it("refuses any row that carries a personal field, or a pseudonym or key in the wrong shape", async () => {
    for (const bad of [{ name: "Asha Roy" }, { email: "a@b.in" }, { roll: "12" }, { student_id: "x" }, { phone: "9" }, { extra: { email: "a@b.in" } }, { student: "Asha" }, { key: "abc" }, { category: "lab" }]) {
      expect(await rpc(owner, "cmd_research_save", ["test", [row(9, bad)]])).toMatchObject({ ok: false, error: "unexpected_field" });
    }
    expect(await rpc(owner, "cmd_research_save", ["students", [row(9)]])).toMatchObject({ ok: false, error: "category" });
    expect((await rpc(owner, "cmd_research_page", ["test", "", 10])).length).toBe(3);
  });
  it("pages downloads by key", async () => {
    const p1 = await rpc(owner, "cmd_research_page", ["test", "", 2]);
    const p2 = await rpc(owner, "cmd_research_page", ["test", p1[1].key, 2]);
    expect(p1).toHaveLength(2); expect(p2).toHaveLength(1);
  });
});
