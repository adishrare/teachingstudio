// Supabase Edge Function: gap-draft
//
// Drafts the statement of a curriculum gap and suggests actions from the programme-level evidence (GA-14). The administrator edits and
// approves; nothing is saved here. Only programme-level, non-personal data is sent to the AI: outcome wording, attainment and survey
// numbers, coverage counts and the points raised in committee meetings. No student or teacher is named (AI-3, AI-6).
// Uses only free AI: Gemini (default) with Groq as fallback (ZC-4).
//
// Secrets (Supabase > Edge Functions > Secrets): GEMINI_API_KEY (required unless GROQ_API_KEY is set), GROQ_API_KEY (optional),
// GEMINI_MODEL, GROQ_MODEL (optional). This single file is also imported by the app's unit tests: everything below the
// "Deno only" line runs only inside Supabase.

export const ACTION_KINDS = ["content", "addon", "lab", "workshop", "guest_lecture", "visit", "mooc", "other"] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];
export interface GapEvidence {
  gapType?: "curricular" | "delivery" | null;
  outcomes: { code: string; statement: string }[];
  source: string;
  attainment?: { combined?: number | null; direct?: number | null; courses?: number } | null;
  target?: number | null;
  coverage?: { courses?: number; mean?: number | null; strong?: number; blooms?: number[]; reasons?: string[] } | null;
  surveys?: Record<string, { mean?: number | null; n?: number }> | null;
  feedback?: { forum?: string; points?: string } | null;
  statement?: string;
}
export interface GapDraft { statement: string; type: "curricular" | "delivery"; actions: { kind: ActionKind; description: string }[] }

export const SYSTEM_PROMPT = `You help an engineering department prepare the "gap analysis" for NBA accreditation. A gap is a shortfall between what the
programme outcomes (POs and PSOs) require and what the curriculum or its delivery achieves.
Given the evidence for one gap, write:
1. "statement": one or two plain sentences stating the gap, naming the PO/PSO codes and the evidence (numbers only as given).
2. "type": "curricular" if the syllabus lacks the content or skill, or "delivery" if the content is taught but not attained. If the evidence
   does not decide it, choose the more likely one.
3. "actions": two to four concrete actions. Each has "kind", one of: content (content beyond the syllabus), addon (add-on course),
   lab (laboratory experiments), workshop, guest_lecture, visit (industrial visit), mooc (a MOOC such as SWAYAM or NPTEL), other, and a
   one-sentence "description". For a curricular gap prefer content, addon, lab, mooc; for a delivery gap prefer changes in teaching,
   remedial work, workshops and guest lectures.
Use only the evidence given; do not invent numbers, names, courses or dates. Reply with JSON only:
{"statement": "...", "type": "curricular", "actions": [{"kind": "workshop", "description": "..."}]}`;

const clean = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? Math.round(x * 100) / 100 : null);

export function buildPrompt(e: GapEvidence): string {
  const lines: string[] = [`SOURCE OF THIS CANDIDATE: ${clean(e.source, 40)}`];
  lines.push("OUTCOMES CONCERNED\n" + (e.outcomes ?? []).slice(0, 8).map((o) => `${clean(o.code, 10)}: ${clean(o.statement, 260)}`).join("\n"));
  if (e.attainment) lines.push(`ATTAINMENT (scale 0 to 3): combined ${num(e.attainment.combined) ?? "not available"}, direct ${num(e.attainment.direct) ?? "not available"}, from ${num(e.attainment.courses) ?? 0} courses; target ${num(e.target) ?? "not set"}`);
  if (e.coverage) lines.push(`COVERAGE IN THE ARTICULATION MATRIX: ${num(e.coverage.courses) ?? 0} courses map it, mean strength ${num(e.coverage.mean) ?? "none"}, ${num(e.coverage.strong) ?? 0} strong mappings, Bloom levels ${(e.coverage.blooms ?? []).join(", ") || "none"}; flagged: ${(e.coverage.reasons ?? []).map((r) => clean(r, 30)).join(", ")}`);
  if (e.surveys) lines.push("SURVEY MEANS (1 to 3): " + Object.entries(e.surveys).slice(0, 3).map(([k, v]) => `${clean(k, 12)} ${num(v?.mean) ?? "n/a"} from ${num(v?.n) ?? 0} ratings`).join("; "));
  if (e.feedback) lines.push(`POINT RAISED BY ${clean(e.feedback.forum, 80) || "a committee"}: ${clean(e.feedback.points, 900)}`);
  if (e.statement) lines.push(`CURRENT WORDING: ${clean(e.statement, 600)}`);
  if (e.gapType) lines.push(`THE ADMINISTRATOR HAS CLASSED IT AS: ${e.gapType}`);
  return lines.join("\n\n");
}

