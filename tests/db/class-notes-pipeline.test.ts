/**
 * End to end: recorded lecture → Whisper transcript → class note → style card (migration 012 and the
 * Edge Function "class-notes").
 *
 * A real database with every migration and row-level security, served by a real PostgREST (as on
 * Supabase), runs the real function code. Storage downloads are answered from storage.objects under the
 * caller's own rights (so the bucket policy is tested too); Groq Whisper and Gemini are stand-ins that
 * record exactly what they are sent.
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
const PORT = 3912;
const COURSE = "44444444-4444-4444-8444-444444444444";
const T1 = "55555555-5555-4555-8555-555555555551";
const uploaded = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/uploaded-pdf-pptx.json"), "utf8")) as {
  materials: Record<string, unknown>[];
  material_texts: { material_id: string; version: number; pages: string[] }[];
};

const jwtFor = (sub: string) => {
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const body = `${enc({ alg: "HS256", typ: "JWT" })}.${enc({ sub, role: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })}`;
  return `${body}.${crypto.createHmac("sha256", SECRET).update(body).digest("base64url")}`;
};
const subOf = (auth: string) => JSON.parse(Buffer.from(auth.replace(/^Bearer /, "").split(".")[1]!, "base64url").toString()).sub as string;

d("Lecture → Whisper transcript → class note → style card (real DB, PostgREST, function code)", () => {
  let db: Client;
  let drop: () => Promise<void>;
  let pgrst: ChildProcess;
  let handler: (r: Request) => Promise<Response>;
  let teacher: string, other: string, studentUser: string;
  let recId: string, rec2Id: string;
  const whisper: { fields: Record<string, string>; bytes: number }[] = [];
  const gemini: { system: string; parts: string[] }[] = [];
  let geminiReply = "";
  const realFetch = globalThis.fetch;
  const fileIds = uploaded.materials.filter((m) => m.kind === "file").map((m) => String(m.id));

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
  const signUp = async (email: string) => (await sql("insert into auth.users (email) values ($1) returning id", [email])).rows[0].id as string;
  const call = async (sub: string, body: object) => {
    const res = await handler(
      new Request("http://fn.local/class-notes", { method: "POST", headers: { Authorization: `Bearer ${jwtFor(sub)}`, "Content-Type": "application/json" }, body: JSON.stringify(body) })
    );
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    drop = fresh.drop;
    await sql(`create or replace function auth.uid() returns uuid language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                         (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$`);
    await sql(`do $$ begin if not exists (select 1 from pg_roles where rolname = 'authenticator') then begin create role authenticator login noinherit; exception when duplicate_object or unique_violation then null; end; end if; end $$`);
    await sql("grant anon, authenticated to authenticator");

    await sql("insert into public.role_grants (email, role) values ('t@institute.edu.in','teacher'), ('o@institute.edu.in','teacher')");
    teacher = await signUp("t@institute.edu.in");
    other = await signUp("o@institute.edu.in");
    studentUser = await signUp("ishita@institute.edu.in");
    await as(teacher, async () => {
      const ay = await sql("insert into public.academic_years (teacher_id, label) values (auth.uid(), '2026-2027') returning id");
      const sem = await sql("insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, auth.uid(), 'Odd', '2026-07-15') returning id", [ay.rows[0].id]);
      await sql("insert into public.courses (id, semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, $2, auth.uid(), 'Digital Signal Processing', 'EC501', 5, 3)", [COURSE, sem.rows[0].id]);
      await sql("insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO2', 'Apply the Z-transform to find the ROC', 3)", [COURSE]);
      await sql("insert into public.topics (id, course_id, module_name, title) values ($1, $2, 'Module 1', 'Z-transform and ROC')", [T1, COURSE]);
      for (const [i, n] of ["Ishita Roy", "Arnab Das"].entries()) {
        const s = await sql("insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ($1, $2, $3, $4, auth.uid()) returning id", [
          n,
          `R${i}`,
          `U${i}`,
          i === 0 ? "ishita@institute.edu.in" : "arnab@institute.edu.in",
        ]);
        await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [COURSE, s.rows[0].id]);
      }
      for (const m of uploaded.materials) {
        await sql(
          `insert into public.materials (id, course_id, kind, title, topic_ids, url, note_text, versions, current_version, visibility, allow_download, sort_order)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [m.id, COURSE, m.kind, m.title, [T1], m.url, m.note_text, JSON.stringify(m.versions), m.current_version, m.visibility, m.allow_download, m.sort_order]
        );
      }
      for (const t of uploaded.material_texts) await sql("insert into public.material_texts (material_id, version, pages) values ($1, $2, $3)", [t.material_id, t.version, JSON.stringify(t.pages)]);

      // What the app does after recording: a lecture with two 10-minute parts, uploaded to the bucket.
      recId = (await sql("insert into public.lecture_recordings (course_id, title, topic_ids, language) values ($1, 'The Z-transform', $2, 'auto') returning id", [COURSE, [T1]])).rows[0].id;
      for (const idx of [0, 1]) {
        const p = `${COURSE}/${recId}/0${idx}.webm`;
        await sql("insert into storage.objects (bucket_id, name) values ('lectures', $1)", [p]);
        await sql("insert into public.lecture_segments (recording_id, idx, storage_path, mime, bytes, offset_s, duration_s) values ($1, $2, $3, 'audio/webm', 2400000, $4, 600)", [
          recId,
          idx,
          p,
          idx * 600,
        ]);
      }
      rec2Id = (await sql("insert into public.lecture_recordings (course_id, title) values ($1, 'Not transcribed') returning id", [COURSE])).rows[0].id;
      await sql("insert into public.lecture_segments (recording_id, idx, storage_path, offset_s, duration_s) values ($1, 0, $2, 0, 600)", [rec2Id, `${COURSE}/${rec2Id}/00.webm`]);
    });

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

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith("http://sb.local/rest/v1/")) {
        const h = new Headers(init?.headers);
        h.delete("apikey");
        return realFetch(`http://localhost:${PORT}/${url.slice("http://sb.local/rest/v1/".length)}`, { ...init, headers: h });
      }
      if (url.startsWith("http://sb.local/storage/v1/object/lectures/")) {
        // Storage answers under the caller's own rights: the bucket policy decides.
        const name = decodeURIComponent(url.slice("http://sb.local/storage/v1/object/lectures/".length));
        const sub = subOf(new Headers(init?.headers).get("Authorization") ?? "");
        const seen = await as(sub, () => sql("select 1 from storage.objects where bucket_id = 'lectures' and name = $1", [name]));
        return seen.rowCount ? new Response(new Uint8Array(2048), { status: 200, headers: { "content-type": "audio/webm" } }) : new Response("not found", { status: 400 });
      }
      if (url === "https://api.groq.com/openai/v1/audio/transcriptions") {
        const form = init!.body as FormData;
        const fields: Record<string, string> = {};
        let bytes = 0;
        for (const [k, v] of form.entries()) {
          if (typeof v === "string") fields[k] = v;
          else bytes = (v as Blob).size;
        }
        whisper.push({ fields, bytes });
        const part = whisper.length;
        return new Response(
          JSON.stringify({
            language: "english",
            duration: 600,
            segments:
              part === 1
                ? [
                    { start: 0, end: 20, text: " Good morning. Today the Z-transform.", avg_logprob: -0.2, no_speech_prob: 0.01 },
                    { start: 20, end: 45, text: " Ishita Roy, what is the ROC? This is important: the ROC has no poles.", avg_logprob: -0.3, no_speech_prob: 0.01 },
                    { start: 45, end: 50, text: " (noise)", avg_logprob: -1.8, no_speech_prob: 0.7 },
                  ]
                : [{ start: 5, end: 30, text: " For a right-sided sequence the ROC is outside the outermost pole. Arnab, note this.", avg_logprob: -0.25, no_speech_prob: 0.02 }],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.startsWith("https://generativelanguage.googleapis.com/")) {
        const req = JSON.parse(String(init?.body));
        gemini.push({ system: req.systemInstruction.parts[0].text, parts: req.contents[0].parts.map((p: { text?: string }) => p.text ?? "") });
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: geminiReply }] } }], usageMetadata: { promptTokenCount: 9000, cachedContentTokenCount: 2048, candidatesTokenCount: 3000 } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`unexpected request ${url}`);
    }) as typeof fetch;

    const env: Record<string, string> = { SUPABASE_URL: "http://sb.local", SUPABASE_ANON_KEY: "anon", GEMINI_API_KEY: "test-only", GROQ_API_KEY: "test-only" };
    (globalThis as { Deno?: unknown }).Deno = {
      env: { get: (k: string) => env[k] },
      serve: (h: (r: Request) => Promise<Response>) => {
        handler = h;
      },
    };
    await import("../../supabase/functions/class-notes/index");
  }, 60000);

  afterAll(async () => {
    globalThis.fetch = realFetch;
    delete (globalThis as { Deno?: unknown }).Deno;
    pgrst?.kill();
    await drop?.();
  });

  it("only the course's teacher can use the function, see recordings or reach the audio", async () => {
    expect((await call(other, { task: "transcribe", courseId: COURSE, recordingId: recId, idx: 0 })).status).toBe(403);
    expect((await call(studentUser, { task: "note", courseId: COURSE, recordingId: recId })).status).toBe(403);
    expect((await as(other, () => sql("select * from public.lecture_recordings"))).rowCount).toBe(0);
    expect((await as(studentUser, () => sql("select * from public.lecture_segments"))).rowCount).toBe(0);
    expect((await as(studentUser, () => sql("select * from storage.objects where bucket_id = 'lectures'"))).rowCount).toBe(0);
    await expect(as(other, () => sql("insert into storage.objects (bucket_id, name) values ('lectures', $1)", [`${COURSE}/x/00.webm`]))).rejects.toThrow();
    const b = await sql("select public, file_size_limit from storage.buckets where id = 'lectures'");
    expect(b.rows[0]).toEqual({ public: false, file_size_limit: "26214400" });
  });

  it("transcribes each part with Whisper Large v3, in lecture time, with the course vocabulary", async () => {
    const r0 = await call(teacher, { task: "transcribe", courseId: COURSE, recordingId: recId, idx: 0 });
    expect(r0.status).toBe(200);
    const r1 = await call(teacher, { task: "transcribe", courseId: COURSE, recordingId: recId, idx: 1 });
    expect(r1.status).toBe(200);
    expect(whisper[0]!.fields).toMatchObject({ model: "whisper-large-v3", response_format: "verbose_json", "timestamp_granularities[]": "segment", temperature: "0" });
    expect(whisper[0]!.fields.language).toBeUndefined(); // "auto": Whisper detects English, Bengali or mixed
    expect(whisper[0]!.fields.prompt).toContain("Digital Signal Processing. Z-transform and ROC.");
    expect(whisper[0]!.bytes).toBe(2048);
    const rows = await as(teacher, () => sql("select idx, transcript, detected_language from public.lecture_segments where recording_id = $1 order by idx", [recId]));
    expect(rows.rows[0].transcript[0]).toEqual({ s: 0, e: 20, t: "Good morning. Today the Z-transform." });
    expect(rows.rows[0].transcript[2]).toMatchObject({ t: "(noise)", u: 1 });
    expect(rows.rows[1].transcript[0]).toMatchObject({ s: 605, e: 630 }); // part 2 starts at 10:00
    expect(rows.rows[0].detected_language).toBe("english");
    // A second request for a done part costs nothing.
    const again = await call(teacher, { task: "transcribe", courseId: COURSE, recordingId: recId, idx: 0 });
    expect(again.body).toMatchObject({ ok: true, cached: true });
    expect(whisper).toHaveLength(2);
    const usage = await as(teacher, () => sql("select task, provider, model, audio_seconds from public.ai_usage where task = 'transcribe' and cache_hit = false"));
    expect(usage.rows).toEqual([
      { task: "transcribe", provider: "groq", model: "whisper-large-v3", audio_seconds: 600 },
      { task: "transcribe", provider: "groq", model: "whisper-large-v3", audio_seconds: 600 },
    ]);
  });

  it("refuses a note before every part is transcribed", async () => {
    const r = await call(teacher, { task: "note", courseId: COURSE, recordingId: rec2Id });
    expect(r.status).toBe(422);
    expect(r.body.error).toBe("not_transcribed");
  });

  it("writes the note from the style card, slides and the name-free transcript, in cache-friendly order", async () => {
    await as(teacher, () => sql("insert into public.teaching_styles (card, prefs) values ('I start with intuition, then the definition.', '{\"language\":\"en\",\"derivations\":true}')"));
    geminiReply = `# The Z-transform\n*2026-12-08 · EC501*\n\n## Definition {src: m${fileIds[0]!.replace(/-/g, "").slice(0, 5)}-p1; 0:00}\n${"Text. ".repeat(80)}\n\n> [!emphasis]\n> The ROC has no poles.\n\n\`\`\`plot\n{"x":{"min":0,"max":1},"curves":[{"expr":"x"}]}\n\`\`\`\n`;
    const r = await call(teacher, { task: "note", courseId: COURSE, recordingId: recId, materialIds: fileIds, instruction: "Keep it to 3 pages" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, namesRemoved: 2, model: "gemini-flash-latest" });
    const sent = gemini.at(-1)!;
    expect(sent.system).toContain("FAITHFULNESS");
    expect(sent.parts[0]).toMatch(/^TEACHING STYLE CARD\nI start with intuition/);
    expect(sent.parts[1]).toMatch(/^COURSE EC501: Digital Signal Processing\nCOs:\nCO2 \(BL3\)/);
    expect(sent.parts[2]).toMatch(/^SLIDES AND FILES SHOWN IN CLASS\n# m[0-9a-f]{5}: /);
    expect(sent.parts[2]).toMatch(/\[m[0-9a-f]{5}-p1\]/);
    expect(sent.parts[3]).toMatch(/^TRANSCRIPT/);
    expect(sent.parts[3]).toContain("[0:00] Good morning. Today the Z-transform. [student], what is the ROC?");
    expect(sent.parts[3]).toContain("[0:45 ?] (noise)");
    expect(sent.parts[3]).toContain("[10:05] For a right-sided sequence the ROC is outside the outermost pole. [student], note this.");
    expect(sent.parts.join("\n")).not.toMatch(/Ishita|Arnab|Roy\b/);
    expect(sent.parts[4]).toContain("The teacher's instruction (follow it): Keep it to 3 pages");
    const row = await as(teacher, () => sql("select status, draft_md, model, instruction, topic_ids from public.class_notes where id = $1", [r.body.noteId]));
    expect(row.rows[0]).toMatchObject({ status: "draft", model: "gemini-flash-latest", instruction: "Keep it to 3 pages", topic_ids: [T1] });
    expect(row.rows[0].draft_md).toContain("> [!emphasis]");
    expect((await as(other, () => sql("select * from public.class_notes"))).rowCount).toBe(0);

    // "Write again" replaces the draft in place.
    const again = await call(teacher, { task: "note", courseId: COURSE, recordingId: recId, materialIds: fileIds, replaceNoteId: r.body.noteId });
    expect(again.body.noteId).toBe(r.body.noteId);
    expect((await as(teacher, () => sql("select count(*)::int as n from public.class_notes"))).rows[0].n).toBe(1);
  });

  it("drafts a style card from the lectures, and proposes changes from the teacher's edits", async () => {
    geminiReply = "Introducing a topic: starts with intuition. ".repeat(10);
    const draft = await call(teacher, { task: "style", courseId: COURSE, mode: "draft" });
    expect(draft.status).toBe(200);
    expect(String(draft.body.card)).toContain("starts with intuition");
    expect(gemini.at(-1)!.parts[1]).toMatch(/^TRANSCRIPTS OF THIS TEACHER'S LECTURES/);
    expect(gemini.at(-1)!.parts[1]).not.toMatch(/Ishita|Arnab/);

    const none = await call(teacher, { task: "style", courseId: COURSE, mode: "update" });
    expect(none.body).toMatchObject({ ok: true, nothing: true });

    await as(teacher, () =>
      sql("update public.class_notes set status = 'approved', approved_at = now(), approved_md = replace(draft_md, 'The ROC has no poles.', 'Remember: the ROC never contains a pole.')")
    );
    geminiReply = JSON.stringify({ card: "Updated card.", changes: ["Uses 'Remember:' for emphasis."] });
    const upd = await call(teacher, { task: "style", courseId: COURSE, mode: "update" });
    expect(upd.body).toMatchObject({ ok: true, card: "Updated card.", changes: ["Uses 'Remember:' for emphasis."] });
    expect(gemini.at(-1)!.parts[1]).toContain("- > The ROC has no poles.\n+ > Remember: the ROC never contains a pole.");
  });

  it("Mastery check: one AI request, the note's practice questions first, written once even when asked twice at once", async () => {
    const note = (await as(teacher, () => sql("select id from public.class_notes limit 1"))).rows[0].id as string;
    await as(teacher, () =>
      sql("update public.class_notes set approved_md = $2 where id = $1", [
        note,
        "# Z\n\n## Definition\nText.\n\n## Practice questions\n1. Where is the ROC of a right-sided sequence? **[CO2 · BL3]**\n2. Can a ROC contain a pole? **[CO2 · BL2]**\n",
      ])
    );
    const item = (n: number) => ({
      versions: [0, 1].map((v) => ({ text: `Question ${n} version ${v}?`, options: ["one", "two", "three", "four"].map((o) => `${o} ${n}.${v}`), correct: (n + v) % 4, explanation: "Because.", bloom: 2 })),
    });
    geminiReply = JSON.stringify({ questions: Array.from({ length: 20 }, (_, i) => item(i + 1)) });
    const before = gemini.length;
    const [a, b] = await Promise.all([call(teacher, { task: "mastery", courseId: COURSE, noteId: note }), call(teacher, { task: "mastery", courseId: COURSE, noteId: note })]);
    const ok = [a, b].filter((r) => r.status === 200);
    const busy = [a, b].filter((r) => r.status === 409);
    expect(ok).toHaveLength(1);
    expect(busy).toHaveLength(1);
    expect(busy[0]!.body.error).toBe("busy");
    expect(gemini.length - before).toBe(1);
    const prompt = gemini.at(-1)!.parts.join("\n");
    expect(prompt).toContain("1. Where is the ROC of a right-sided sequence?");
    expect(gemini.at(-1)!.parts.at(-1)).not.toContain("[CO2");
    expect(ok[0]!.body).toMatchObject({ ok: true, questions: 20, versions: 40, fromNote: 2 });
    const set = (await as(teacher, () => sql("select id, status, released_at from public.mastery_sets where class_note_id = $1", [note]))).rows[0];
    expect(set).toMatchObject({ status: "draft", released_at: null });
    expect((await as(teacher, () => sql("select count(*)::int as n from public.mastery_questions where set_id = $1", [set.id]))).rows[0].n).toBe(40);

    // Asking again without "write new" costs nothing.
    const again = await call(teacher, { task: "mastery", courseId: COURSE, noteId: note });
    expect(again.body).toMatchObject({ ok: true, reused: true });
    expect(gemini.length - before).toBe(1);

    // A draft is not live: students see nothing and nothing is locked.
    const sUser = (await sql("select id from auth.users where email = 'ishita@institute.edu.in'")).rows[0].id as string;
    expect(await as(sUser, async () => (await sql("select public.my_mastery_notices() as r")).rows[0].r)).toEqual([]);
    expect(await as(sUser, async () => (await sql("select public.topic_lock($1) as r", [T1])).rows[0].r)).toBeNull();

    // Released: the student gets a notice on the dashboard.
    await as(teacher, () => sql("update public.mastery_sets set status = 'ready', released_at = now() where id = $1", [set.id]));
    const notices = await as(sUser, async () => (await sql("select public.my_mastery_notices() as r")).rows[0].r);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ setId: set.id, courseCode: "EC501", status: "not_started" });
    const opened = await as(sUser, async () => (await sql("select public.mastery_open($1) as r", [set.id])).rows[0].r);
    expect(opened.questions).toHaveLength(20);

    // Once a student has started, the questions cannot be replaced.
    const replace = await call(teacher, { task: "mastery", courseId: COURSE, noteId: note, force: true });
    expect(replace.status).toBe(409);
    expect(replace.body.error).toBe("students_started");
    expect(gemini.length - before).toBe(1);

    // The usage meter knows the task.
    const usage = await as(teacher, () => sql("select count(*)::int as n from public.ai_usage where task = 'mastery'"));
    expect(usage.rows[0].n).toBe(1);
  });

  it("each teacher sees only their own style card", async () => {
    expect((await as(other, () => sql("select * from public.teaching_styles"))).rowCount).toBe(0);
    await expect(as(other, () => sql("insert into public.teaching_styles (teacher_id, card) values ($1, 'x')", [teacher]))).rejects.toThrow();
  });
});
