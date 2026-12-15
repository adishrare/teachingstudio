// ==== BEGIN control-gate ====
// Shared by every AI function (assignment-ai, ca-questions, class-notes). The block between the BEGIN and END lines is
// copied into each file, because each function is one self-contained file; tests/unit/control-gate.test.ts keeps the copies equal.
// It asks Wingfold Control which AIs to use for an operation, charges the credits, and later logs the cost or refunds a failure.
// If Control is not set up or cannot be reached, it answers "free AIs, no charge": Claude is never used without Control's say-so.

export type AiProvider = "gemini" | "groq" | "claude";
export interface RouteStep { provider: AiProvider; model?: string }
export const FREE_ROUTE: RouteStep[] = [{ provider: "gemini" }, { provider: "groq" }];

/** Keeps only well-formed steps (at most four); an empty answer means "use the free route". */
export function cleanRoute(v: unknown): RouteStep[] {
  if (!Array.isArray(v)) return [];
  const out: RouteStep[] = [];
  for (const s of v.slice(0, 4)) {
    const o = (s ?? {}) as { provider?: unknown; model?: unknown };
    if (o.provider !== "gemini" && o.provider !== "groq" && o.provider !== "claude") continue;
    const model = typeof o.model === "string" && /^[A-Za-z0-9._/:-]{1,80}$/.test(o.model) ? o.model : undefined;
    out.push(model ? { provider: o.provider, model } : { provider: o.provider });
  }
  return out;
}

/** The next midnight in Pacific time (when Gemini's daily free limit resets). */
export function nextPacificMidnight(now: Date): Date {
  const la = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", hourCycle: "h23" });
  let d = new Date(Math.ceil(now.getTime() / 3600000) * 3600000);
  for (let i = 0; i < 26 && Number(la.format(d)) !== 0; i++) d = new Date(d.getTime() + 3600000);
  return d;
}

/** The message a person sees when the free AIs are at their limit. */
export function busyText(retryAfterSeconds: number | undefined, daily: boolean, now: Date = new Date()): string {
  const lead = "The free AI is very busy right now because many people are using it.";
  if (daily || (retryAfterSeconds ?? 0) > 600) {
    const t = nextPacificMidnight(now).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true });
    return `${lead} The daily free allowance renews at about ${t} (India time). Please try again after that.`;
  }
  const mins = Math.max(1, Math.ceil((retryAfterSeconds ?? 60) / 60));
  return `${lead} Please try again in about ${mins} minute${mins === 1 ? "" : "s"}.`;
}

/** The message when the month's free AI capacity is used up. */
export function freeBusyText(renewsAt: unknown): string {
  const d = new Date(String(renewsAt ?? ""));
  const when = Number.isNaN(d.getTime()) ? "the start of next month" : d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "long" });
  return `The free AI is very busy right now because many people are using it. The free allowance renews on ${when} (India time). Please try again after that.`;
}

export type Gate =
  | { ok: true; steps: RouteStep[]; idem: string; email: string; task: string; tier: string; metered: boolean }
  | { ok: false; error: "no_credits" | "not_entitled" | "ai_busy"; message: string; needed?: number; balance?: number };

const gateEnv = (k: string): string => (globalThis as { Deno?: { env: { get(k: string): string | undefined } } }).Deno?.env.get(k) ?? "";

/** The e-mail of the signed-in person (from their own token). */
export async function gateUser(supabaseUrl: string, anon: string, auth: string): Promise<string> {
  try {
    const r = await fetch(`${supabaseUrl}/auth/v1/user`, { headers: { apikey: anon, Authorization: auth }, signal: AbortSignal.timeout(6000) });
    if (!r.ok) return "";
    const u = await r.json();
    return typeof u?.email === "string" ? u.email.toLowerCase() : "";
  } catch {
    return "";
  }
}

async function control(fn: string, args: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  const url = gateEnv("CONTROL_SUPABASE_URL").replace(/\/+$/, "");
  const key = gateEnv("CONTROL_SERVICE_ROLE_KEY");
  if (!url || !key) return null;
  try {
    const r = await fetch(`${url}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) return null;
    const j = await r.json();
    return j && typeof j === "object" ? (j as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Charges the credits for one operation and returns the AIs to try. `units` scales the price (e.g. batches of answers). */
export async function gateBegin(email: string, task: string, units: number): Promise<Gate> {
  const idem = `${task}-${crypto.randomUUID()}`;
  const free: Gate = { ok: true, steps: FREE_ROUTE, idem, email, task, tier: "free", metered: false };
  if (!email) return free;
  const r = await control("edu_ai_begin", { p_email: email, p_task: task, p_idem: idem, p_units: Math.max(1, Math.min(50, Math.round(units) || 1)) });
  if (!r) return free;
  if (r.ok === true) {
    const steps = cleanRoute(r.steps);
    return { ok: true, steps: steps.length ? steps : FREE_ROUTE, idem, email, task, tier: String(r.tier ?? "free"), metered: true };
  }
  if (r.error === "insufficient") {
    const needed = Number(r.needed) || undefined;
    const balance = Number((r.balance as { total?: unknown } | undefined)?.total);
    return { ok: false, error: "no_credits", needed, balance: Number.isFinite(balance) ? balance : undefined,
      message: `You do not have enough AI credits for this${needed ? ` (it needs ${needed})` : ""}. Buy more credits, or wait for your monthly credits to renew.` };
  }
  if (r.error === "free_busy") return { ok: false, error: "ai_busy", message: freeBusyText(r.renewsAt) };
  if (r.error === "not_entitled") return { ok: false, error: "not_entitled", message: "Your plan does not allow this right now. Please contact Wingfold Edu support." };
  return free;                                    // unknown task, unknown customer or no route: free AIs, no charge
}

/** Logs what the AI calls cost and, when the operation failed, gives the credits back. Never throws. */
export async function gateEnd(g: Gate, ok: boolean, usage: { provider: string; model: string; input: number; cached: number; output: number }[]): Promise<void> {
  if (!g.ok || !g.metered) return;
  await control("edu_ai_end", { p_email: g.email, p_task: g.task, p_idem: g.idem, p_ok: ok, p_usage: usage, p_tier: g.tier });
}

/** Claude (Anthropic Messages API). */
export async function callClaudeApi(key: string, model: string, system: string, user: string, maxTokens = 8000): Promise<{ text: string; input: number; cached: number; output: number; status: number; body: string; retryAfter: number }> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model, max_tokens: maxTokens, temperature: 0.3, system, messages: [{ role: "user", content: user }] }),
  });
  const retryAfter = Number(res.headers.get("retry-after")) || 30;
  if (!res.ok) return { text: "", input: 0, cached: 0, output: 0, status: res.status, body: (await res.text()).slice(0, 300), retryAfter };
  const d = await res.json();
  const u = d?.usage ?? {};
  const text = Array.isArray(d?.content) ? d.content.map((x: { text?: string }) => x.text ?? "").join("") : "";
  return { text, input: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), cached: u.cache_read_input_tokens ?? 0, output: u.output_tokens ?? 0, status: 200, body: "", retryAfter };
}
// ==== END control-gate ====
