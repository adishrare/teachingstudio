/** Programme surveys (GA-6 to GA-10) and curriculum feedback (GA-7): client side of migration 060. */
import { getSupabaseClient } from "./supabase";

export type SurveyKind = "exit" | "alumni" | "employer";
export const KIND_LABEL: Record<SurveyKind, string> = { exit: "Exit survey (final-year students)", alumni: "Alumni survey", employer: "Employer survey" };
export const DEFAULT_QUESTIONS: Record<SurveyKind, string[]> = {
  exit: ["What did the programme prepare you well for?", "What should the department change?"],
  alumni: ["Which skills from the programme helped most in your career?", "Which skills were missing?"],
  employer: ["Which skills of our graduates stand out?", "Which skills should graduates have that they do not?"],
};
export interface SurveyOutcome { code: string; kind: "PO" | "PSO"; statement: string }
export interface SurveyQuestion { id: string; text: string }
export interface SurveyResults { responses: number; lowResponse: boolean; limit: number; outcomes: { code: string; kind: "PO" | "PSO"; n: number; mean: number | null }[]; comments: { at: string; text: string }[] }
export interface Survey { id: string; kind: SurveyKind; year: string; title: string; intro: string; finalSemester: number | null; questions: SurveyQuestion[]; status: "draft" | "open" | "closed"; createdAt: string; invited: number; sent: number; reminders: number; results: SurveyResults }
export interface Invite { id: string; name: string | null; org: string | null; email: string | null; sentAt: string | null; reminders: number; lastReminderAt: string | null; respondedAt: string | null; hasLink: boolean }
export interface Feedback { id: string; heldOn: string; forum: string; participants: string; points: string; poCodes: string[] }
/** What a respondent sees. */
export interface SurveyForm { id?: string; kind?: SurveyKind; title: string; intro: string; programme: string; questions: SurveyQuestion[]; outcomes: SurveyOutcome[] }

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
const ERR: Record<string, string> = {
  no_outcomes: "Add the programme's POs and PSOs first (Institute and structure).", invalid: "Please check the entries: year like 2026-2027, a title, and for an exit survey the final semester.",
  consent: "Record that the person agreed to be contacted for this survey.", duplicate: "This email is already invited to this survey.", exit_in_app: "Exit surveys are answered inside the app by students, not by link.",
  answered: "This person has already answered.", open: "Close the survey before wiping contact details.", has_responses: "A survey with answers cannot be removed. Close it instead.", unknown: "That record was not found.",
};
function check(r: { ok?: boolean; error?: string }): void { if (r.ok === false) throw new Error(ERR[r.error ?? ""] ?? "That did not work."); }

export const surveysOf = (programme: string) => rpc<Survey[]>("adm_surveys", { p_programme: programme });
export async function createSurvey(programme: string, kind: SurveyKind, year: string, title: string, intro: string, finalSemester: number | null, questions: string[]) {
  const r = await rpc<{ ok: boolean; error?: string; id?: string }>("adm_survey_save", { p_programme: programme, p_kind: kind, p_year: year, p_title: title, p_intro: intro, p_final_semester: finalSemester, p_questions: questions });
  check(r); return r.id!;
}
export async function setSurveyStatus(id: string, status: "open" | "closed") { check(await rpc("adm_survey_status", { p_survey: id, p_status: status })); }
export async function deleteSurvey(id: string) { check(await rpc("adm_survey_delete", { p_survey: id })); }
export const invitesOf = (survey: string) => rpc<Invite[]>("adm_survey_invites", { p_survey: survey });
export const surveyLink = (token: string) => `${typeof window === "undefined" ? "" : window.location.origin}/survey/?t=${token}`;
export async function addInvite(survey: string, name: string, org: string, email: string, consent: boolean) {
  const r = await rpc<{ ok: boolean; error?: string; token?: string; id?: string }>("adm_survey_invite_add", { p_survey: survey, p_name: name, p_org: org, p_email: email, p_consent: consent });
  check(r); return { id: r.id!, link: surveyLink(r.token!) };
}
export async function relinkInvite(id: string) { const r = await rpc<{ ok: boolean; error?: string; token?: string }>("adm_survey_invite_relink", { p_invite: id }); check(r); return surveyLink(r.token!); }
export async function markInvite(id: string, event: "sent" | "reminded") { check(await rpc("adm_survey_invite_mark", { p_invite: id, p_event: event })); }
export async function purgeContacts(survey: string) { const r = await rpc<{ ok: boolean; error?: string; wiped?: number }>("adm_survey_purge_contacts", { p_survey: survey }); check(r); return r.wiped ?? 0; }

export const feedbackOf = (programme: string) => rpc<Feedback[]>("adm_feedback", { p_programme: programme });
export async function saveFeedback(programme: string, f: { id?: string; heldOn: string; forum: string; participants: string; points: string; poCodes: string[] }) {
  check(await rpc("adm_feedback_save", { p_programme: programme, p_id: f.id ?? null, p_held_on: f.heldOn, p_forum: f.forum, p_participants: f.participants, p_points: f.points, p_po_codes: f.poCodes }));
}
export async function deleteFeedback(id: string) { check(await rpc("adm_feedback_delete", { p_id: id })); }

/** Respondent side. */
const PUBLIC_ERR: Record<string, string> = { link: "This link is not valid. Please ask the department for a new one.", answered: "This survey has already been answered with this link. Thank you.", closed: "This survey is not open.", invalid: "Please rate at least one outcome, using 1, 2 or 3." };
export async function publicSurvey(token: string): Promise<SurveyForm> {
  const r = await rpc<SurveyForm & { ok: boolean; error?: string }>("survey_public_get", { p_token: token });
  if (!r.ok) throw new Error(PUBLIC_ERR[r.error ?? ""] ?? "This survey could not be opened.");
  return r;
}
export async function submitPublic(token: string, ratings: Record<string, number>, comments: Record<string, string>) {
  const r = await rpc<{ ok: boolean; error?: string }>("survey_public_submit", { p_token: token, p_ratings: ratings, p_comments: comments });
  if (!r.ok) throw new Error(PUBLIC_ERR[r.error ?? ""] ?? "Your answers could not be saved.");
}
export const myOpenSurveys = () => rpc<SurveyForm[] | null>("survey_my_open").then((r) => (Array.isArray(r) ? r : [])).catch(() => [] as SurveyForm[]);
export async function submitExit(id: string, ratings: Record<string, number>, comments: Record<string, string>) {
  const r = await rpc<{ ok: boolean; error?: string }>("survey_submit_exit", { p_survey: id, p_ratings: ratings, p_comments: comments });
  if (!r.ok) throw new Error(r.error === "not_open" ? "This survey is not open for you, or you have already answered." : PUBLIC_ERR[r.error ?? ""] ?? "Your answers could not be saved.");
}
