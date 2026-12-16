/**
 * Department admin console (DPR 4.4): client side of migration 035. Every call goes to a database function that
 * checks the caller's admin assignment, two-step session and department; an answer {denied: "..."} becomes an Error.
 * The console is a web page only: it is not part of any app-store package (see isNativeShell).
 */
import { getSupabaseClient } from "./supabase";
import { sanitizeCsvCell } from "./sanitize";

export const ADMIN_IDLE_MS = 30 * 60 * 1000; // DA-3

export type LearnerStatus = "slow" | "fast" | "none" | "unclassified";

const DENIED: Record<string, string> = {
  signin: "Please sign in again.",
  not_admin: "This account has no administrator access, or the access has ended.",
  two_step: "Two-step verification is needed before the console opens.",
  department: "You do not administer that department.",
  not_allowed: "Only the head of the department or the institute admin can do this.",
  not_found: "That record was not found in this department.",
};

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("Wingfold Edu is not connected to its database in this preview.");
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw new Error(error.message);
  const d = data as { denied?: string } | null;
  if (d && typeof d === "object" && !Array.isArray(d) && typeof d.denied === "string") throw new Error(DENIED[d.denied] ?? "Not allowed.");
  return data as T;
}

export interface AdminAccess {
  twoStep: boolean;
  instituteAdmin: boolean;
  departments: string[];
  assignments: { role: "institute_admin" | "dept_admin" | "authorised_admin"; department: string | null; validTo: string | null }[];
}
export const ROLE_LABEL = { institute_admin: "Institute admin", dept_admin: "Head of department", authorised_admin: "Authorised admin", nba_coordinator: "NBA/NAAC coordinator" } as const;

export const myAdminAccess = () => rpc<AdminAccess>("adm_my_access");
export const adminYears = (dept: string) => rpc<string[]>("adm_years", { p_dept: dept });

export interface Overview {
  teachers: number; teachersInDepartment: number; courses: number; students: number; slow: number; fast: number; unclassified: number;
  lowAttendance: number; emptyCourses: number;
  settings: { department: string; slow_percentile: number; fast_percentile: number; min_subjects: number; speed_profiles_visible: boolean; verb_bank: Record<string, string[]> | null; band_norms: Record<string, { locq: [number, number]; iocq: [number, number]; hocq: [number, number] }> | null; course_file_order: string[] | null; course_file_covers: { title: string; text: string }[] | null };
}
export const adminOverview = (dept: string, year: string | null) => rpc<Overview>("adm_overview", { p_dept: dept, p_year: year });

export interface StudentRow { roll: string; name: string; email: string; subjects: number; combined: number | null; attendance: number | null; status: LearnerStatus; slowSubjects: number }
export const adminStudents = (dept: string, year: string | null) => rpc<StudentRow[]>("adm_students", { p_dept: dept, p_year: year });

export interface SubjectRow {
  courseId: string; code: string; name: string; type: string; section: string | null; semester: number; year: string; teacher: string; classSize: number;
  attendance: number | null; tests: number | null; assignments: number | null; percentile: number | null;
}
export interface StudentDetail { roll: string; name: string; email: string; status: LearnerStatus; combined: number | null; attendance: number | null; scored: number; slowSubjects: number; subjects: SubjectRow[] }
export const adminStudent = (dept: string, year: string | null, roll: string) => rpc<StudentDetail>("adm_student", { p_dept: dept, p_year: year, p_roll: roll });

export interface TeacherRow { id: string; name: string; email: string; courses: number; students: number }
export const adminTeachers = (dept: string, year: string | null) => rpc<TeacherRow[]>("adm_teachers", { p_dept: dept, p_year: year });
export interface TeacherCourse {
  courseId: string; code: string; name: string; type: string; section: string | null; semester: number; year: string; classSize: number;
  syllabus: { topics: number; taught: number }; classesHeld: number; attendance: number | null; tests: number; testMean: number | null;
  assignments: number; assignmentRate: number | null; liveSessions: number; earlier: { year: string; classSize: number; testMean: number | null }[];
}
export const adminTeacher = (dept: string, year: string | null, id: string) =>
  rpc<{ id: string; name: string; email: string; courses: TeacherCourse[] }>("adm_teacher", { p_dept: dept, p_year: year, p_teacher: id });

