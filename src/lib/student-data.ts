/**
 * What a student reads about their own courses: tests, attendance, live assessments, profile.
 * Every call goes through a database function that checks the caller is an enrolled student, so a
 * student only ever receives their own rows and class-wide aggregates.
 */
import { fromRow as highlightsFromRow, type Highlight } from "./highlights";
import { getSupabaseClient } from "./supabase";

function client() {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("This page needs the app to be connected to its database.");
  return sb;
}

export interface StudentCourse {
  id: string;
  name: string;
  code: string;
  section: string | null;
}

export async function myCourses(): Promise<StudentCourse[]> {
  const sb = getSupabaseClient();
  if (!sb) return [];
  const { data, error } = await sb.from("courses").select("id, name, code, section").order("code");
  if (error) throw new Error(error.message);
  return (data ?? []) as StudentCourse[];
}

// ---- tests ------------------------------------------------------------------------------------

export interface TestResult {
  testId: string;
  name: string;
  date: string;
  fullMarks: number;
  /** Null when the teacher has not entered marks for this student. */
  obtained: number | null;
  /** Students with marks. The class figures are null while this is under 3. */
  n: number;
  mean: number | null;
  p25: number | null;
  p50: number | null;
  p75: number | null;
}

export async function myTestResults(courseId: string): Promise<TestResult[]> {
  const { data, error } = await client().rpc("my_test_results", { p_course: courseId });
  if (error) throw new Error(error.message);
  return ((data as TestResult[] | null) ?? []).map((t) => ({
    ...t,
    fullMarks: Number(t.fullMarks),
    obtained: t.obtained === null ? null : Number(t.obtained),
    mean: t.mean === null ? null : Number(t.mean),
    p25: t.p25 === null ? null : Number(t.p25),
    p50: t.p50 === null ? null : Number(t.p50),
    p75: t.p75 === null ? null : Number(t.p75),
  }));
}

/** Percentage of full marks, one decimal; null without marks. */
export function testPercent(t: Pick<TestResult, "obtained" | "fullMarks">): number | null {
  return t.obtained === null || t.fullMarks <= 0 ? null : Math.round((t.obtained * 1000) / t.fullMarks) / 10;
}

/** Plain-words standing against the class, never naming anyone. */
export function standing(t: TestResult): string | null {
  if (t.obtained === null || t.mean === null || t.p25 === null || t.p75 === null) return null;
  if (t.obtained >= t.p75) return "In the top quarter of the class";
  if (t.obtained >= t.mean) return "Above the class average";
  if (t.obtained >= t.p25) return "Below the class average, in the middle half";
  return "In the lowest quarter. Ask your teacher for help with this topic.";
}

// ---- attendance -------------------------------------------------------------------------------

export interface AttendanceRow {
  sessionId: string;
  date: string;
  time: string;
  present: boolean;
  remark: string | null;
  system: boolean;
}

export async function myAttendance(courseId: string): Promise<AttendanceRow[]> {
  const { data, error } = await client().rpc("my_attendance", { p_course: courseId });
  if (error) throw new Error(error.message);
  return (data as AttendanceRow[] | null) ?? [];
}

export function attendanceSummary(rows: AttendanceRow[]): { held: number; present: number; percent: number } {
  const present = rows.filter((r) => r.present).length;
  return { held: rows.length, present, percent: rows.length === 0 ? 0 : Math.round((present * 1000) / rows.length) / 10 };
}

// ---- live assessments -------------------------------------------------------------------------

export interface LiveAssessment {
  sessionId: string;
  courseId: string;
  code: string;
  name: string;
  state: string;
}

export async function myLiveAssessments(): Promise<LiveAssessment[]> {
  const sb = getSupabaseClient();
  if (!sb) return [];
  const { data } = await sb.rpc("my_live_assessments");
  return (data as LiveAssessment[] | null) ?? [];
}

export function liveStateLabel(state: string): string {
  if (state === "waiting_room") return "Waiting room is open: scan the QR code on the screen";
  if (state === "question_open" || state === "question_closed" || state === "paused") return "In progress: scan each question's QR code";
  if (state === "lecture_running") return "The lecture is running; questions come after it";
  return "Planned for this class";
}

// ---- time ------------------------------------------------------------------------------------

