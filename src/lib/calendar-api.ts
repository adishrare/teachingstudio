/** Client side of migration 075 and the calendar-extract Edge Function. */
import { getSupabaseClient } from "./supabase";
import type { CalEvent } from "./plan-calendar";
import type { Objective } from "./plan-calendar";
import type { ReadRoute } from "./calendar-read";

export type CalScope = "institute" | "teacher";
export interface SavedCalendar { id: string; scope: CalScope; title: string; source: string; readBy: string; createdAt: string; mine: boolean; reviewed: boolean; events: CalEvent[] }
export interface Extracted { title: string; notes: string; events: CalEvent[]; provider: string }

const MESSAGES: Record<string, string> = {
  not_allowed: "You are not allowed to upload this kind of calendar. The institute calendar needs the institute administrator.",
  ai_not_configured: "The AI is not set up yet (a free Gemini or Groq key is needed in Supabase).",
  vision_not_configured: "Reading page images needs the free Gemini key in Supabase. Try a clearer scan or a Word or text-based PDF.",
  no_dates_found: "No dates could be found in this document. Try a clearer file, or add the dates by hand below.",
  function_unreachable: 'Could not reach the AI function. In Supabase, open Edge Functions and check that "calendar-extract" is deployed.',
  bad_request: "That file could not be sent. Try a smaller or clearer file.",
};
export const calendarMessage = (c: string) => MESSAGES[c] ?? "That did not work. Please try again.";

export async function extractCalendar(scope: CalScope, input: { text?: string; images?: string[]; yearHint?: string }): Promise<Extracted> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("Reading a calendar needs the online system.");
  const { data, error } = await sb.functions.invoke("calendar-extract", { body: { scope, ...input } });
  if (error) {
    let code = "";
    try { const ctx = (error as { context?: Response }).context; if (ctx && typeof ctx.json === "function") code = ((await ctx.json()) as { error?: string }).error ?? ""; } catch { /* ignore */ }
    if (!code && /failed to send a request/i.test(error.message)) code = "function_unreachable";
    throw new Error(calendarMessage(code));
  }
  const r = data as { ok?: boolean; error?: string; title?: string; notes?: string; events?: CalEvent[]; provider?: string } | null;
  if (!r?.ok || !r.events) throw new Error(calendarMessage(r?.error ?? ""));
  return { title: r.title ?? "Academic calendar", notes: r.notes ?? "", events: r.events, provider: r.provider ?? "ai" };
}

const rpc = async <T,>(fn: string, args: Record<string, unknown> = {}): Promise<T | null> => {
  const sb = getSupabaseClient();
  if (!sb) return null;
  const { data, error } = await sb.rpc(fn, args);
  return error ? null : (data as T);
};
export async function createCalendar(scope: CalScope, title: string, source: string, readBy: ReadRoute | "by_hand", events: CalEvent[]): Promise<{ ok: boolean; error?: string; events?: number }> {
  const r = await rpc<{ ok: boolean; error?: string; events?: number }>("cal_create", { p_scope: scope, p_title: title, p_source: source, p_read_by: readBy === "ai_vision" ? "ai_vision" : readBy, p_events: events });
  const denied = (r as { denied?: string } | null)?.denied;
  if (denied) return { ok: false, error: "not_allowed" };
  return r ?? { ok: false, error: "failed" };
}
export async function calendarOverview(): Promise<SavedCalendar[]> {
  const r = await rpc<{ ok: boolean; calendars: SavedCalendar[] }>("cal_overview");
  return r?.ok ? r.calendars : [];
}
export const markCalendarReviewed = (id: string) => rpc<{ ok: boolean }>("cal_review_mark", { p_calendar: id });
export const withdrawCalendar = async (id: string) => (await rpc<{ ok: boolean }>("cal_withdraw", { p_calendar: id }))?.ok === true;
export async function getObjective(courseId: string): Promise<Objective | null> {
  const r = await rpc<{ ok: boolean; finishBy: string | null; revisionDays: number; milestones: Objective["milestones"] }>("objective_get", { p_course: courseId });
  return r?.ok ? { finishBy: r.finishBy ?? undefined, revisionDays: r.revisionDays, milestones: r.milestones ?? [] } : null;
}
export async function saveObjective(courseId: string, o: Objective): Promise<boolean> {
  const r = await rpc<{ ok: boolean }>("objective_save", { p_course: courseId, p_finish_by: o.finishBy || null, p_revision_days: o.revisionDays, p_milestones: o.milestones });
  return r?.ok === true;
}