export interface Allocation {
  courses: { courseId: string; code: string; name: string; type: string; section: string | null; semester: string; teacher: string; students: number }[];
  students: { roll: string; name: string; courses: string[] }[];
  emptyCourses: { code: string; name: string; section: string | null; teacher: string }[];
  teachersWithoutCourses: string[];
  duplicates: { roll: string; names: string[]; emails: string[] }[];
}
export const adminAllocation = (dept: string, year: string | null) => rpc<Allocation>("adm_allocation", { p_dept: dept, p_year: year });
export interface AllocationChecks {
  offeringsWithoutCourse: { code: string; name: string; semester: number; section: string }[];
  rosterNotEnrolled: { roll: string; name: string; semester: number; section: string }[];
  missingFromSubject: { roll: string; name: string; semester: number; section: string; missing: string[] }[];
}
export async function allocationChecks(dept: string, year: string | null): Promise<AllocationChecks> {
  const r = await rpc<Partial<AllocationChecks> | null>("adm_allocation_checks", { p_dept: dept, p_year: year });
  return { offeringsWithoutCourse: r?.offeringsWithoutCourse ?? [], rosterNotEnrolled: r?.rosterNotEnrolled ?? [], missingFromSubject: r?.missingFromSubject ?? [] };
}
export interface DuplicateRecord { roll: string; names: string[]; emails: string[]; decision: "same" | "different" | null; canonicalEmail: string | null; note: string | null }
export async function adminDuplicates(dept: string, year: string | null): Promise<DuplicateRecord[]> {
  const r = await rpc<unknown>("adm_duplicates", { p_dept: dept, p_year: year });
  return Array.isArray(r) ? (r as DuplicateRecord[]) : [];
}
export async function resolveDuplicate(dept: string, roll: string, decision: "same" | "different" | "clear", email: string, note: string) {
  const r = await rpc<{ ok: boolean; error?: string }>("adm_identity_resolve", { p_dept: dept, p_roll: roll, p_decision: decision, p_email: email, p_note: note });
  if (!r.ok) throw new Error(r.error === "email" ? "Choose the correct email for this student." : "This could not be saved.");
}
export type SpeedProfile = "FC" | "FW" | "CC" | "CW";
export const PROFILE_NAME: Record<SpeedProfile, string> = { FC: "Fast and correct", FW: "Fast and wrong", CC: "Careful and correct", CW: "Careful and wrong" };
export interface StudentProfile {
  subjects: { courseId: string; code: string; name: string; answers: number; sessions: number; accuracy: number | null; speed: number | null; meanMs: number | null; medianMs: number | null; profile: SpeedProfile | null; guesses?: number; consistent?: boolean | null }[];
  profileCounts: Record<SpeedProfile | "notEnough", number> & { possibleGuessing?: number };
  bloom: { level: number; answers: number; accuracy: number }[];
}
export async function studentProfile(dept: string, year: string | null, roll: string): Promise<StudentProfile> {
  const r = await rpc<Partial<StudentProfile> | null>("adm_student_profile", { p_dept: dept, p_year: year, p_roll: roll });
  return { subjects: r?.subjects ?? [], profileCounts: r?.profileCounts ?? { FC: 0, FW: 0, CC: 0, CW: 0, notEnough: 0 }, bloom: r?.bloom ?? [] };
}
export interface StudentGroup { courseId: string; code: string; group: string; kind: "lab" | "team"; day: string | null; time: string | null; room: string | null }
export async function studentGroups(dept: string, year: string | null, roll: string): Promise<StudentGroup[]> {
  const r = await rpc<unknown>("adm_student_groups", { p_dept: dept, p_year: year, p_roll: roll });
  return Array.isArray(r) ? (r as StudentGroup[]) : [];
}

