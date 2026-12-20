/** Client side of migration 079: Creative Design. Students share ideas and form groups; tagged teachers supervise. */
import { getSupabaseClient } from "./supabase";

export type Sponsor = "self" | "industry" | "institute";
export type ProjectStatus = "open" | "active" | "completed" | "closed";
export type NeedKind = "component" | "equipment" | "instrument" | "software" | "other";
export type MyRole = "lead" | "member" | "requested" | "supervisor" | null;

export interface Who { role: "student" | "teacher"; name: string; department: string; pendingRequests: number }
export interface TeacherOption { id: string; name: string; department: string; teachesMe?: boolean }
export interface ProjectRow {
  id: string; title: string; summary: string; description: string; field: string; department: string;
  sponsorType: Sponsor; sponsorName: string; visibility: "private" | "institute"; status: ProjectStatus; months: number | null;
  createdAt: string; updatedAt: string; createdBy: string; owner: boolean; myRole: MyRole; memberCount: number; supervisors: string[];
}
export interface Member { userId: string; name: string; role: "lead" | "member"; status: "joined" | "requested"; department: string; message: string }
export interface Supervisor { userId: string; name: string; department: string }
export interface Need { item: string; kind: NeedKind; qty: number; status: "needed" | "arranged"; note: string }
export interface Note { id: string; by: string; mine: boolean; body: string; at: string }
export interface ProjectView {
  project: ProjectRow; me: { role: MyRole; participant: boolean; manager: boolean; type: "student" | "teacher" };
  members: Member[]; supervisors: Supervisor[]; needs: Need[]; notes: Note[];
}
export interface ProjectInput {
  id?: string; title: string; summary: string; description: string; field: string; department: string;
  sponsorType: Sponsor; sponsorName: string; visibility: "private" | "institute"; months: number | null; teachers: string[];
}

export const SPONSORS: { id: Sponsor; label: string; hint: string }[] = [
  { id: "self", label: "Self-sponsored", hint: "The group pays for it." },
  { id: "industry", label: "Industry sponsored", hint: "A company supports it. Name the company." },
  { id: "institute", label: "Institute sponsored", hint: "The college funds it." },
];
export const NEED_KINDS: { id: NeedKind; label: string }[] = [
  { id: "component", label: "Component / part" }, { id: "equipment", label: "Equipment" }, { id: "instrument", label: "Instrument" },
  { id: "software", label: "Software" }, { id: "other", label: "Other" },
];
export const STATUSES: { id: ProjectStatus; label: string; hint: string }[] = [
  { id: "open", label: "Forming the group", hint: "Looking for members or a supervisor." },
  { id: "active", label: "In progress", hint: "The group is working on it." },
  { id: "completed", label: "Completed", hint: "The work is done." },
  { id: "closed", label: "Closed", hint: "Stopped. Hidden from the open list." },
];
export const FIELDS = ["Embedded systems", "IoT", "Communication", "Signal processing", "VLSI", "Power and energy", "Robotics", "Photonics", "Healthcare electronics", "Software and AI", "Other"];
export const sponsorText = (t: Sponsor, name = "") => (t === "self" ? "Self-sponsored" : t === "industry" ? `Industry sponsored${name ? `: ${name}` : ""}` : `Institute sponsored${name ? `: ${name}` : ""}`);
export const statusText = (s: ProjectStatus) => STATUSES.find((x) => x.id === s)?.label ?? s;
export const kindText = (k: NeedKind) => NEED_KINDS.find((x) => x.id === k)?.label ?? k;
export const roleText = (r: MyRole) => (r === "lead" ? "Group lead" : r === "member" ? "Member" : r === "requested" ? "Request sent" : r === "supervisor" ? "Supervisor" : "");

const MESSAGES: Record<string, string> = {
  not_allowed: "You are not allowed to do that.", students_only: "Only students can do that.", teachers_only: "Only teachers can do that.",
  title: "Give the project a title of at least 3 letters.", sponsor: "Choose who sponsors the project.", sponsor_name: "Name the company that sponsors it.",
  visibility: "Choose who can see the project.", too_many_teachers: "A project can have at most 8 supervisors.", bad_teacher: "Only teachers can be tagged.",
  too_many_projects: "You already have 20 projects going. Close one first.", not_found: "That project is not available to you.", not_open: "This project is not open to new people.",
  already: "You are already part of this project.", full: "The group is full (12 members).", lead_cannot_leave: "The person who started the project cannot leave it. Close or delete the project instead.",
  status: "That status is not valid.", not_your_class: "Teachers can add only students of their own classes.", bad_student: "Only students can be added.", empty: "Write something first.", too_many: "That is more than the limit.",
};
export const creativeMessage = (code: string) => MESSAGES[code] ?? "That did not work. Please try again.";