/** Keep a safe, bounded draft whatever the model returned. */
export function normaliseDraft(raw: unknown, fallbackType: "curricular" | "delivery" = "delivery"): GapDraft {
  const r = (raw ?? {}) as { statement?: unknown; type?: unknown; actions?: unknown };
  const kinds = new Set<string>(ACTION_KINDS);
  const actions = (Array.isArray(r.actions) ? r.actions : [])
    .map((a) => ({ kind: (kinds.has(String((a as { kind?: unknown })?.kind)) ? String((a as { kind?: unknown }).kind) : "other") as ActionKind, description: clean((a as { description?: unknown })?.description, 400) }))
    .filter((a) => a.description)
    .slice(0, 5);
  return { statement: clean(r.statement, 1200), type: r.type === "curricular" || r.type === "delivery" ? r.type : fallbackType, actions };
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

async function askJson(system: string, user: string): Promise<{ raw: unknown; provider: string }> {
  // deno-lint-ignore no-explicit-any
  const env = (globalThis as any).Deno.env;
  const geminiKey = env.get("GEMINI_API_KEY");
  const groqKey = env.get("GROQ_API_KEY");
  if (!geminiKey && !groqKey) throw Object.assign(new Error("no keys"), { code: "ai_not_configured" });
  const errors: string[] = [];
  if (geminiKey) {
    try {
      const model = env.get("GEMINI_MODEL") ?? "gemini-flash-latest";
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": geminiKey },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: user }] }], generationConfig: { temperature: 0.2, responseMimeType: "application/json" } }),
      });
      if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const data = await res.json();
      return { raw: parseModelJson(data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? ""), provider: "gemini" };
    } catch (e) { errors.push(e instanceof Error ? e.message : String(e)); }
  }
  if (groqKey) {
    try {
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${groqKey}` },
        body: JSON.stringify({ model: env.get("GROQ_MODEL") ?? "openai/gpt-oss-120b", temperature: 0.2, response_format: { type: "json_object" }, messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
      });
      if (!res.ok) throw new Error(`Groq ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const data = await res.json();
      return { raw: parseModelJson(data?.choices?.[0]?.message?.content ?? ""), provider: "groq" };
    } catch (e) { errors.push(e instanceof Error ? e.message : String(e)); }
  }
  throw Object.assign(new Error(errors.join(" | ").slice(0, 400)), { code: "ai_failed" });
}

async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  // deno-lint-ignore no-explicit-any
  const env = (globalThis as any).Deno.env;
  const auth = req.headers.get("Authorization") ?? "";
  const url = env.get("SUPABASE_URL");
  const anon = env.get("SUPABASE_ANON_KEY");
  if (!auth.startsWith("Bearer ") || !url || !anon) return json({ ok: false, error: "unauthorised" }, 401);
  // Only administrators of a department (or the coordinator's institute view is not enough: drafting is for the people who edit gaps).
  const check = await fetch(`${url}/rest/v1/rpc/adm_my_access`, { method: "POST", headers: { apikey: anon, Authorization: auth, "Content-Type": "application/json" }, body: "{}" });
  const access = check.ok ? await check.json() : null;
  const writer = access && (access.instituteAdmin === true || (Array.isArray(access.assignments) && access.assignments.some((a: { role?: string }) => a.role === "dept_admin")));
  if (!writer || access.twoStep !== true) return json({ ok: false, error: "admins_only" }, 403);
  let body: { evidence?: GapEvidence };
  try { body = await req.json(); } catch { return json({ ok: false, error: "bad_request" }, 400); }
  const e = body.evidence;
  if (!e || !Array.isArray(e.outcomes) || e.outcomes.length === 0) return json({ ok: false, error: "bad_request" }, 400);
  try {
    const r = await askJson(SYSTEM_PROMPT, buildPrompt(e));
    return json({ ok: true, provider: r.provider, draft: normaliseDraft(r.raw, e.gapType ?? "delivery") });
  } catch (err) {
    const code = (err as { code?: string }).code ?? "ai_failed";
    return json({ ok: false, error: code, detail: err instanceof Error ? err.message : String(err) }, code === "ai_not_configured" ? 503 : 502);
  }
}
// deno-lint-ignore no-explicit-any
const D = (globalThis as any).Deno;
if (typeof D !== "undefined") D.serve(handler);
