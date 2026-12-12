/**
 * Selfie attendance: the calls to the database functions of migration 032 and the small helpers around
 * the QR code. Face numbers go to the server only through face_enrol and selfie_submit; nothing here ever
 * reads them back.
 */
import { getSupabaseClient } from "./supabase";

function client() {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("This page needs the app to be connected to its database.");
  return sb;
}

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await client().rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

// ---- this phone ---------------------------------------------------------------------------------

/** A random id kept on this phone. The server stores only its hash, to tell which phone a student uses. */
export function phoneId(): string {
  const KEY = "ts_selfie_phone";
  try {
    let id = window.localStorage.getItem(KEY);
    if (!id || id.length < 16) {
      id = crypto.randomUUID();
      window.localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

// ---- the QR code ---------------------------------------------------------------------------------

export const SELFIE_PATH = "/student/selfie/";

export function selfieUrl(origin: string, round: string, token: string): string {
  return `${origin}${SELFIE_PATH}?r=${encodeURIComponent(round)}&t=${encodeURIComponent(token)}`;
}

/** Reads what the projector QR holds; anything else is not ours. */
export function parseSelfieQr(text: string): { round: string; token: string } | null {
  try {
    const u = new URL(text);
    if (!u.pathname.replace(/\/+$/, "").endsWith(SELFIE_PATH.replace(/\/+$/, ""))) return null;
    const round = u.searchParams.get("r") ?? "";
    const token = u.searchParams.get("t") ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(round) || !/^[0-9a-f]{24}$/i.test(token)) return null;
    return { round, token };
  } catch {
    return null;
  }
}

// ---- student ------------------------------------------------------------------------------------

export interface FaceStatus {
  enrolled: boolean;
  status?: "pending" | "approved" | "rejected";
  enrolledAt?: string;
  phoneOk?: boolean;
  phoneReset?: boolean;
}
export const faceStatus = () => rpc<FaceStatus>("face_my_status", { p_device: phoneId() });
export const faceDeleteMine = () => rpc<{ ok: boolean }>("face_delete_mine");

export interface Verdict {
  ok: boolean;
  error?: string;
  status?: string;
  already?: boolean;
  checkinId?: string;
  challenge?: "left" | "right";
  windowSec?: number;
}
export const faceEnrol = (embedding: number[], model: string) =>
  rpc<Verdict>("face_enrol", { p_embedding: embedding, p_device: phoneId(), p_model: model, p_consent: true });
export const selfieClaim = (round: string, token: string) =>
  rpc<Verdict>("selfie_claim", { p_round: round, p_token: token, p_device: phoneId() });
export const selfieSubmit = (checkin: string, embedding: number[]) =>
  rpc<Verdict>("selfie_submit", { p_checkin: checkin, p_embedding: embedding });

export const SELFIE_ERRORS: Record<string, string> = {
  off_campus: "Selfie attendance works only on the institute Wi-Fi or network. Connect to it (turn off mobile data and any VPN) and try again.",
  not_a_student: "Only students enrolled by a teacher can register a face.",
  consent_needed: "You need to agree before your face can be registered.",
  bad_face_data: "The face could not be read. Try again in better light.",
  bad_device: "This browser could not be identified. Reload the page and try again.",
  phone_in_use: "This phone is registered to another student. Each student uses their own phone.",
  round_closed: "Selfie attendance is not running now.",
  not_enrolled: "You are not enrolled in this course. Ask your teacher to add your institute email.",
  no_enrolment: "Register your face first, then ask your teacher to approve it.",
  awaiting_approval: "Your face is registered but your teacher has not approved it yet.",
  enrolment_rejected: "Your teacher did not approve your registered face. Speak to your teacher.",
  other_phone: "This is not the phone you registered. Use your own phone, or ask your teacher to allow a new one.",
  code_expired: "That code has changed. Point the camera at the code on the classroom screen again.",
  too_many_tries: "Too many tries in this class. Speak to your teacher.",
  phone_used_by_another: "This phone has already marked another student in this class.",
  awaiting_teacher: "Your face was close but not certain. Your teacher will confirm it.",
  too_slow: "That took too long. Scan the code on the screen to start again.",
  unknown_checkin: "Scan the code on the screen to start again.",
  already_done: "This check-in is already finished.",
};
export const selfieError = (code?: string) => (code && SELFIE_ERRORS[code]) || "Something went wrong. Please try again.";

// ---- teacher ------------------------------------------------------------------------------------

export interface RosterRow {
  studentId: string;
  name: string;
  rollNo: string;
  linked: boolean;
  status: "none" | "pending" | "approved" | "rejected";
  enrolledAt: string | null;
  phoneReset: boolean;
}
export const faceRoster = (course: string) => rpc<RosterRow[]>("face_roster", { p_course: course });
export const faceReview = (course: string, student: string, action: "approve" | "reject" | "reset_phone" | "remove") =>
  rpc<{ ok: boolean }>("face_review", { p_course: course, p_student: student, p_action: action });

export interface RoundCheckin {
  id: string;
  studentId: string;
  name: string;
  rollNo: string;
  status: "claimed" | "matched" | "uncertain" | "no_match" | "accepted" | "rejected";
  distance: number | null;
  at: string;
}
export interface RoundResults {
  closed: boolean;
  openedAt: string;
  enrolled: number;
  approved: number;
  checkins: RoundCheckin[];
}
export const roundStart = (course: string, title: string) => rpc<{ id?: string; error?: string }>("selfie_round_start", { p_course: course, p_title: title });
export const roundEnd = (round: string) => rpc<{ ok: boolean }>("selfie_round_end", { p_round: round });
export const roundToken = (round: string) =>
  rpc<{ closed?: boolean; token?: string; rotationSec?: number; expiresInMs?: number }>("selfie_round_token", { p_round: round });
export const roundResults = (round: string) => rpc<RoundResults>("selfie_round_results", { p_round: round });
export const roundActive = (course: string) => rpc<{ id: string | null }>("selfie_round_active", { p_course: course });
export const selfieDecide = (checkin: string, accept: boolean) => rpc<{ ok: boolean }>("selfie_decide", { p_checkin: checkin, p_accept: accept });

/** Students who count as present from a round's results. */
export const presentIds = (r: RoundResults): Set<string> =>
  new Set(r.checkins.filter((c) => c.status === "matched" || c.status === "accepted").map((c) => c.studentId));

// ---- institute network ---------------------------------------------------------------------------

export interface CampusNetwork {
  id: string;
  label: string;
  cidr: string;
}
export interface CampusInfo {
  myIp: string | null;
  onCampus: boolean;
  networks: CampusNetwork[];
}
export const campusList = () => rpc<CampusInfo>("campus_list");
export const campusAdd = (label: string, cidr: string | null) => rpc<{ ok: boolean; error?: string }>("campus_add", { p_label: label, p_cidr: cidr });
export const campusRemove = (id: string) => rpc<{ ok: boolean }>("campus_remove", { p_id: id });
export const campusCheck = () => rpc<{ onCampus: boolean }>("campus_check");

export const CAMPUS_ERRORS: Record<string, string> = {
  no_address: "The server could not see your network address. Try again.",
  bad_range: "That is not a valid address range. Use a form like 203.0.113.0/24.",
  range_too_wide: "That range is too wide to be one institute network. Use a narrower one.",
};