/** What to fix before saving, in plain words; null when the form is fine. */
export function problemWith(p: Pick<ProjectInput, "title" | "sponsorType" | "sponsorName" | "months">): string | null {
  if (p.title.trim().length < 3) return MESSAGES.title!;
  if (p.sponsorType === "industry" && p.sponsorName.trim().length < 2) return MESSAGES.sponsor_name!;
  if (p.months !== null && (!Number.isInteger(p.months) || p.months < 1 || p.months > 36)) return "The time needed must be between 1 and 36 months.";
  return null;
}

const rpc = async <T,>(fn: string, args: Record<string, unknown> = {}): Promise<T | null> => {
  const sb = getSupabaseClient();
  if (!sb) return null;
  const { data, error } = await sb.rpc(fn, args);
  return error ? null : (data as T);
};
type Ok = { ok: boolean; error?: string };
async function act(fn: string, args: Record<string, unknown>): Promise<Ok & Record<string, unknown>> {
  const r = await rpc<Ok & Record<string, unknown>>(fn, args);
  if (!r) throw new Error("That did not work. Please try again.");
  if (!r.ok) throw new Error(creativeMessage(r.error ?? ""));
  return r;
}

/** True when there is a live database to talk to (the local preview has none). */
export const creativeAvailable = () => !!getSupabaseClient();
export async function loadWho(): Promise<Who | null> {
  const r = await rpc<Ok & Who>("creative_who");
  return r?.ok ? r : null;
}
export async function loadTeachers(): Promise<TeacherOption[]> {
  return (await rpc<Ok & { teachers: TeacherOption[] }>("creative_teachers"))?.teachers ?? [];
}
export async function loadProjects(scope: "mine" | "open"): Promise<ProjectRow[] | null> {
  const r = await rpc<Ok & { projects: ProjectRow[] }>("creative_list", { p_scope: scope });
  return r?.ok ? r.projects : null;
}
export async function loadProject(id: string): Promise<ProjectView | null> {
  const r = await rpc<Ok & ProjectView>("creative_get", { p_id: id });
  return r?.ok ? r : null;
}
export async function saveProject(p: ProjectInput): Promise<string> {
  const r = await act("creative_save", {
    p_id: p.id ?? null, p_title: p.title, p_summary: p.summary, p_description: p.description, p_field: p.field, p_department: p.department,
    p_sponsor_type: p.sponsorType, p_sponsor_name: p.sponsorName, p_visibility: p.visibility, p_months: p.months, p_teachers: p.teachers,
  });
  return r.id as string;
}
export const saveNeeds = (id: string, needs: Need[]) => act("creative_needs_save", { p_id: id, p_needs: needs });
export const joinProject = (id: string, department: string, message: string) => act("creative_join", { p_id: id, p_department: department, p_message: message });
export const respondToRequest = (id: string, user: string, accept: boolean) => act("creative_respond", { p_id: id, p_user: user, p_accept: accept });
export const superviseProject = (id: string, on: boolean) => act("creative_supervise", { p_id: id, p_on: on });
export const leaveProject = (id: string) => act("creative_leave", { p_id: id });
export const setProjectStatus = (id: string, status: ProjectStatus) => act("creative_set_status", { p_id: id, p_status: status });
export const addNote = (id: string, body: string) => act("creative_note_add", { p_id: id, p_body: body });
export const deleteProject = (id: string) => act("creative_delete", { p_id: id });

export interface StudentHit { userId: string; name: string; label: string; classes: string }
export interface MyStudent { userId: string; name: string; label: string; department: string; inMyClass: boolean; projects: { id: string; title: string }[] }
export async function searchStudents(id: string, q: string): Promise<StudentHit[]> {
  return (await rpc<Ok & { students: StudentHit[] }>("creative_student_search", { p_id: id, p_q: q }))?.students ?? [];
}
export const addStudents = (id: string, students: string[]) => act("creative_add_students", { p_id: id, p_students: students });
export async function loadMyStudents(): Promise<MyStudent[] | null> {
  const r = await rpc<Ok & { students: MyStudent[] }>("creative_my_students");
  return r?.ok ? r.students : null;
}