export interface AdminEntry { id: string; name: string; email: string; role: AdminAccess["assignments"][number]["role"]; department: string | null; validFrom: string; validTo: string | null; note: string; revokedAt: string | null; active: boolean }
export const adminList = (dept: string) => rpc<{ canAppoint: boolean; list: AdminEntry[] }>("adm_admins", { p_dept: dept });
const APPOINT_ERROR: Record<string, string> = {
  role: "Choose a role.", hod_by_institute: "Only the institute admin appoints a head of department.", dates: "An authorised admin needs an end date within the next two years.",
  no_account: "No teacher account has that email. The person must have signed in to Wingfold Edu as faculty first.", duplicate: "This person already has that role in the department.",
};
export async function appointAdmin(dept: string, email: string, role: "dept_admin" | "authorised_admin", validTo: string | null, note: string) {
  const r = await rpc<{ ok: boolean; error?: string }>("adm_appoint", { p_dept: dept, p_email: email, p_role: role, p_valid_to: validTo || null, p_note: note });
  if (!r.ok) throw new Error(APPOINT_ERROR[r.error ?? ""] ?? "That did not work.");
}
export async function revokeAdmin(id: string) {
  const r = await rpc<{ ok: boolean; error?: string }>("adm_revoke", { p_id: id });
  if (!r.ok) throw new Error(r.error === "contract" ? "The institute admin is set by the Wingfold Edu contract and cannot be removed here." : "That did not work.");
}
export async function saveAdminSettings(dept: string, slow: number, fast: number, min: number) {
  const r = await rpc<{ ok: boolean }>("adm_settings_save", { p_dept: dept, p_slow: slow, p_fast: fast, p_min: min });
  if (!r.ok) throw new Error("The slow limit must be 1 to 50, the fast limit 50 to 99, and the minimum 1 to 10 subjects.");
}
export async function saveFrameworkSettings(dept: string, speedVisible: boolean, verbs: Record<string, string[]> | null, norms: Overview["settings"]["band_norms"]) {
  const r = await rpc<{ ok: boolean }>("adm_framework_save", { p_dept: dept, p_speed: speedVisible, p_verbs: verbs, p_norms: norms });
  if (!r.ok) throw new Error("Each level needs 3 to 30 single verbs, and each band range must run from a smaller to a larger percentage between 0 and 100.");
}
export async function saveCourseFileSettings(dept: string, order: string[] | null, covers: { title: string; text: string }[] | null) {
  const r = await rpc<{ ok: boolean }>("adm_course_file_save", { p_dept: dept, p_order: order, p_covers: covers });
  if (!r.ok) throw new Error("Up to 5 cover pages, each with a title (up to 120 characters) and text (up to 2000 characters).");
}
export interface InstituteProfile { name: string; short_name: string; address: string; logo_data: string | null; university_name: string; university_short: string; university_address: string; regulation_codes: string[]; autonomous: boolean }
export interface Programme { id: string; department: string; name: string; code: string; level: "UG" | "PG" | "Diploma" | "Other"; regulation: string; outcomes: { kind: "PO" | "PSO"; code: string; statement: string }[] }
export const adminStructure = (dept: string | null) => rpc<{ institute: InstituteProfile; programmes: Programme[] }>("adm_structure", { p_dept: dept });
export async function saveInstitute(i: InstituteProfile) {
  const r = await rpc<{ ok: boolean; error?: string }>("adm_institute_save", { p_name: i.name, p_short: i.short_name, p_address: i.address, p_logo: i.logo_data ?? "", p_uni: i.university_name, p_uni_short: i.university_short, p_uni_address: i.university_address, p_regs: i.regulation_codes, p_autonomous: i.autonomous });
  if (!r.ok) throw new Error(r.error === "logo" ? "The logo must be a PNG or JPEG under 150 KB." : "A name is too long. Names up to 200 characters, short names up to 30, addresses up to 600.");
}
export async function saveProgramme(p: { id?: string; department: string; name: string; code: string; level: string; regulation: string }) {
  const r = await rpc<{ ok: boolean; id?: string; error?: string }>("adm_programme_save", { p_id: p.id ?? null, p_department: p.department, p_name: p.name, p_code: p.code, p_level: p.level, p_regulation: p.regulation });
  if (!r.ok) throw new Error(r.error === "duplicate" ? "Another programme already has this code." : r.error === "unknown" ? "That programme no longer exists." : "Check the department, name and code are filled in.");
  return r.id as string;
}
export async function deleteProgramme(id: string) {
  const r = await rpc<{ ok: boolean }>("adm_programme_delete", { p_id: id });
  if (!r.ok) throw new Error("That programme no longer exists.");
}
export async function saveProgrammeOutcomes(id: string, list: { code: string; statement: string }[]) {
  const r = await rpc<{ ok: boolean }>("adm_outcomes_save", { p_programme: id, p_outcomes: list });
  if (!r.ok) throw new Error("Each outcome needs a code (PO1 to PO12 or PSO1 to PSO9, each used once) and a statement of up to 800 characters.");
}
export interface Offering { id: string; academicYear: string; semester: number; code: string; name: string; section: string; programmeId: string | null; programme: string | null; teachers: string[] }
export interface UnlinkedCourse { id: string; code: string; name: string; section: string; semester: number; teacher: string }
export const adminOfferings = (dept: string) => rpc<{ offerings: Offering[]; unlinked: UnlinkedCourse[] }>("adm_offerings", { p_dept: dept });
export async function saveOffering(dept: string, o: { id?: string; programmeId: string | null; academicYear: string; semester: number; code: string; name: string; section: string }) {
  const r = await rpc<{ ok: boolean; error?: string }>("adm_offering_save", { p_id: o.id ?? null, p_dept: dept, p_programme: o.programmeId, p_year: o.academicYear, p_semester: o.semester, p_code: o.code, p_name: o.name, p_section: o.section });
  if (!r.ok) throw new Error(r.error === "duplicate" ? "This course, year and section already exist." : r.error === "programme" ? "That programme belongs to another department." : r.error === "unknown" ? "That offering no longer exists." : "Check the year (like 2026-2027), the semester (1 to 12) and the course code.");
}
export async function deleteOffering(dept: string, id: string) {
  const r = await rpc<{ ok: boolean }>("adm_offering_delete", { p_dept: dept, p_id: id });
  if (!r.ok) throw new Error("That offering no longer exists.");
}
export interface ImportResult { ok: boolean; added: number; updated: number; refused: { row: number; reason: string }[] }
export const REFUSED_REASON: Record<string, string> = { email: "not a valid email", department: "department missing", student_account: "this is a student account", range: "a value is too long", roll: "roll number missing", name: "name missing", other_department: "roll number belongs to another department" };
/** Sends rows in batches and adds the results up; row numbers in `refused` count from the first row of the whole file. */
async function importInBatches(fn: string, base: Record<string, unknown>, rows: unknown[], size: number): Promise<ImportResult> {
  const out: ImportResult = { ok: true, added: 0, updated: 0, refused: [] };
  for (let i = 0; i < rows.length; i += size) {
    const r = await rpc<ImportResult & { error?: string }>(fn, { ...base, p_rows: rows.slice(i, i + size) });
    if (!r.ok) throw new Error("That file is too large to import in one go.");
    out.added += r.added; out.updated += r.updated;
    out.refused.push(...r.refused.map((x) => ({ ...x, row: x.row + i })));
  }
  return out;
}
export const importFaculty = (rows: Record<string, string>[]) => importInBatches("adm_import_faculty", {}, rows, 500);
export const importStudents = (dept: string, rows: Record<string, string>[]) => importInBatches("adm_import_students", { p_dept: dept }, rows, 1000);
export const rosterSummary = (dept: string) => rpc<{ total: number; faculty: number; groups: { programme: string; semester: number | null; section: string; students: number }[] }>("adm_roster_summary", { p_dept: dept });
export interface Coordinator { id: string; name: string; email: string; validTo: string | null; active: boolean; revokedAt: string | null }
export const coordinators = () => rpc<Coordinator[]>("adm_coordinators");
export async function appointCoordinator(email: string, validTo: string | null) {
  const r = await rpc<{ ok: boolean; error?: string }>("adm_appoint_coordinator", { p_email: email, p_valid_to: validTo });
  if (!r.ok) throw new Error(r.error === "no_account" ? "No teacher or staff account has this email. They need to sign up first." : r.error === "duplicate" ? "Already a coordinator." : "The end date must be in the future and within four years.");
}
export interface RolloverPreview { create: { code: string; name: string; section: string; semester: number }[]; existing: number }
export async function rolloverPreview(dept: string, from: string, to: string) {
  const r = await rpc<RolloverPreview & { ok: boolean }>("adm_rollover_preview", { p_dept: dept, p_from: from, p_to: to });
  if (!r.ok) throw new Error("The new year must come after the old one, written like 2027-2028.");
  return r;
}
export async function rolloverApply(dept: string, from: string, to: string) {
  const r = await rpc<{ ok: boolean; batch: string; created: number }>("adm_rollover_apply", { p_dept: dept, p_from: from, p_to: to });
  if (!r.ok) throw new Error("The new year must come after the old one, written like 2027-2028.");
  return r;
}
export async function rolloverUndo(dept: string, batch: string) {
  const r = await rpc<{ ok: boolean; removed: number; kept: number; error?: string }>("adm_rollover_undo", { p_dept: dept, p_batch: batch });
  if (!r.ok) throw new Error(r.error === "expired" ? "The undo window of 7 days has passed." : "That rollover no longer exists.");
  return r;
}
export interface MatrixSettings { minCourses: number; minMean: number; lowBloomMax: number; decimals: number; lowResponse: number }
export interface MatrixRow { id: string; code: string; name: string; section: string; semester: number | null; year: string; teacher: string | null; cos: number; cells: Record<string, number> }
export interface MatrixCoverage { code: string; kind: "PO" | "PSO"; courses: number; mean: number | null; strong: number; blooms: number[]; weak: boolean; reasons: ("none" | "few_courses" | "low_mean" | "low_bloom")[] }
export interface MatrixDoubt { courseId: string; code: string; name: string; reason: "no_cos" | "no_mapping" | "co_unmapped" | "all_3"; count?: number }
export interface Matrix {
  ok: boolean; programme: { id: string; code: string; name: string; department: string; regulation: string }; year: string | null; settings: MatrixSettings;
  outcomes: { code: string; kind: "PO" | "PSO"; statement: string }[]; rows: MatrixRow[]; coverage: MatrixCoverage[]; doubtful: MatrixDoubt[];
  version?: { id: string; regulation: string; year: string; note: string; createdAt: string };
}
export interface MatrixVersion { id: string; regulation: string; year: string; note: string; createdAt: string; by: string | null }
export const adminMatrix = (programme: string, year: string | null) => rpc<Matrix>("adm_matrix", { p_programme: programme, p_year: year });
export const matrixVersions = (programme: string) => rpc<MatrixVersion[]>("adm_matrix_versions", { p_programme: programme });
export const matrixVersion = (id: string) => rpc<Matrix>("adm_matrix_version_get", { p_id: id });
export async function saveMatrixVersion(programme: string, regulation: string, year: string, note: string) {
  const r = await rpc<{ ok: boolean; error?: string }>("adm_matrix_version_save", { p_programme: programme, p_regulation: regulation, p_year: year, p_note: note });
  if (!r.ok) throw new Error("The academic year must be written like 2026-2027.");
}
export const matrixSettings = (dept: string) => rpc<MatrixSettings>("adm_gap_settings", { p_dept: dept });
export async function saveMatrixSettings(dept: string, s: MatrixSettings) {
  const r = await rpc<{ ok: boolean }>("adm_gap_settings_save", { p_dept: dept, p_min_courses: s.minCourses, p_min_mean: s.minMean, p_low_bloom: s.lowBloomMax, p_decimals: s.decimals, p_low_response: s.lowResponse });
  if (!r.ok) throw new Error("Courses must be 1 to 20, the mean 0 to 3, the Bloom level 1 to 6, decimals 0 to 3 and the low-response limit 1 to 200.");
}
export interface SelfRegistered { id: string; name: string; email: string; institution: string; country: string; designation: string; registeredAt: string; verifiedAt: string | null }
export const selfRegisteredTeachers = () => rpc<SelfRegistered[]>("adm_self_registered");
export async function verifyTeacher(id: string, verified: boolean) {
  const r = await rpc<{ ok: boolean }>("adm_verify_teacher", { p_user: id, p_verified: verified });
  if (!r.ok) throw new Error("That did not work.");
}
export interface AuditEntry { at: string; actor: string; action: string; subjectType: string; subject: string; detail: Record<string, unknown> }
export const adminAudit = (dept: string) => rpc<AuditEntry[]>("adm_audit", { p_dept: dept, p_limit: 300 });

