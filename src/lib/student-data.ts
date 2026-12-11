/**
 * What a student reads about their own courses: tests, attendance, live assessments, profile.
 * Every call goes through a database function that checks the caller is an enrolled student, so a
 * student only ever receives their own rows and class-wide aggregates.
 */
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
