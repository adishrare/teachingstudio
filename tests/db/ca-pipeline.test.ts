/**
 * End to end: PDF and PowerPoint uploaded in Study Materials → AI notes → CA questions.
 *
 * The fixture holds exactly what the app saved when a real 2-page PDF and a real 3-slide .pptx were uploaded
 * in Chrome (tests/e2e: materials, material_texts rows). Here those rows go into a real database with all
 * migrations and row-level security, served by a real PostgREST (as on Supabase), and the real ca-questions
 * Edge Function code runs against it. Only Gemini is a stand-in that records what it is sent.
 *
 * Runs when TEST_DATABASE_URL and POSTGREST_BIN are set.
 */
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const run = Boolean(process.env.TEST_DATABASE_URL && process.env.POSTGREST_BIN);
const d = run ? describe : describe.skip;

const SECRET = "test-secret-for-postgrest-only-0123456789abcdef";
const PORT = 3911;
const COURSE = "22222222-2222-4222-8222-222222222222";
const T1 = "33333333-3333-4333-8333-333333333331"; // Z-transform (PDF)
const T2 = "33333333-3333-4333-8333-333333333332"; // FIR filters (PPTX)
const uploaded = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/uploaded-pdf-pptx.json"), "utf8")) as {
  materials: Record<string, unknown>[];
  material_texts: { material_id: string; version: number; pages: string[] }[];
};

const jwtFor = (sub: string) => {
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const body = `${enc({ alg: "HS256", typ: "JWT" })}.${enc({ sub, role: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })}`;
  return `${body}.${crypto.createHmac("sha256", SECRET).update(body).digest("base64url")}`;
};

interface GeminiCall {
  system: string;
  parts: string[];
}

