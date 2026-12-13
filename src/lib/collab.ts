/**
 * Collaborations (3.21): guests from another department, institution or industry who join a course the teacher
 * runs. Client side of migration 034. The database decides everything; these are thin, typed wrappers.
 */
import { getSupabaseClient } from "./supabase";
import { createId } from "./store";
import { putFile, removeFiles } from "./material-storage";

export type PartnerType = "industry" | "institution" | "department" | "government" | "other";
export type Contribution = "guest_lecturer" | "co_teacher" | "industry_mentor" | "project_guide" | "evaluator" | "content_provider" | "other";

export const PARTNER_LABEL: Record<PartnerType, string> = {
  industry: "Industry or company",
  institution: "Another institution",
  department: "Another department of this institute",
  government: "Government or research body",
  other: "Other",
};
export const CONTRIBUTION_LABEL: Record<Contribution, string> = {
  guest_lecturer: "Guest lectures",
  co_teacher: "Co-teaching",
  industry_mentor: "Industry mentoring",
  project_guide: "Project guidance",
  evaluator: "Evaluation or viva",
  content_provider: "Study material and questions",
  other: "Other",
};
/** Extra details that matter for each kind of partner (stored in `details`). Keys are fixed; labels are shown. */
export const DETAIL_FIELDS: Record<PartnerType, { key: string; label: string; hint?: string }[]> = {
  industry: [
    { key: "sector", label: "Sector or domain", hint: "For example semiconductors, telecom" },
    { key: "size", label: "Company size", hint: "Startup, mid-size, large" },
    { key: "registration", label: "Company registration or GST number" },
    { key: "linkedin", label: "Professional profile link" },
  ],
  institution: [
    { key: "kind", label: "Kind of institution", hint: "University, college, research lab" },
    { key: "aishe", label: "AISHE or affiliation code" },
    { key: "accreditation", label: "Accreditation", hint: "NAAC, NBA, NIRF rank" },
    { key: "faculty_id", label: "Faculty or staff ID" },
  ],
  department: [
    { key: "employee_id", label: "Employee ID" },
    { key: "hod", label: "Head of the department" },
  ],
  government: [
    { key: "ministry", label: "Ministry, agency or laboratory" },
    { key: "employee_id", label: "Employee ID" },
  ],
  other: [],
};
export const AGREEMENT_HINT = "MoU, letter or approval reference";

export interface CollaboratorInput {
  name: string;
  email: string;
  partnerType: PartnerType;
  organisation: string;
  designation: string;
  department: string;
  phone: string;
  city: string;
  country: string;
  website: string;
  expertise: string;
  contributions: Contribution[];
  details: Record<string, string>;
  agreementRef: string;
  startsOn: string;
  endsOn: string;
  notes: string;
}
export interface Collaborator extends CollaboratorInput {
  id: string;
  status: "invited" | "active";
  registered: boolean;
  materials: number;
  checks: number;
  awards: number;
}

const ERROR_TEXT: Record<string, string> = {
  name: "Enter the collaborator's full name.",
  email: "Enter a valid email address.",
  type: "Choose what kind of collaborator this is.",
  website: "The website must start with http:// or https://.",
  details: "The extra details are too long.",
  date: "One of the dates is not valid.",
  dates: "The end date is before the start date.",
  self: "That is your own email address.",
  student: "That email belongs to a student. A collaborator needs a different email.",
  duplicate: "This person is already a collaborator of the course.",
  unknown: "That collaborator could not be found.",
  title: "Give the award a title of 2 to 60 characters.",
  limit: "You have given the most awards allowed for one day. Try again tomorrow.",
  url: "The link must start with http:// or https://.",
  file: "The file could not be attached.",
  shared: "The teacher has already shared this with students, so it cannot be taken back.",
  released: "The teacher has already released this check, so it cannot be changed.",
};
const sb = () => {
  const c = getSupabaseClient();
  if (!c) throw new Error("Wingfold Edu is not connected to its database in this preview.");
  return c;
};
async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await sb().rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}
/** An {ok:false, error} answer becomes a thrown plain sentence. */
function must<T extends { ok?: boolean; error?: string }>(r: T): T {
  if (r && r.ok === false) throw new Error(ERROR_TEXT[r.error ?? ""] ?? r.error ?? "That did not work.");
  return r;
}

// ----- teacher side -----------------------------------------------------------------------------------------------
export const listCollaborators = (courseId: string) => rpc<Collaborator[]>("collab_list", { p_course: courseId });
export async function saveCollaborator(courseId: string, input: CollaboratorInput, id?: string): Promise<{ id: string; status: string }> {
  const r = must(await rpc<{ ok: boolean; error?: string; id: string; status: string }>("collab_save", { p_course: courseId, p: input, p_id: id ?? null }));
  return { id: r.id, status: r.status };
}
export const removeCollaborator = (id: string) => rpc<void>("collab_remove", { p_id: id });
export interface AwardRow { id: string; student: string; rollNo: string; title: string; note: string; by: string; org: string; at: string }
export const listAwards = (courseId: string) => rpc<AwardRow[]>("award_list", { p_course: courseId });
export const removeAward = (id: string) => rpc<void>("award_remove", { p_award: id });

