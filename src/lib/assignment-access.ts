/** Who may take an assignment: the teacher's minimum-attendance cut-off, worked out from the course's attendance. */
import { attendancePct } from "./performance";
import type { StudentRecord, WorkspaceState } from "./store";

/** The cut-off a teacher typed, as a whole number 0 to 100; undefined means no cut-off. */
export function parseCutoff(input: string | number | null | undefined): number | undefined {
  if (input === null || input === undefined || String(input).trim() === "") return undefined;
  const n = Math.round(Number(input));
  if (!Number.isFinite(n)) return undefined;
  return Math.min(100, Math.max(0, n));
}

/** A student with no attendance recorded yet is not held back; otherwise attendance must be at or above the cut-off. */
export function meetsCutoff(pct: number | null, min: number | undefined): boolean {
  return min === undefined || pct === null || pct >= min;
}

export interface CutoffSplit {
  eligible: StudentRecord[];
  blocked: { student: StudentRecord; pct: number }[];
}

export function splitByCutoff(state: WorkspaceState, courseId: string, min: number | undefined): CutoffSplit {
  const out: CutoffSplit = { eligible: [], blocked: [] };
  for (const s of state.students.filter((x) => x.courseId === courseId)) {
    const pct = attendancePct(state, courseId, s.id);
    if (meetsCutoff(pct, min)) out.eligible.push(s);
    else out.blocked.push({ student: s, pct: pct as number });
  }
  return out;
}
