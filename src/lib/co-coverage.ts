/**
 * How the COs reach the POs through what is taught: a topic or lab experiment is mapped to COs, and the
 * course articulation matrix maps each CO to POs and PSOs. Theory topics and lab experiments are read the
 * same way, so an experiment shows the outcomes it serves and every CO shows what teaches it.
 */
import type { CourseOutcome, ProgramOutcome, SyllabusTopic, WorkspaceState } from "./store";

export interface PoLink {
  id: string;
  code: string;
  /** The strongest mapping (1 slight, 2 moderate, 3 substantial) among the topic's COs. */
  strength: 1 | 2 | 3;
  /** The COs through which it is reached, with their strengths: "CO1 (3)". */
  via: string[];
}

/** The POs and PSOs a set of COs reaches, strongest mapping first within the course's PO order. */
export function posForCos(state: WorkspaceState, courseId: string, coIds: string[]): PoLink[] {
  const pos = state.programOutcomes.filter((p) => p.courseId === courseId).sort((a, b) => a.sortOrder - b.sortOrder);
  const cos = new Map(state.courseOutcomes.filter((c) => c.courseId === courseId).map((c) => [c.id, c] as const));
  const out: PoLink[] = [];
  for (const po of pos) {
    const maps = state.coPoMappings.filter((m) => m.courseId === courseId && m.poId === po.id && coIds.includes(m.coId));
    if (!maps.length) continue;
    out.push({
      id: po.id,
      code: po.code,
      strength: Math.max(...maps.map((m) => m.strength)) as 1 | 2 | 3,
      via: maps.map((m) => `${cos.get(m.coId)?.code ?? "CO"} (${m.strength})`),
    });
  }
  return out;
}

export interface CoCoverage {
  co: CourseOutcome;
  theory: SyllabusTopic[];
  lab: SyllabusTopic[];
  pos: ProgramOutcome[];
}

/** For every CO: the theory topics and lab experiments mapped to it, and the POs it is mapped to. */
export function coCoverage(state: WorkspaceState, courseId: string): CoCoverage[] {
  const topics = state.topics.filter((t) => t.courseId === courseId).sort((a, b) => a.sortOrder - b.sortOrder);
  const pos = state.programOutcomes.filter((p) => p.courseId === courseId);
  return state.courseOutcomes
    .filter((c) => c.courseId === courseId)
    .map((co) => ({
      co,
      theory: topics.filter((t) => t.kind !== "lab" && t.coIds.includes(co.id)),
      lab: topics.filter((t) => t.kind === "lab" && t.coIds.includes(co.id)),
      pos: pos.filter((p) => state.coPoMappings.some((m) => m.courseId === courseId && m.coId === co.id && m.poId === p.id)),
    }));
}

/** COs that no topic and no lab experiment is mapped to: outcomes the course never says it teaches. */
export const untaughtCos = (state: WorkspaceState, courseId: string): CourseOutcome[] =>
  coCoverage(state, courseId)
    .filter((c) => c.theory.length === 0 && c.lab.length === 0)
    .map((c) => c.co);

/** COs of a course that has a lab syllabus but no experiment for them (a hint, not an error). */
export function cosWithoutExperiment(state: WorkspaceState, courseId: string): CourseOutcome[] {
  const cov = coCoverage(state, courseId);
  return cov.some((c) => c.lab.length > 0) ? cov.filter((c) => c.lab.length === 0).map((c) => c.co) : [];
}
