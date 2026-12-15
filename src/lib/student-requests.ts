/** A student's requests (ST-3 phone change, ST-8 correction and deletion) and the teacher's answers. */
import { getSupabaseClient } from "./supabase";

export type RequestKind = "phone_change" | "correction" | "deletion";
export const KIND_LABEL: Record<RequestKind, string> = { phone_change: "Change my phone", correction: "Correct my data", deletion: "Delete my data" };

export interface MyRequest { id: string; kind: RequestKind; message: string; status: "open" | "approved" | "declined"; response: string; createdAt: string; decidedAt: string | null }
export interface TeacherRequest extends Omit<MyRequest, "decidedAt"> { student: string | null; roll: string | null; courses: string[] }

const ERROR: Record<string, string> = {
  not_student: "Only students can send this.",
  kind: "Choose what you are asking for.",
  message: "Say in a few words what you need (at least 5 characters).",
  already_open: "You already have one of these waiting for an answer.",
  not_open: "This request has already been answered.",
};

function client() {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("This needs the app to be connected to its database.");
  return sb;
}

export async function sendRequest(kind: RequestKind, message: string): Promise<void> {
  const { data, error } = await client().rpc("student_request_create", { p_kind: kind, p_message: message });
  if (error) throw new Error(error.message);
  const r = data as { ok: boolean; error?: string };
  if (!r.ok) throw new Error(ERROR[r.error ?? ""] ?? "That did not work.");
}

export async function myRequests(): Promise<MyRequest[]> {
  const { data, error } = await client().rpc("student_requests_mine");
  if (error) throw new Error(error.message);
  return (data as MyRequest[] | null) ?? [];
}

export async function teacherRequests(): Promise<TeacherRequest[]> {
  const { data, error } = await client().rpc("teacher_student_requests");
  if (error) throw new Error(error.message);
  return (data as TeacherRequest[] | null) ?? [];
}

export async function decideRequest(id: string, approve: boolean, response: string): Promise<void> {
  const { data, error } = await client().rpc("teacher_student_request_decide", { p_id: id, p_action: approve ? "approve" : "decline", p_response: response });
  if (error) throw new Error(error.message);
  const r = data as { ok: boolean; error?: string };
  if (!r.ok) throw new Error(ERROR[r.error ?? ""] ?? "That did not work.");
}