/** "2 days 3 h left", "45 min left", or "closed". */
export function timeLeft(iso: string | null, now = Date.now()): string | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - now;
  if (Number.isNaN(ms)) return null;
  if (ms <= 0) return "closed";
  const min = Math.floor(ms / 60000);
  if (min < 60) return `${Math.max(1, min)} min left`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h ${min % 60} min left`;
  return `${Math.floor(h / 24)} days ${h % 24} h left`;
}

// ---- profile ---------------------------------------------------------------------------------

export interface StudentProfile {
  name: string;
  email: string;
  rolls: { instituteRollNo: string; universityRollNo: string }[];
  phone: string;
  parentEmail: string;
}

export async function loadStudentProfile(userId: string, email: string, fullName: string): Promise<StudentProfile> {
  const sb = client();
  const [rolls, prof] = await Promise.all([
    sb.from("students").select("name, institute_roll_no, university_roll_no").eq("user_id", userId),
    sb.from("student_profiles").select("phone, parent_email").eq("user_id", userId).maybeSingle(),
  ]);
  const seen = new Set<string>();
  const list: StudentProfile["rolls"] = [];
  for (const r of (rolls.data ?? []) as { institute_roll_no: string; university_roll_no: string }[]) {
    const k = `${r.institute_roll_no}|${r.university_roll_no}`;
    if (seen.has(k)) continue;
    seen.add(k);
    list.push({ instituteRollNo: r.institute_roll_no, universityRollNo: r.university_roll_no });
  }
  const first = ((rolls.data ?? []) as { name?: string }[])[0];
  return {
    name: first?.name || fullName,
    email,
    rolls: list,
    phone: (prof.data as { phone?: string } | null)?.phone ?? "",
    parentEmail: (prof.data as { parent_email?: string } | null)?.parent_email ?? "",
  };
}

export function validPhone(v: string): boolean {
  return v === "" || /^[+0-9][0-9 ()-]{6,18}$/.test(v.trim());
}

export function validEmailOrEmpty(v: string): boolean {
  return v === "" || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());
}

export async function saveStudentProfile(userId: string, phone: string, parentEmail: string): Promise<void> {
  if (!validPhone(phone)) throw new Error("Enter a phone number with digits only, for example +91 98765 43210.");
  if (!validEmailOrEmpty(parentEmail)) throw new Error("Enter a valid parent email address, or leave it empty.");
  const { error } = await client()
    .from("student_profiles")
    .upsert({ user_id: userId, phone: phone.trim(), parent_email: parentEmail.trim(), updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
}

// ---- Continuous Assessment results (CA-41) -----------------------------------------------------

export interface CaQuestionResult {
  id: string;
  text: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  bloom: number;
  co: string | null;
  maxMarks: number;
  selected: number | null;
  correct: boolean;
  marks: number;
  answered: boolean;
}

export interface CaResult {
  sessionId: string;
  at: string;
  obtained: number;
  max: number;
  classMean: number | null;
  classN: number;
  questions: CaQuestionResult[];
}

const num = (v: unknown) => Number(v ?? 0);

export async function myCaResults(courseId: string): Promise<CaResult[]> {
  const { data, error } = await client().rpc("my_ca_results", { p_course: courseId });
  if (error) throw new Error(error.message);
  return ((data as CaResult[] | null) ?? []).map((s) => ({
    ...s,
    obtained: num(s.obtained),
    max: num(s.max),
    classMean: s.classMean === null ? null : num(s.classMean),
    questions: s.questions.map((q) => ({ ...q, marks: num(q.marks), maxMarks: num(q.maxMarks) })),
  }));
}

// ---- assignment results (AS-32) ----------------------------------------------------------------

export interface AssignmentQuestionResult {
  id: string;
  prompt: string;
  maxMarks: number;
  bloom: number | null;
  co: string | null;
  answer: string;
  /** Null while the teacher has not accepted a mark for this question. */
  obtained: number | null;
  comment: string;
  /** Teacher's comments on highlighted parts of the answer (AS-26). */
  highlights: Highlight[];
}

export interface AssignmentResult {
  id: string;
  title: string;
  dueAt: string | null;
  classMean: number | null;
  questions: AssignmentQuestionResult[];
}

export async function myAssignmentResults(courseId: string): Promise<AssignmentResult[]> {
  const { data, error } = await client().rpc("my_assignment_results", { p_course: courseId });
  if (error) throw new Error(error.message);
  return ((data as AssignmentResult[] | null) ?? []).map((a) => ({
    ...a,
    classMean: a.classMean === null ? null : num(a.classMean),
    questions: a.questions.map((q) => ({ ...q, maxMarks: num(q.maxMarks), obtained: q.obtained === null ? null : num(q.obtained), highlights: highlightsFromRow((q as { highlights?: unknown }).highlights) })),
  }));
}

// ---- performance -------------------------------------------------------------------------------

export interface PerfRow {
  source: "ca" | "assignment" | "test";
  title: string;
  at: string;
  co: string | null;
  bloom: number | null;
  obtained: number;
  max: number;
}

export async function myPerformance(courseId: string): Promise<PerfRow[]> {
  const { data, error } = await client().rpc("my_performance", { p_course: courseId });
  if (error) throw new Error(error.message);
  return ((data as PerfRow[] | null) ?? []).map((r) => ({ ...r, obtained: num(r.obtained), max: num(r.max) }));
}

export const BLOOM_NAMES: Record<number, string> = { 1: "Remember", 2: "Understand", 3: "Apply", 4: "Analyse", 5: "Evaluate", 6: "Create" };

export interface Slice {
  key: string;
  label: string;
  obtained: number;
  max: number;
  percent: number;
}

function slices(rows: { key: string | null; label: string; obtained: number; max: number }[]): Slice[] {
  const m = new Map<string, Slice>();
  for (const r of rows) {
    if (r.key === null || r.max <= 0) continue;
    const s = m.get(r.key) ?? { key: r.key, label: r.label, obtained: 0, max: 0, percent: 0 };
    s.obtained += r.obtained;
    s.max += r.max;
    m.set(r.key, s);
  }
  return [...m.values()].map((s) => ({ ...s, percent: Math.round((s.obtained * 1000) / s.max) / 10 }));
}

/** Percentage of marks earned at each Bloom's level, lowest level first. */
export function byBloom(rows: PerfRow[]): Slice[] {
  return slices(rows.map((r) => ({ key: r.bloom === null ? null : String(r.bloom), label: r.bloom === null ? "" : (BLOOM_NAMES[r.bloom] ?? `Level ${r.bloom}`), obtained: r.obtained, max: r.max }))).sort((a, b) => Number(a.key) - Number(b.key));
}

/** Percentage of marks earned for each course outcome, in code order. */
export function byCo(rows: PerfRow[]): Slice[] {
  return slices(rows.map((r) => ({ key: r.co, label: r.co ?? "", obtained: r.obtained, max: r.max }))).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
}

/** One point per scored activity (a CA, an assignment, a test), oldest first. */
export function trend(rows: PerfRow[]): { title: string; at: string; percent: number; source: PerfRow["source"] }[] {
  const m = new Map<string, { title: string; at: string; source: PerfRow["source"]; obtained: number; max: number }>();
  for (const r of rows) {
    const k = `${r.source}|${r.title}|${r.at}`;
    const e = m.get(k) ?? { title: r.title, at: r.at, source: r.source, obtained: 0, max: 0 };
    e.obtained += r.obtained;
    e.max += r.max;
    m.set(k, e);
  }
  return [...m.values()]
    .filter((e) => e.max > 0)
    .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())
    .map((e) => ({ title: e.title, at: e.at, source: e.source, percent: Math.round((e.obtained * 1000) / e.max) / 10 }));
}

/** Plain words for a percentage, used beside the bars. */
export function strengthWord(p: number): string {
  return p >= 75 ? "Strong" : p >= 50 ? "Developing" : "Needs work";
}

// ---- notifications -----------------------------------------------------------------------------

export interface Notice {
  kind: "assignment" | "result" | "ca" | "mastery" | "support";
  courseId: string;
  code: string;
  title: string;
  at: string;
  section: string;
}

export async function myNotifications(): Promise<{ items: Notice[]; unread: number }> {
  const sb = getSupabaseClient();
  if (!sb) return { items: [], unread: 0 };
  const { data } = await sb.rpc("my_notifications");
  const d = data as { seenAt: string | null; items: Notice[] } | null;
  const items = d?.items ?? [];
  const seen = d?.seenAt ? new Date(d.seenAt).getTime() : 0;
  return { items, unread: items.filter((i) => new Date(i.at).getTime() > seen).length };
}

export async function markNotificationsSeen(): Promise<void> {
  await getSupabaseClient()?.rpc("mark_notifications_seen");
}

// ---- course progress (home page cards) ---------------------------------------------------------

export interface ProgressPart {
  total: number;
  done: number;
  /** Set where partly finished work counts (a mastery check in progress): 0 to 100. */
  percent?: number;
}
export interface CourseProgress {
  courseId: string;
  assignments: ProgressPart;
  mastery: ProgressPart;
  quizzes: ProgressPart;
  tests: ProgressPart;
  attendance: ProgressPart;
}

export async function myCourseProgress(): Promise<CourseProgress[]> {
  const sb = getSupabaseClient();
  if (!sb) return [];
  const { data } = await sb.rpc("my_course_progress");
  const part = (p: ProgressPart | undefined): ProgressPart => ({
    total: Number(p?.total ?? 0),
    done: Number(p?.done ?? 0),
    ...(p?.percent != null ? { percent: Number(p.percent) } : {}),
  });
  return ((data as CourseProgress[] | null) ?? []).map((c) => ({
    courseId: c.courseId,
    assignments: part(c.assignments),
    mastery: part(c.mastery),
    quizzes: part(c.quizzes),
    tests: part(c.tests),
    attendance: part(c.attendance),
  }));
}

export type ProgressKey = "quizzes" | "attendance" | "mastery" | "tests" | "assignments";

/** One bar each on a course card. Attendance is shown but is not "work", so it stays out of the overall figure. */
export const PROGRESS_LABELS: { key: ProgressKey; label: string; unit: string }[] = [
  { key: "quizzes", label: "Continuous assessment", unit: "quizzes" },
  { key: "attendance", label: "Attendance", unit: "classes" },
  { key: "mastery", label: "Mastery checks", unit: "checks" },
  { key: "tests", label: "Tests", unit: "tests" },
  { key: "assignments", label: "Assignments", unit: "assignments" },
];

/** One kind's completion, 0 to 100; null when nothing of that kind has been released. */
export function partPercent(p: ProgressPart): number | null {
  if (p.total <= 0) return null;
  if (p.percent != null) return Math.max(0, Math.min(100, Math.round(p.percent)));
  return Math.round((Math.min(p.done, p.total) * 100) / p.total);
}

/** Share of released work (quizzes, mastery, tests, assignments) that is done, 0 to 100; null when nothing has been released. */
export function completionPercent(p: CourseProgress): number | null {
  const parts = (["quizzes", "mastery", "tests", "assignments"] as const).map((k) => p[k]).filter((x) => x.total > 0);
  const total = parts.reduce((t, x) => t + x.total, 0);
  if (total === 0) return null;
  return Math.round(parts.reduce((t, x) => t + (x.total * (partPercent(x) ?? 0)) / 100, 0) * 100 / total);
}

export type Band = "green" | "light-green" | "light-red" | "dark-red";

/** Over 80 green, 50 to 80 light green, 30 to under 50 light red, under 30 dark red. */
export function completionBand(percent: number): Band {
  if (percent > 80) return "green";
  if (percent >= 50) return "light-green";
  if (percent >= 30) return "light-red";
  return "dark-red";
}

export const BAND_STYLE: Record<Band, { bar: string; text: string; word: string }> = {
  green: { bar: "bg-green-600", text: "text-green-800", word: "On track" },
  "light-green": { bar: "bg-lime-500", text: "text-lime-800", word: "Good progress" },
  "light-red": { bar: "bg-red-300", text: "text-red-700", word: "Falling behind" },
  "dark-red": { bar: "bg-red-800", text: "text-red-900", word: "Needs attention" },
};

// ---- course exit survey ------------------------------------------------------------------------

export interface ExitSurvey {
  isOpen: boolean;
  cos: { id: string; code: string; statement: string }[];
  mine: Record<string, number> | null;
}

export async function myExitSurvey(courseId: string): Promise<ExitSurvey> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("The survey needs the app to be connected to its database.");
  const { data, error } = await sb.rpc("my_exit_survey", { p_course: courseId });
  if (error) throw new Error(error.message);
  return data as ExitSurvey;
}

export async function submitExitSurvey(courseId: string, ratings: Record<string, number>): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("The survey needs the app to be connected to its database.");
  const { error } = await sb.rpc("submit_exit_survey", { p_course: courseId, p_ratings: ratings });
  if (error) throw new Error(error.message);
}

export interface ExitSurveySummary {
  isOpen: boolean;
  enrolled: number;
  respondents: number;
  means: Record<string, number>;
}

export async function exitSurveySummary(courseId: string): Promise<ExitSurveySummary | null> {
  const sb = getSupabaseClient();
  if (!sb) return null;
  const { data, error } = await sb.rpc("exit_survey_summary", { p_course: courseId });
  if (error || !data) return null;
  return data as ExitSurveySummary;
}

export async function setExitSurveyOpen(courseId: string, open: boolean): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("The survey needs the app to be connected to its database.");
  const { error } = await sb.rpc("exit_survey_set_open", { p_course: courseId, p_open: open });
  if (error) throw new Error(error.message);
}

// ---- a live Continuous Assessment in a course (for "Scan QR to join") ------------------------------

export interface LiveCa {
  sessionId: string;
  title: string;
  state: string;
  questionIndex: number;
  questionCount: number;
  /** This student has scanned in. */
  joined: boolean;
  /** This student left the app during the assessment and was removed. */
  locked: boolean;
}

/** The assessment the teacher has started in this course, if any. */
export async function liveCa(courseId: string): Promise<LiveCa | null> {
  const { data, error } = await client().rpc("ca_live_for_course", { p_course: courseId });
  if (error) throw new Error(error.message);
  return (data as LiveCa | null) ?? null;
}
