/** Closes due assignments and brings the students' answers into the teacher's workspace. */
import { getSupabaseClient } from "./supabase";
import { assignmentSubmissions } from "./sync/mappers";
import type { AssignmentSubmission } from "./store";

/** Finalizes each assignment that is past its deadline, then reads every answer to them. Returns null when offline. */
export async function refreshSubmissions(assignmentIds: string[]): Promise<AssignmentSubmission[] | null> {
  const sb = getSupabaseClient();
  if (!sb || assignmentIds.length === 0) return null;
  await Promise.all(assignmentIds.map((id) => sb.rpc("finalize_assignment", { p_assignment: id })));
  const { data, error } = await sb.from("assignment_submissions").select("*").in("assignment_id", assignmentIds).limit(20000);
  if (error || !data) return null;
  return (data as Record<string, unknown>[]).map((r) => assignmentSubmissions.fromRow(r));
}
