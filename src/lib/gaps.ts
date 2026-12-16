/** Gap analysis (GA-9 to GA-20): client side of migration 061 and the gap-draft Edge Function. */
import { getSupabaseClient } from "./supabase";

export type GapType = "curricular" | "delivery";
export type GapStatus = "open" | "in_progress" | "closed" | "carried_forward";
export type ActionKind = "content" | "addon" | "lab" | "workshop" | "guest_lecture" | "visit" | "mooc" | "other";
export const ACTION_LABEL: Record<ActionKind, string> = { content: "Content beyond the syllabus", addon: "Add-on course", lab: "Laboratory experiments", workshop: "Workshop", guest_lecture: "Guest lecture", visit: "Industrial visit", mooc: "MOOC (SWAYAM, NPTEL)", other: "Other" };
export const STATUS_LABEL: Record<GapStatus, string> = { open: "Open", in_progress: "Action in progress", closed: "Closed", carried_forward: "Carried forward" };
export const SOURCE_LABEL: Record<string, string> = { attainment: "Attained below target", coverage: "Weak coverage in the matrix", survey: "Survey ratings below threshold", feedback: "Curriculum feedback", teacher: "Proposed by a teacher", manual: "Added by the administrator" };
export interface SurveyPart { mean: number | null; n: number; responses: number; low: boolean }
export interface OutcomeAttainment { code: string; kind: "PO" | "PSO"; statement: string; direct: number | null; courses: number; exit?: SurveyPart | null; alumni?: SurveyPart | null; employer?: SurveyPart | null; combined: number | null; target: number | null; below: boolean }
export interface AttainmentView { ok: boolean; year: string; rule: "direct" | "mean_cap"; cap: number; rules: GapRules; outcomes: OutcomeAttainment[] }
export interface GapRules { surveyThreshold: number; wDirect: number; wExit: number; wAlumni: number; wEmployer: number }
export interface GapAction { id: string; kind: ActionKind; description: string; onDate: string | null; resourcePerson: string; designation: string; poCodes: string[]; semester: number | null; attendees: number; attendance: { present: number; total: number; percent: number | null } }
export interface Gap {
  id: string; seq: number; year: string; statement: string; type: GapType | null; poCodes: string[]; evidence: Record<string, unknown>; source: string; decision: "candidate" | "confirmed" | "rejected"; reason: string;
  status: GapStatus; owner: string; targetDate: string | null; actions: GapAction[];
  impact: { year: string; outcomes: { code: string; next: { combined: number | null; exit?: SurveyPart | null; alumni?: SurveyPart | null; employer?: SurveyPart | null } | null; target: number | null }[]; targetMet: boolean | null };
}
export interface UnivEntry { id: string; sentOn: string; kind: "letter" | "email" | "bos"; referenceNo: string; summary: string; attachment: string; response: string; responseOn: string | null }
export const gapId = (g: { seq: number }) => `GAP-${String(g.seq).padStart(3, "0")}`;

const DENIED: Record<string, string> = { signin: "Please sign in again.", not_admin: "This account has no administrator access.", two_step: "Two-step verification is needed first.", department: "You do not administer that department.", not_allowed: "Only the head of the department or the institute admin can do this." };
async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("Wingfold Edu is not connected to its database in this preview.");
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw new Error(error.message);
  const d = data as { denied?: string } | null;
  if (d && typeof d === "object" && !Array.isArray(d) && typeof d.denied === "string") throw new Error(DENIED[d.denied] ?? "Not allowed.");
  return data as T;
}
const ERR: Record<string, string> = { reason: "Give a short reason.", type: "Choose whether this is a curricular or a delivery gap.", invalid: "Please check the entries.", year: "The academic year must be written like 2026-2027.", in_use: "A gap with work in progress cannot be removed. Close it instead.", unknown: "That record was not found.", range: "Please check the numbers: the threshold is 1 to 3, the weights 0 to 100 and not all zero." };
function ok(r: { ok?: boolean; error?: string }) { if (r.ok === false) throw new Error(ERR[r.error ?? ""] ?? "That did not work."); }

