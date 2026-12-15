/** Where an assignment stands (DPR AS-14), worked out from its saved state and its dates. */
import type { AssignmentRecord } from "./store";

export type AssignmentPhase = "draft" | "scheduled" | "open" | "closed" | "under_evaluation" | "results_published";

export const PHASE_LABEL: Record<AssignmentPhase, string> = {
  draft: "Draft",
  scheduled: "Scheduled",
  open: "Open",
  closed: "Closed",
  under_evaluation: "Under evaluation",
  results_published: "Results published",
};

type Dates = Pick<AssignmentRecord, "state" | "releaseAt" | "dueAt" | "allowLate" | "lateUntil">;
const at = (s?: string) => (s ? new Date(s).getTime() : NaN);

/** The moment answers stop being accepted: the due date, or the late-submission date when late answers are allowed. */
export function closesAt(a: Dates): number | null {
  const due = at(a.dueAt);
  if (Number.isNaN(due)) return null;
  if (!a.allowLate) return due;
  const late = at(a.lateUntil);
  return Number.isNaN(late) ? null : Math.max(due, late);
}

export function assignmentPhase(a: Dates, now: number = Date.now()): AssignmentPhase {
  if (a.state === "draft") return "draft";
  if (a.state === "under_evaluation" || a.state === "results_published") return a.state;
  const release = at(a.releaseAt);
  if (!Number.isNaN(release) && now < release) return "scheduled";
  const end = closesAt(a);
  if (a.state === "closed" || (end !== null && now > end)) return "closed";
  return "open";
}

/** "2 days 3 h left", "45 min left", or "closed". Null when there is no due date. */
export function timeLeftLabel(dueAt: string | null | undefined, now: number = Date.now()): string | null {
  if (!dueAt) return null;
  const ms = new Date(dueAt).getTime() - now;
  if (Number.isNaN(ms)) return null;
  if (ms <= 0) return "closed";
  const min = Math.floor(ms / 60000);
  if (min < 60) return `${Math.max(1, min)} min left`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h ${min % 60} min left`;
  return `${Math.floor(h / 24)} days ${h % 24} h left`;
}