export const AUDIT_LABEL: Record<string, string> = {
  identity_resolve: "Resolved a duplicate student record", view_student_profile: "Opened a student's response-time profile", attention_refresh: "Looked for students needing attention", attention_approve: "Approved a support plan", attention_close: "Closed or dismissed an attention case",
  view_student: "Opened a student", view_teacher: "Opened a teacher", appoint: "Appointed an admin", revoke: "Removed an admin",
  settings: "Changed department settings", programme: "Changed a programme", programme_delete: "Removed a programme", outcomes: "Changed a programme's POs and PSOs", institute: "Changed the institute profile", import_faculty: "Imported faculty", import_students: "Imported students", appoint_coordinator: "Appointed a coordinator", rollover: "Rolled offerings over to a new year", rollover_undo: "Undid a rollover", offering: "Changed a course offering", offering_delete: "Removed a course offering", course_file: "Changed the course file order or cover pages", verify_teacher: "Verified or unverified a teacher", survey: "Created a survey", survey_status: "Opened or closed a survey", survey_delete: "Removed a survey", survey_purge: "Wiped the contact details of a survey", feedback: "Recorded curriculum feedback", feedback_delete: "Removed curriculum feedback", gaps_refresh: "Looked for candidate gaps", gap_decision: "Confirmed or rejected a candidate gap", gap_save: "Changed a gap", gap_delete: "Removed a gap", gap_action: "Changed a gap action", targets: "Set PO and PSO targets", gap_rules: "Changed survey weights", university_suggestion: "Changed the University suggestions log", matrix_version: "Saved a version of the articulation matrix", gap_settings: "Changed the gap-analysis rules", framework: "Changed the verb bank, band norms or speed-profile setting", refused: "Refused", provision: "Provisioned by Wingfold Edu",
};