export const attainmentOf = (programme: string, year: string) => rpc<AttainmentView>("adm_attainment", { p_programme: programme, p_year: year });
export async function saveTargets(programme: string, year: string, rule: "direct" | "mean_cap", cap: number, targets: Record<string, number>) { ok(await rpc("adm_targets_save", { p_programme: programme, p_year: year, p_rule: rule, p_cap: cap, p_targets: targets })); }
export const gapRules = (dept: string) => rpc<GapRules>("adm_gap_rules", { p_dept: dept });
export async function saveGapRules(dept: string, r: GapRules) { ok(await rpc("adm_gap_rules_save", { p_dept: dept, p_threshold: r.surveyThreshold, p_w_direct: r.wDirect, p_w_exit: r.wExit, p_w_alumni: r.wAlumni, p_w_employer: r.wEmployer })); }
export const gapsOf = (programme: string, year: string | null) => rpc<Gap[]>("adm_gaps", { p_programme: programme, p_year: year });
export async function refreshGaps(programme: string, year: string) { const r = await rpc<{ ok: boolean; error?: string; new?: number }>("adm_gaps_refresh", { p_programme: programme, p_year: year }); ok(r); return r.new ?? 0; }
export async function decideGap(id: string, decision: "confirm" | "reject", reason: string, type: GapType | null) { ok(await rpc("adm_gap_decide", { p_gap: id, p_decision: decision, p_reason: reason, p_type: type })); }
export async function saveGap(programme: string, g: { id?: string; year: string; statement: string; type: GapType | null; poCodes: string[]; owner: string; targetDate: string | null; status: GapStatus }) {
  ok(await rpc("adm_gap_save", { p_programme: programme, p_id: g.id ?? null, p_year: g.year, p_statement: g.statement, p_type: g.type, p_po_codes: g.poCodes, p_owner: g.owner, p_target_date: g.targetDate, p_status: g.status }));
}
export async function deleteGap(id: string) { ok(await rpc("adm_gap_delete", { p_gap: id })); }
export async function saveAction(gap: string, a: { id?: string; kind: ActionKind; description: string; onDate: string | null; resourcePerson: string; designation: string; poCodes: string[]; semester: number | null; rolls: string[] }) {
  ok(await rpc("adm_gap_action_save", { p_gap: gap, p_id: a.id ?? null, p_kind: a.kind, p_description: a.description, p_on_date: a.onDate, p_resource_person: a.resourcePerson, p_designation: a.designation, p_po_codes: a.poCodes, p_semester: a.semester, p_rolls: a.rolls }));
}
export async function deleteAction(id: string) { ok(await rpc("adm_gap_action_delete", { p_id: id })); }
export const universityLog = (programme: string) => rpc<UnivEntry[]>("adm_univ", { p_programme: programme });
export async function saveUniv(programme: string, u: { id?: string; sentOn: string; kind: string; referenceNo: string; summary: string; attachment: string; response: string; responseOn: string | null }) {
  ok(await rpc("adm_univ_save", { p_programme: programme, p_id: u.id ?? null, p_sent_on: u.sentOn, p_kind: u.kind, p_reference: u.referenceNo, p_summary: u.summary, p_attachment: u.attachment, p_response: u.response, p_response_on: u.responseOn }));
}
export async function deleteUniv(id: string) { ok(await rpc("adm_univ_delete", { p_id: id })); }

/** Roll numbers from pasted text: separated by commas, spaces or new lines. */
export const parseRolls = (s: string): string[] => [...new Set(s.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean))].slice(0, 1500);

/** Teacher side: publish a course's PO levels to the programme, and propose a gap (GA-15). */
export async function publishAttainment(course: string, rows: { code: string; level: number; mapped: number }[]) {
  const r = await rpc<{ ok: boolean; error?: string; published?: number }>("publish_course_attainment", { p_course: course, p_rows: rows });
  if (!r.ok) throw new Error(r.error === "unlinked" ? "Link this course to a department offering first (edit the course and pick the offering)." : r.error === "not_yours" ? "Only the course's teacher can publish it." : "That did not work.");
  return r.published ?? 0;
}
export async function proposeGap(course: string, statement: string, poCodes: string[]) {
  const r = await rpc<{ ok: boolean; error?: string }>("gap_propose", { p_course: course, p_statement: statement, p_po_codes: poCodes });
  if (!r.ok) throw new Error(r.error === "unlinked" ? "Link this course to a department offering first." : r.error === "limit" ? "You have proposed many gaps today. Please try again tomorrow." : r.error === "invalid" ? "Write the gap in a sentence or two." : "That did not work.");
}