// ----- collaborator side ------------------------------------------------------------------------------------------
export interface MyCollabCourse {
  collabId: string;
  courseId: string;
  code: string;
  name: string;
  section: string | null;
  teacher: string;
  contributions: Contribution[];
  startsOn: string | null;
  endsOn: string | null;
  myName: string;
}
export const myCollabCourses = () => rpc<MyCollabCourse[]>("collab_my_courses");

export interface CollabMetrics {
  students: number;
  course: { code: string; name: string; section: string | null };
  attendance: { classes: number; averagePercent: number | null; recent: { date: string; percent: number | null }[] };
  tests: { name: string; date: string | null; fullMarks: number; students: number; meanPercent: number | null }[];
  assignments: { title: string; state: string; dueAt: string | null; submitted: number }[];
  continuous: { sessions: number; correctPercent: number | null };
  mastery: { title: string; status: string; fromCollaborator: boolean; started: number; finished: number; passed: number }[];
  syllabus: { topics: number; taught: number; outcomes: { code: string; statement: string; bloom: number | null; target: number | null }[] };
  materials: { visible: number; byCollaborators: number };
}
export const collabMetrics = (courseId: string) => rpc<CollabMetrics>("collab_course_metrics", { p_course: courseId });
export const collabRoster = (courseId: string) => rpc<{ id: string; name: string; rollNo: string }[]>("collab_roster", { p_course: courseId });

export interface CollabMaterial { id: string; title: string; kind: "file" | "link" | "note"; url: string | null; shared: boolean; createdAt: string; fileName: string | null }
export const collabMaterials = (courseId: string) => rpc<CollabMaterial[]>("collab_materials", { p_course: courseId });
export const MAX_COLLAB_FILE = 25 * 1024 * 1024;
export async function addCollabMaterial(courseId: string, m: { kind: "file" | "link" | "note"; title: string; url?: string; note?: string; file?: File }, onProgress?: (f: number) => void): Promise<void> {
  const id = createId();
  let fileInfo: Record<string, unknown> | null = null;
  if (m.kind === "file") {
    if (!m.file) throw new Error("Choose a file.");
    if (m.file.size > MAX_COLLAB_FILE) throw new Error("The file is larger than 25 MB.");
    const safe = m.file.name.normalize("NFKD").replace(/[^\w.\-]+/g, "_").slice(-80) || "file";
    const storagePath = `${courseId}/${id}/v1/${safe}`;
    await putFile(storagePath, m.file, onProgress);
    fileInfo = { storagePath, fileName: m.file.name, mimeType: m.file.type || "application/octet-stream", size: m.file.size };
  }
  must(await rpc<{ ok: boolean; error?: string }>("collab_material_add", { p_id: id, p_course: courseId, p_kind: m.kind, p_title: m.title, p_url: m.url ?? null, p_note: m.note ?? null, p_file: fileInfo }));
}
export async function removeCollabMaterial(id: string): Promise<void> {
  const r = must(await rpc<{ ok: boolean; error?: string; paths?: string[] }>("collab_material_remove", { p_id: id }));
  if (r.paths?.length) await removeFiles(r.paths).catch(() => undefined);
}

export interface CollabCheck { id: string; title: string; status: "draft" | "ready" | "off" | "failed" | "generating"; createdAt: string; questions: number; started: number }
export interface CollabQuestion { text: string; options: string[]; correct: number; explanation: string; bloom: number }
export const collabChecks = (courseId: string) => rpc<CollabCheck[]>("collab_mastery_list", { p_course: courseId });
export const collabCheck = (setId: string) => rpc<{ id: string; title: string; status: string; questions: CollabQuestion[] }>("collab_mastery_get", { p_set: setId });
export async function saveCollabCheck(courseId: string, title: string, questions: CollabQuestion[], setId?: string): Promise<{ id: string; count: number }> {
  const r = await rpc<{ ok: boolean; error?: string; id: string; count: number }>("collab_mastery_save", { p_course: courseId, p_title: title, p_questions: JSON.stringify(questions), p_id: setId ?? null });
  if (r.ok === false) throw new Error(ERROR_TEXT[r.error ?? ""] ?? r.error ?? "That did not work.");
  return { id: r.id, count: r.count };
}
export const deleteCollabCheck = async (setId: string) => void must(await rpc<{ ok: boolean; error?: string }>("collab_mastery_delete", { p_set: setId }));

export interface GivenAward { id: string; studentId: string; student: string; rollNo: string; title: string; note: string; at: string }
export const collabAwards = (courseId: string) => rpc<GivenAward[]>("collab_awards", { p_course: courseId });
export const giveAward = async (courseId: string, studentId: string, title: string, note: string) =>
  void must(await rpc<{ ok: boolean; error?: string }>("collab_award", { p_course: courseId, p_student: studentId, p_title: title, p_note: note }));
export const takeBackAward = (id: string) => rpc<void>("collab_award_remove", { p_award: id });

/** Sends the sign-in code to an invited collaborator's email, creating the account on first use. */
export async function sendCollaboratorCode(email: string): Promise<string | null> {
  const c = getSupabaseClient();
  if (!c) return "Wingfold Edu is not connected to its database in this preview.";
  const { error } = await c.auth.signInWithOtp({ email: email.trim().toLowerCase(), options: { shouldCreateUser: true } });
  if (!error) return null;
  if (error.status === 429) return "Too many codes were asked for. Please wait a few minutes and try again.";
  return "We could not send a code to that address. Use the email the teacher invited, and check with the teacher if it keeps failing.";
}