d("PDF + PPTX in Study Materials → AI notes → CA questions (real DB, PostgREST, function code)", () => {
  let db: Client;
  let drop: () => Promise<void>;
  let pgrst: ChildProcess;
  let handler: (r: Request) => Promise<Response>;
  let teacher: string;
  let student: string;
  const gemini: GeminiCall[] = [];
  let geminiReply: (c: GeminiCall) => string = () => "";
  const realFetch = globalThis.fetch;

  const sql = (q: string, p: unknown[] = []) => db.query(q, p);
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
  async function signUp(email: string): Promise<string> {
    const r = await sql("insert into auth.users (email) values ($1) returning id", [email]);
    return r.rows[0].id;
  }
  const call = async (sub: string, body: object) => {
    const res = await handler(
      new Request("http://fn.local/ca-questions", {
        method: "POST",
        headers: { Authorization: `Bearer ${jwtFor(sub)}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
    );
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    drop = fresh.drop;
    // auth.uid() as on Supabase: PostgREST 12 passes the token's claims as request.jwt.claims
    await sql(`create or replace function auth.uid() returns uuid language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                         (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$`);
    await sql(`do $$ begin
      if not exists (select 1 from pg_roles where rolname = 'authenticator') then
        begin create role authenticator login noinherit; exception when duplicate_object or unique_violation then null; end;
      end if; end $$`);
    await sql("grant anon, authenticated to authenticator");

    await sql("insert into public.role_grants (email, role) values ('t@institute.edu.in','teacher')");
    teacher = await signUp("t@institute.edu.in");
    student = await signUp("s@institute.edu.in");
    await as(teacher, async () => {
      const ay = await sql("insert into public.academic_years (teacher_id, label) values (auth.uid(), '2026-2027') returning id");
      const sem = await sql(
        "insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, auth.uid(), 'Odd', '2026-07-15') returning id",
        [ay.rows[0].id]
      );
      await sql(
        "insert into public.courses (id, semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, $2, auth.uid(), 'Digital Signal Processing', 'EC501', 5, 3)",
        [COURSE, sem.rows[0].id]
      );
      const co1 = await sql("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO1', 'Explain FIR filter properties', 2) returning id", [COURSE]);
      const co2 = await sql("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO2', 'Apply the Z-transform to find the ROC', 3) returning id", [COURSE]);
      await sql("insert into public.topics (id, course_id, module_name, title, co_ids) values ($1, $2, 'Module 1', 'Z-transform and ROC', $3)", [T1, COURSE, [co2.rows[0].id]]);
      await sql("insert into public.topics (id, course_id, module_name, title, co_ids) values ($1, $2, 'Module 2', 'FIR filters', $3)", [T2, COURSE, [co1.rows[0].id]]);
      // Exactly what the app saved after the uploads
      for (const m of uploaded.materials) {
        await sql(
          `insert into public.materials (id, course_id, kind, title, topic_ids, url, note_text, versions, current_version, visibility, allow_download, sort_order)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [m.id, m.course_id, m.kind, m.title, m.topic_ids, m.url, m.note_text, JSON.stringify(m.versions), m.current_version, m.visibility, m.allow_download, m.sort_order]
        );
      }
      for (const t of uploaded.material_texts) {
        await sql("insert into public.material_texts (material_id, version, pages) values ($1, $2, $3)", [t.material_id, t.version, JSON.stringify(t.pages)]);
      }
    });

    // PostgREST in front of the database, as on Supabase
    const base = new URL(process.env.TEST_DATABASE_URL!);
    const dbUri = `postgres://authenticator@/${db.database}?host=${base.searchParams.get("host") ?? "/tmp/pg"}&port=${base.port || 5432}`;
    pgrst = spawn(process.env.POSTGREST_BIN!, [], {
      env: { PGRST_DB_URI: dbUri, PGRST_DB_SCHEMAS: "public", PGRST_DB_ANON_ROLE: "anon", PGRST_JWT_SECRET: SECRET, PGRST_SERVER_PORT: String(PORT), PGRST_LOG_LEVEL: "error" } as unknown as NodeJS.ProcessEnv,
      stdio: "ignore",
    });
    for (let i = 0; i < 50; i++) {
      try {
        if ((await realFetch(`http://localhost:${PORT}/`)).ok) break;
      } catch {
        /* starting */
      }
      await new Promise((r) => setTimeout(r, 200));
    }

    // The network as the function sees it: Supabase REST → PostgREST; Gemini → the stand-in.
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith("http://sb.local/rest/v1/")) {
        const h = new Headers(init?.headers);
        h.delete("apikey");
        return realFetch(`http://localhost:${PORT}/${url.slice("http://sb.local/rest/v1/".length)}`, { ...init, headers: h });
      }
      if (url.startsWith("https://generativelanguage.googleapis.com/")) {
        const req = JSON.parse(String(init?.body));
        const c: GeminiCall = { system: req.systemInstruction.parts[0].text, parts: req.contents[0].parts.map((p: { text?: string }) => p.text ?? "") };
        gemini.push(c);
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: geminiReply(c) }] } }],
            usageMetadata: { promptTokenCount: 1500 + gemini.length, cachedContentTokenCount: gemini.length > 1 ? 1024 : 0, candidatesTokenCount: 400 },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      throw new Error(`unexpected request ${url}`);
    }) as typeof fetch;

    const env: Record<string, string> = { SUPABASE_URL: "http://sb.local", SUPABASE_ANON_KEY: "anon", GEMINI_API_KEY: "test-only" };
    (globalThis as { Deno?: unknown }).Deno = {
      env: { get: (k: string) => env[k] },
      serve: (h: (r: Request) => Promise<Response>) => {
        handler = h;
      },
    };
    await import("../../supabase/functions/ca-questions/index");
  }, 60000);

  afterAll(async () => {
    globalThis.fetch = realFetch;
    delete (globalThis as { Deno?: unknown }).Deno;
    pgrst?.kill();
    await drop?.();
  });

  it("PDF topic: the function reads both pages' text, with page ids, and saves the notes", async () => {
    geminiReply = (c) => {
      expect(c.system).toContain("You condense a teacher's lecture material");
      // Stand-in notes: the material itself, without its headings
      return c.parts[0]!
        .split("\n")
        .filter((l) => !/^(MATERIAL:|TOPIC:|# )/.test(l))
        .join("\n");
    };
    const r = await call(teacher, { task: "notes", courseId: COURSE, topicId: T1 });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, cached: false });
    const sent = gemini.at(-1)!.parts[0]!;
    expect(sent).toContain("TOPIC: Z-transform and ROC");
    expect(sent).toMatch(/\[m[0-9a-f]{5}-p1\] Z-Transform: Definition/);
    expect(sent).toMatch(/\[m[0-9a-f]{5}-p2\] Worked example/);
    expect(sent).toContain("Its pole is at z = 0.5, so the ROC is |z| > 0.5.");
    const saved = await as(teacher, () => sql("select source_key, notes from public.topic_notes where topic_id = $1", [T1]));
    expect(saved.rows[0].notes).toContain("|z| > 0.5");
    expect(saved.rows[0].source_key).toBe(r.body.fingerprint);
  });

  it("PPTX topic: every slide's text is read and the repeated footer is dropped", async () => {
    const r = await call(teacher, { task: "notes", courseId: COURSE, topicId: T2 });
    expect(r.body).toMatchObject({ ok: true, cached: false });
    const sent = gemini.at(-1)!.parts[0]!;
    expect(sent).toMatch(/\[m[0-9a-f]{5}-p1\] FIR filters/);
    expect(sent).toContain("Linear phase when h[n] is symmetric: h[n] = h[N-1-n].");
    expect(sent).toMatch(/\[m[0-9a-f]{5}-p3\] Window method/);
    expect(sent).not.toContain("ECE DEPT - DSP");
  });

  it("notes are made once: asking again uses no AI call", async () => {
    const before = gemini.length;
    const r = await call(teacher, { task: "notes", courseId: COURSE, topicId: T1 });
    expect(r.body).toMatchObject({ ok: true, cached: true });
    expect(gemini.length).toBe(before);
  });

  it("questions from both topics: prompt order is rules → course → notes → task, and checked items come back", async () => {
    const pdfId = uploaded.material_texts.find((t) => t.pages[0]!.startsWith("Z-Transform"))!.material_id;
    const label = `m${pdfId.replace(/-/g, "").slice(0, 5)}`;
    geminiReply = () =>
      JSON.stringify([
        { q: "For x[n] = (0.5)^n u[n], what is the ROC of X(z)?", o: ["|z| > 0.5", "|z| < 0.5", "|z| > 2", "All z"], a: 0, e: "Pole at 0.5; causal.", co: "CO2", bl: 3, v: "determine", t: 45, s: `${label}-p2` },
        { q: "Why are FIR filters always stable?", o: ["Finite-length h[n]", "Poles outside the unit circle", "Feedback", "Linear phase"], a: 0, e: "Finite sum.", co: "CO1", bl: 2, v: "explain", t: 30, s: "zzz" },
        { q: "Bad item", o: ["a", "b"], a: 0, e: "", co: "CO1", bl: 1, v: "define", t: 30, s: "" },
      ]);
    const r = await call(teacher, { task: "questions", courseId: COURSE, topicIds: [T1, T2], count: 2, maxLowPct: 50, coCodes: ["CO1", "CO2"], avoid: [] });
    expect(r.status).toBe(200);
    const sent = gemini.at(-1)!;
    expect(sent.system).toContain("You write multiple-choice questions for engineering classes.");
    expect(sent.parts[0]).toBe(
      "COURSE: EC501 Digital Signal Processing, year 3\nCOs (code: max level: statement):\nCO1: 2: Explain FIR filter properties\nCO2: 3: Apply the Z-transform to find the ROC"
    );
    expect(sent.parts[1]).toMatch(/^MATERIAL \(topic notes; page ids in \[ \]\):\n## Z-transform and ROC\n/);
    expect(sent.parts[1]).toContain("## FIR filters");
    expect(sent.parts[2]).toBe("TASK: 2 questions. Mix: level 1-2 <= 50%, level 3-4 >= 50%.\nUse COs: CO1,CO2.");
    const items = r.body.items as { q: string; co: string; s: string | null }[];
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ co: "CO2", s: `${label}-p2` });
    expect(items[1]).toMatchObject({ co: "CO1", s: null }); // unknown page id dropped
    const usage = await as(teacher, () => sql("select task, provider, cache_hit from public.ai_usage order by id"));
    expect(usage.rows.map((u) => `${u.task}:${u.provider}`)).toEqual(["notes:gemini", "notes:gemini", "notes:cache", "questions:gemini"]);
  });

  it("an identical request is served from the result cache, without AI", async () => {
    const before = gemini.length;
    const r = await call(teacher, { task: "questions", courseId: COURSE, topicIds: [T1, T2], count: 2, maxLowPct: 50, coCodes: ["CO1", "CO2"], avoid: [] });
    expect(r.body).toMatchObject({ ok: true, cached: true });
    expect(gemini.length).toBe(before);
  });

  it("a new version of the PDF makes the notes stale, so they are written again", async () => {
    const pdf = uploaded.materials.find((m) => String(m.title).startsWith("z transform"))!;
    await as(teacher, async () => {
      await sql("update public.materials set current_version = 2 where id = $1", [pdf.id]);
      await sql("insert into public.material_texts (material_id, version, pages) values ($1, 2, $2)", [pdf.id, JSON.stringify(["Revised: ROC of a two-sided sequence is an annulus r1 < |z| < r2."])]);
    });
    geminiReply = (c) => c.parts[0]!.split("\n").filter((l) => !/^(MATERIAL:|TOPIC:|# )/.test(l)).join("\n");
    const r = await call(teacher, { task: "notes", courseId: COURSE, topicId: T1 });
    expect(r.body).toMatchObject({ ok: true, cached: false });
    expect(gemini.at(-1)!.parts[0]).toContain("annulus r1 < |z| < r2");
    expect(gemini.at(-1)!.parts[0]).not.toContain("Worked example");
  });

  it("a student cannot use the function", async () => {
    const r = await call(student, { task: "notes", courseId: COURSE, topicId: T1 });
    expect(r.status).toBe(403);
    expect(r.body.error).toBe("teachers_only");
  });
});