/** AI draft (GA-14): only programme-level numbers and outcome wording are sent. */
export interface GapDraft { statement: string; type: GapType; actions: { kind: ActionKind; description: string }[] }
export async function draftGap(g: Gap, outcomes: { code: string; statement: string }[], att: AttainmentView | null): Promise<GapDraft> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("AI drafting needs the online system.");
  const ev = g.evidence as Record<string, unknown>;
  const first = g.poCodes[0];
  const row = att?.outcomes.find((o) => o.code === first);
  const body = {
    evidence: {
      source: SOURCE_LABEL[g.source] ?? g.source, gapType: g.type, statement: g.statement, outcomes: outcomes.filter((o) => g.poCodes.includes(o.code)),
      attainment: ev.attainment ?? (row ? { combined: row.combined, direct: row.direct, courses: row.courses } : null), target: (ev.target as number | undefined) ?? row?.target ?? null,
      coverage: ev.coverage ?? null, surveys: ev.surveys ?? null, feedback: ev.feedback ?? null,
    },
  };
  const { data, error } = await sb.functions.invoke("gap-draft", { body });
  if (error) {
    let code = "";
    try { const ctx = (error as { context?: Response }).context; if (ctx && typeof ctx.json === "function") code = ((await ctx.json()) as { error?: string }).error ?? ""; } catch { /* ignore */ }
    if (!code && /failed to send a request|not found|404/i.test(error.message)) code = "function_unreachable";
    throw new Error(code === "ai_not_configured" ? "AI is not set up yet (no Gemini or Groq key on the server). Write the gap yourself." : code === "function_unreachable" ? "The gap-draft function is not deployed yet. Write the gap yourself for now." : code === "admins_only" ? "Only administrators who edit gaps can use AI drafting." : "The free AI service did not answer. Try again later or write the gap yourself.");
  }
  const r = data as { ok?: boolean; draft?: GapDraft };
  if (!r?.ok || !r.draft) throw new Error("The free AI service did not answer. Try again later or write the gap yourself.");
  return r.draft;
}

/** SAR export (GA-21, GA-22, GA-25) */
export interface SarColumn { key: "sno" | "gap" | "action" | "date" | "resource" | "present" | "relevance"; label: string; show: boolean }
export interface SarTemplate { version: number; updatedAt?: string; headings: Record<"process" | "gaps" | "content" | "mapping" | "university" | "attainment", string>; processText: string; columns: SarColumn[] }
export interface SarFacts {
  ok: boolean; year: string; programme: { name: string; code: string; department: string; regulation: string }; university: { name: string; short: string; autonomous: boolean } | null; institute: { name: string; address: string } | null;
  weakOutcomes: number; surveys: { kind: string; status: string; invited: number; responses: number }[]; feedback: { heldOn: string; forum: string }[]; matrixVersions: { regulation: string; savedOn: string }[];
  targetRule: { rule: "direct" | "mean_cap"; cap: number } | null; candidates: number;
}
export const sarTemplate = (dept: string) => rpc<SarTemplate>("adm_sar_template", { p_dept: dept });
export async function saveSarTemplate(dept: string, t: { headings: Record<string, string>; processText: string; columns: SarColumn[] }) {
  const r = await rpc<{ ok: boolean; error?: string; version?: number }>("adm_sar_template_save", { p_dept: dept, p_headings: t.headings, p_process_text: t.processText, p_columns: t.columns });
  if (!r.ok) throw new Error("The process text may be up to 4000 characters.");
  return r.version ?? 0;
}
export const sarFacts = (programme: string, year: string) => rpc<SarFacts>("adm_sar_facts", { p_programme: programme, p_year: year });
export async function logSarExport(programme: string, year: string, format: string, version: number) { await rpc("adm_sar_export_log", { p_programme: programme, p_year: year, p_format: format, p_version: version }); }

/** Teacher side (GA-24): the programme's view of one course. */
export interface CourseGapView { ok: boolean; linked: boolean; year?: string; row?: { code: string; name: string; cells: Record<string, number> } | null; coverage?: { code: string; courses: number; mean: number | null; weak: boolean }[]; gaps?: { seq: number; year: string; statement: string; type: GapType | null; poCodes: string[]; status: GapStatus; actions: number }[] }
export const courseGapView = (course: string) => rpc<CourseGapView>("course_gap_view", { p_course: course });
