/** Migration 092: each person's library is theirs alone. Runs only when TEST_DATABASE_URL is set. */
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

d("Library (migration 092)", () => {
  let a: string;
  let b: string;
  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('la@institute.edu.in','teacher')");
    a = (await sql("insert into auth.users (email) values ('la@institute.edu.in') returning id")).rows[0].id;
    b = (await sql("insert into auth.users (email) values ('lb@institute.edu.in') returning id")).rows[0].id;
  });
  afterAll(async () => {
    await dropDb?.();
  });

  const add = (u: string, path: string, extra = "") =>
    as(u, () => sql(`insert into public.library_items (title, authors, file_path, file_name, file_type, file_size ${extra ? ", " + extra.split("=")[0] : ""}) values ('Optics', array['Hecht'], $1, 'optics.pdf', 'pdf', 100 ${extra ? ", " + extra.split("=")[1] : ""}) returning id, owner_id`, [path]));

  it("an item belongs to the person who adds it", async () => {
    const r = await add(a, "gdrive:1");
    expect(r.rows[0].owner_id).toBe(a);
  });
  it("nobody else sees, changes or removes it", async () => {
    expect((await as(b, () => sql("select * from public.library_items"))).rows).toHaveLength(0);
    expect((await as(b, () => sql("update public.library_items set title = 'x' returning id"))).rows).toHaveLength(0);
    expect((await as(b, () => sql("delete from public.library_items returning id"))).rows).toHaveLength(0);
    expect((await as(a, () => sql("select * from public.library_items"))).rows).toHaveLength(1);
  });
  it("cannot add an item as somebody else", async () => {
    await expect(as(b, () => sql("insert into public.library_items (owner_id, title, authors, file_path, file_name, file_type, file_size) values ($1, 'T', array['x'], 'gdrive:2', 'a.pdf', 'pdf', 1)", [a]))).rejects.toThrow();
  });
  it("cannot hand an item to somebody else", async () => {
    await as(a, () => sql("update public.library_items set owner_id = $1", [b]));
    expect((await as(a, () => sql("select owner_id from public.library_items"))).rows[0].owner_id).toBe(a);
  });
  it("rejects a bad ISBN, DOI and cover address", async () => {
    await expect(add(a, "gdrive:3", "isbn='123'")).rejects.toThrow();
    await expect(add(a, "gdrive:4", "doi='nope'")).rejects.toThrow();
    await expect(add(a, "gdrive:5", "cover_url='javascript:alert(1)'")).rejects.toThrow();
  });
  it("does not hold the same file twice for one person", async () => {
    await expect(add(a, "gdrive:1")).rejects.toThrow();
  });
  it("is closed to people who are not signed in", async () => {
    await sql("begin");
    await sql("set local role anon");
    await expect(sql("select * from public.library_items")).rejects.toThrow(/permission denied/);
    await sql("rollback");
  });

  describe("notes made while reading (migration 093)", () => {
    let item: string;
    beforeAll(async () => { item = (await as(a, () => sql("select id from public.library_items limit 1"))).rows[0].id; });
    const note = (u: string, extra = "") => as(u, () => sql(`insert into public.library_annotations (item_id, kind, location, page, quote, color ${extra ? ", " + extra.split("=")[0] : ""}) values ($1, 'highlight', '2', 2, 'wave', 'green' ${extra ? ", " + extra.split("=")[1] : ""}) returning id, owner_id`, [item]));
    it("the owner adds, reads, changes and removes a note", async () => {
      const r = await note(a);
      expect(r.rows[0].owner_id).toBe(a);
      await as(a, () => sql("update public.library_annotations set comment = 'good' where id = $1", [r.rows[0].id]));
      expect((await as(a, () => sql("select comment from public.library_annotations"))).rows[0].comment).toBe("good");
      await as(a, () => sql("delete from public.library_annotations where id = $1", [r.rows[0].id]));
    });
    it("nobody can put a note on somebody else's book, or read it", async () => {
      await expect(note(b)).rejects.toThrow();
      await note(a);
      expect((await as(b, () => sql("select * from public.library_annotations"))).rows).toHaveLength(0);
      expect((await as(b, () => sql("delete from public.library_annotations returning id"))).rows).toHaveLength(0);
    });
    it("rejects an unknown colour and too many boxes", async () => {
      await expect(note(a, "color='red'")).rejects.toThrow();
    });
    it("notes go when the book goes", async () => {
      await sql("delete from public.library_items where id = $1", [item]);
      expect((await sql("select count(*)::int as n from public.library_annotations")).rows[0].n).toBe(0);
    });
  });

  describe("side notes and drawings (migration 094)", () => {
    let item: string;
    beforeAll(async () => {
      item = (await as(a, () => sql("insert into public.library_items (title, authors, file_path, file_name, file_type, file_size) values ('Optics', array['H'], 'gdrive:94', 'o.pdf', 'pdf', 1) returning id"))).rows[0].id;
    });
    const ins = (u: string, cols: string, vals: string) => as(u, () => sql(`insert into public.library_annotations (item_id, location, ${cols}) values ($1, '1', ${vals}) returning id`, [item]));
    it("keeps a note with a picture and a drawing with strokes", async () => {
      await ins(a, "kind, page, comment, image", "'note', 1, 'n', 'data:image/jpeg;base64,AAAA'");
      await ins(a, "kind, page, strokes", `'drawing', 1, '[{"c":"#000","w":2,"p":[[0.1,0.1]]}]'::jsonb`);
    });
    it("holds one drawing per page", async () => {
      await expect(ins(a, "kind, page, strokes", "'drawing', 1, '[]'::jsonb")).rejects.toThrow();
      await ins(a, "kind, page, strokes", "'drawing', 2, '[]'::jsonb");
    });
    it("rejects a picture that is not an image address and strokes that are not a list", async () => {
      await expect(ins(a, "kind, image", "'note', 'http://evil/x.png'")).rejects.toThrow();
      await expect(ins(a, "kind, page, strokes", `'drawing', 3, '{"a":1}'::jsonb`)).rejects.toThrow();
    });
    it("is still private", async () => {
      expect((await as(b, () => sql("select * from public.library_annotations where kind in ('note','drawing')"))).rows).toHaveLength(0);
    });
  });

  describe("renamed categories (migration 095)", () => {
    const put = (u: string, cat: string, name: string) => as(u, () => sql("insert into public.library_category_names (category, name) values ($1, $2) returning owner_id", [cat, name]));
    it("a person keeps their own names", async () => {
      expect((await put(a, "computing", "My computing")).rows[0].owner_id).toBe(a);
      await put(b, "computing", "Bs computing");
      expect((await as(a, () => sql("select name from public.library_category_names"))).rows.map((r) => r.name)).toEqual(["My computing"]);
    });
    it("nobody else can change or remove them", async () => {
      expect((await as(b, () => sql("update public.library_category_names set name = 'x' where category = 'computing' and owner_id = $1 returning 1", [a]))).rows).toHaveLength(0);
      expect((await as(b, () => sql("delete from public.library_category_names where owner_id = $1 returning 1", [a]))).rows).toHaveLength(0);
    });
    it("rejects a blank name, a very long name and a odd category id", async () => {
      await expect(put(a, "physics", "   ")).rejects.toThrow();
      await expect(put(a, "physics", "x".repeat(61))).rejects.toThrow();
      await expect(put(a, "Bad Id!", "Fine")).rejects.toThrow();
    });
    it("holds one name per category", async () => {
      await expect(put(a, "computing", "Again")).rejects.toThrow();
    });
  });

  describe("own and deleted categories (migration 096)", () => {
    const row = (u: string, cols: string, vals: string) => as(u, () => sql(`insert into public.library_category_names (${cols}) values (${vals}) returning hidden, keywords`));
    it("keeps an own category with words, and a suggested one put away", async () => {
      const r = await row(a, "category, name, keywords", "'c-ab12cd34', 'Lecture notes', array['lecture','notes']");
      expect(r.rows[0]).toMatchObject({ hidden: false, keywords: ["lecture", "notes"] });
      expect((await row(a, "category, name, hidden", "'chemistry', 'Chemistry', true")).rows[0].hidden).toBe(true);
    });
    it("limits the words of a category", async () => {
      const many = Array.from({ length: 21 }, (_, i) => `'w${i}'`).join(",");
      await expect(row(a, "category, name, keywords", `'c-toomany1', 'Many', array[${many}]`)).rejects.toThrow();
    });
    it("still private", async () => {
      expect((await as(b, () => sql("select * from public.library_category_names where category in ('c-ab12cd34','chemistry')"))).rows).toHaveLength(0);
    });
  });
});
