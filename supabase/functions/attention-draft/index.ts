// Supabase Edge Function: attention-draft
//
// Drafts a support plan and a short note for each teacher concerned, for a student who needs attention (DA-25). Only pseudonymised numbers
// are sent: no name, roll number, email or teacher; subjects by code and title only (AI-3). Groq only (AI-4), and only after the Groq data-use
// check is confirmed: the function refuses unless the secret ATTENTION_AI_ENABLED is set to "yes". The administrator edits and approves; nothing
// is saved here, and the student never sees the result (DA-28).
//
// Secrets: GROQ_API_KEY (required), ATTENTION_AI_ENABLED = yes (switch), GROQ_MODEL (optional). Everything below "Deno only" runs only in Supabase.

export interface AttentionInput {
  category: "single" | "special" | "attendance";
  combinedPercentile?: number | null;
  attendance?: number | null;
  subjects: { code: string; name?: string; type?: string; percentile?: number | null; attendance?: number | null; tests?: number | null; assignments?: number | null; weak?: boolean }[];
}
export interface AttentionDraft { plan: string; notes: { code: string; note: string }[]; mentor: boolean; counselling: boolean }

export const SYSTEM_PROMPT = `You help an engineering department support a student who is struggling. You see only numbers for one anonymous student: percentile
within each class (0 to 100, low is weak), attendance, test and assignment percentages. Write:
1. "plan": two to four plain sentences proposing supportive, practical steps (extra doubt sessions, peer study group, attendance follow-up,
   a catch-up plan for the weak subjects). Be kind and neutral; never label the student ("slow", "weak student") and never guess at causes.
2. "notes": for each weak subject (those with "weak": true, or all subjects if the case is about attendance) one short note, 1 to 2 sentences, for
   that subject's teacher saying what to look at and what remedial help to consider. Use the subject code given.
3. "mentor": true if the student should be met by a mentor because several subjects are affected; "counselling": true only if attendance
   is very low (below 50) across subjects.
Use only the numbers given; do not invent facts, names or dates. Reply with JSON only:
{"plan": "...", "notes": [{"code": "EC501", "note": "..."}], "mentor": false, "counselling": false}`;

const clean = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? Math.round(x) : null);

export function buildPrompt(e: AttentionInput): string {
  const lines = [`CASE TYPE: ${clean(e.category, 12)}`, `COMBINED PERCENTILE: ${num(e.combinedPercentile) ?? "not available"}; ATTENDANCE: ${num(e.attendance) ?? "not available"}%`];
  for (const s of (e.subjects ?? []).slice(0, 12))
    lines.push(`${clean(s.code, 14)} ${clean(s.name, 60)} (${clean(s.type, 10)}): percentile ${num(s.percentile) ?? "n/a"}, attendance ${num(s.attendance) ?? "n/a"}%, tests ${num(s.tests) ?? "n/a"}%, assignments ${num(s.assignments) ?? "n/a"}%${s.weak ? ", WEAK" : ""}`);
  return lines.join("\n");
}

/** Keep a safe, bounded draft whatever the model returned; notes only for subjects of this case. */
export function normaliseDraft(raw: unknown, codes: string[]): AttentionDraft {
  const r = (raw ?? {}) as { plan?: unknown; notes?: unknown; mentor?: unknown; counselling?: unknown };
  const ok = new Set(codes.map((c) => c.toLowerCase()));
  const notes = (Array.isArray(r.notes) ? r.notes : [])
    .map((n) => ({ code: clean((n as { code?: unknown })?.code, 14), note: clean((n as { note?: unknown })?.note, 600) }))
    .filter((n) => n.note && ok.has(n.code.toLowerCase()))
    .slice(0, 12);
  return { plan: clean(r.plan, 1500), notes, mentor: r.mentor === true, counselling: r.counselling === true };
}

export function parseModelJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { return JSON.parse(t); } catch { /* fall through */ }
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new Error("The AI did not return JSON.");
}

// ---- Deno only ----
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  // deno-lint-ignore no-explicit-any
  const env = (globalThis as any).Deno.env;
  if (env.get("ATTENTION_AI_ENABLED") !== "yes") return json({ ok: false, error: "ai_not_enabled" }, 503);
  const groqKey = env.get("GROQ_API_KEY");
  if (!groqKey) return json({ ok: false, error: "ai_not_configured" }, 503);
  const auth = req.headers.get("Authorization") ?? "";
  const url = env.get("SUPABASE_URL");
  const anon = env.get("SUPABASE_ANON_KEY");
  if (!auth.startsWith("Bearer ") || !url || !anon) return json({ ok: false, error: "unauthorised" }, 401);
  let body: { caseId?: string };
  try { body = await req.json(); } catch { return json({ ok: false, error: "bad_request" }, 400); }
  if (!body.caseId || !/^[0-9a-f-]{36}$/i.test(body.caseId)) return json({ ok: false, error: "bad_request" }, 400);
  // The pseudonymised evidence comes from the database under the caller's own admin rights, never from the browser.
  const res0 = await fetch(`${url}/rest/v1/rpc/adm_attention_ai_input`, { method: "POST", headers: { apikey: anon, Authorization: auth, "Content-Type": "application/json" }, body: JSON.stringify({ p_case: body.caseId }) });
  const input = res0.ok ? await res0.json() : null;
  if (!input || input.ok !== true) return json({ ok: false, error: "admins_only" }, 403);
  const e = input as AttentionInput;
  try {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${groqKey}` },
      body: JSON.stringify({ model: env.get("GROQ_MODEL") ?? "openai/gpt-oss-120b", temperature: 0.2, response_format: { type: "json_object" }, messages: [{ role: "system", content: SYSTEM_PROMPT }, { role: "user", content: buildPrompt(e) }] }),
    });
    if (!res.ok) throw new Error(`Groq ${res.status}`);
    const data = await res.json();
    const draft = normaliseDraft(parseModelJson(data?.choices?.[0]?.message?.content ?? ""), e.subjects.map((s) => s.code));
    return json({ ok: true, provider: "groq", draft });
  } catch (err) {
    return json({ ok: false, error: "ai_failed", detail: err instanceof Error ? err.message.slice(0, 200) : "failed" }, 502);
  }
}
// deno-lint-ignore no-explicit-any
const D = (globalThis as any).Deno;
if (typeof D !== "undefined") D.serve(handler);