/** The console never runs inside a native app shell (store packages): it is a web page opened in a browser. */
export function isNativeShell(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as { ReactNativeWebView?: unknown; Capacitor?: { isNativePlatform?: () => boolean }; webkit?: { messageHandlers?: Record<string, unknown> } };
  if (w.ReactNativeWebView) return true;
  if (w.Capacitor?.isNativePlatform?.()) return true;
  if (/;\s*wv\)/.test(navigator.userAgent)) return true; // Android WebView
  if (document.referrer.startsWith("android-app://")) return true; // trusted web activity
  return false;
}

export function allocationCsv(a: Allocation): string {
  const q = (s: string) => `"${sanitizeCsvCell(s).replace(/"/g, '""')}"`;
  const head = ["Roll no", "Student", ...a.courses.map((c) => `${c.code}${c.section ? ` (${c.section})` : ""} ${c.teacher}`)];
  const rows = a.students.map((s) => [s.roll.toUpperCase(), s.name, ...a.courses.map((c) => (s.courses.includes(c.courseId) ? "Yes" : ""))]);
  return [head, ...rows].map((r) => r.map(q).join(",")).join("\r\n");
}

export const STATUS_LABEL: Record<LearnerStatus, string> = { slow: "Slow learner", fast: "Fast learner", none: "On track", unclassified: "Not yet classified" };

/** Department dashboard (IA-9): the state of every course in the year. */
export interface DashboardCourse {
  courseId: string; code: string; name: string; type: string; semester: string; section: string | null; teacher: string; programme: string | null; students: number;
  cos: number; cosMapped: number; published: number; publishedAt: string | null; topics: number; taught: number;
  tests: number; assignments: number; live: number; rubricsInternal: number; rubricsExternal: number; linked: boolean;
}
export async function adminDashboard(dept: string, year: string | null): Promise<DashboardCourse[]> {
  const r = await rpc<{ courses?: DashboardCourse[] } | null>("adm_dashboard", { p_dept: dept, p_year: year });
  return Array.isArray(r?.courses) ? r!.courses : [];
}
/** Status of a course's outcomes: what is missing before attainment can be trusted. */
export function coStatus(c: DashboardCourse): { label: string; tone: "good" | "warn" | "bad" } {
  if (c.cos === 0) return { label: "No course outcomes", tone: "bad" };
  if (c.cosMapped < c.cos) return { label: `${c.cos - c.cosMapped} of ${c.cos} COs not mapped to a PO`, tone: "warn" };
  if (c.published === 0) return { label: "Mapped; attainment not published", tone: "warn" };
  return { label: "Attainment published", tone: "good" };
}

/** AI allowance, free limits and the faculty forum (IA-7, IA-8, IA-11): institute admin only. */
export interface AiOverview { share: number; teachers: { id: string; name: string; department: string | null; today: number; week: number; over: boolean }[]; providersToday: Record<string, number> }
export const aiOverview = () => rpc<AiOverview>("adm_ai_overview");
export async function saveAiAllowance(calls: number) {
  const r = await rpc<{ ok: boolean }>("adm_ai_allowance_save", { p_calls: calls });
  if (!r.ok) throw new Error("The daily share must be a whole number from 1 to 100000.");
}
export interface FreeLimit { service: string; label: string; unit: string; limit: number | null; auto: boolean; used: number | null; enteredAt: string | null }
export async function freeLimits(): Promise<FreeLimit[]> { const r = await rpc<{ items?: FreeLimit[] }>("adm_free_limits"); return r.items ?? []; }
export async function saveFreeLimit(service: string, limit: number | null, used: number | null) {
  const r = await rpc<{ ok: boolean }>("adm_free_limit_save", { p_service: service, p_limit: limit, p_used: used });
  if (!r.ok) throw new Error("The limit and the use must be positive numbers.");
}
/** Alert level of a free limit (FL-9): 70% and 90%. */
export const limitLevel = (used: number | null, limit: number | null): "ok" | "warn" | "high" | "unknown" => (used == null || !limit ? "unknown" : used / limit >= 0.9 ? "high" : used / limit >= 0.7 ? "warn" : "ok");
export interface FacultyPost { id: string; title: string; author: string; createdAt: string; lastActivity: string; pinned: boolean; locked: boolean; replies: number; reports: number }
export async function facultyPosts(): Promise<FacultyPost[]> { const r = await rpc<{ posts?: FacultyPost[] }>("adm_forum_faculty"); return r.posts ?? []; }
export async function facultyAct(post: string, action: "pin" | "unpin" | "lock" | "unlock" | "delete") {
  const r = await rpc<{ ok: boolean }>("adm_forum_faculty_act", { p_post: post, p_action: action });
  if (!r.ok) throw new Error("This post could not be changed.");
}
