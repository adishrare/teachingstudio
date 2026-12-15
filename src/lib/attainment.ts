/**
 * CO, PO and PSO attainment (3.18.2) from the question-wise marks of every tagged component.
 *
 * Evidence comes from: Continuous Assessment responses, tagged tests, published assignments,
 * direct-entry internal rubrics, and the CO-tagged end-semester paper (external rubrics).
 * Linked rubrics add no evidence of their own: their source items are already counted through
 * their components, so each mark counts once with its own tags (RB-19).
 */
import { questionsFor } from "./assignment-targets";
import type { BloomLevel } from "./assessment-framework";
import type { AttainmentSettings, Course, CourseOutcome, ProgramOutcome, WorkspaceState } from "./store";
import { courseRubrics, getSettings, sectionKey, tabsForCourse } from "./rubrics";

export type Component = "ca" | "tests" | "assignments" | "rubrics" | "external";
export const INTERNAL_COMPONENTS: Exclude<Component, "external">[] = ["ca", "tests", "assignments", "rubrics"];
export const COMPONENT_LABEL: Record<Component, string> = {
  ca: "Continuous assessment",
  tests: "Tests",
  assignments: "Assignments",
  rubrics: "Rubric-assessed work",
  external: "End-semester exam",
};

export interface Evidence {
  component: Component;
  sourceId: string;
  /** The question or item the mark belongs to (unique within the course). */
  itemId: string;
  studentId: string;
  coId: string;
  bloomLevel?: BloomLevel;
  obtained: number;
  max: number;
}

export interface ComponentResult {
  students: number;
  attained: number;
  sharePct: number;
  level: 0 | 1 | 2 | 3;
}

export interface CoResult {
  co: CourseOutcome;
  components: Partial<Record<Component, ComponentResult>>;
  internal: number | null;
  external: number | null;
  direct: number | null;
  indirect: number | null;
  final: number | null;
  target: number;
  met: boolean | null;
}

export interface PoResult {
  po: ProgramOutcome;
  value: number | null;
  mappedCos: number;
}

export interface AttainmentReport {
  settings: AttainmentSettings;
  cos: CoResult[];
  pos: PoResult[];
  flags: string[];
  evidenceCount: number;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/** 3.18.2 step 2: level from the share of students attaining the CO. */
export function levelFromShare(sharePct: number, cuts: [number, number, number]): 0 | 1 | 2 | 3 {
  if (sharePct >= cuts[2]) return 3;
  if (sharePct >= cuts[1]) return 2;
  if (sharePct >= cuts[0]) return 1;
  return 0;
}

export function collectEvidence(state: WorkspaceState, course: Course): { evidence: Evidence[]; flags: string[] } {
  const evidence: Evidence[] = [];
  const flags: string[] = [];
  const studentIds = new Set(state.students.filter((s) => s.courseId === course.id).map((s) => s.id));
  const coIds = new Set(state.courseOutcomes.filter((c) => c.courseId === course.id).map((c) => c.id));

  // Continuous Assessment: every question of a session for each student who took part.
  for (const s of state.caSessions.filter((x) => x.courseId === course.id && x.state !== "cancelled")) {
    const takers = new Set<string>([
      ...state.caParticipants.filter((p) => p.sessionId === s.id).map((p) => p.studentId),
      ...state.caResponses.filter((r) => r.sessionId === s.id).map((r) => r.studentId),
    ]);
    for (const studentId of takers) {
      if (!studentIds.has(studentId)) continue;
      for (const qid of s.questionIds) {
        const q = state.questions.find((x) => x.id === qid);
        if (!q || !coIds.has(q.coId) || q.marks <= 0) continue;
        const resp = state.caResponses.find((r) => r.sessionId === s.id && r.questionId === qid && r.studentId === studentId);
        evidence.push({
          component: "ca",
          sourceId: s.id,
          itemId: `${s.id}:${qid}`,
          studentId,
          coId: q.coId,
          bloomLevel: q.bloomLevel,
          obtained: Math.max(0, resp?.marks ?? 0),
          max: q.marks,
        });
      }
    }
  }

  // Tests: question-wise marks of tagged tests only.
  for (const t of state.tests.filter((x) => x.courseId === course.id)) {
    const marks = state.testMarks.filter((m) => m.testId === t.id);
    if (marks.length === 0) continue;
    if (!t.tagged || t.items.length === 0) {
      flags.push(`${t.name} has only total marks, so it is not used for attainment. Enter question-wise marks to include it.`);
      continue;
    }
    const takers = new Set(marks.map((m) => m.studentId));
    for (const studentId of takers) {
      if (!studentIds.has(studentId)) continue;
      for (const it of t.items) {
        if (!coIds.has(it.coId) || it.marks <= 0) continue;
        const m = marks.find((x) => x.studentId === studentId && x.itemId === it.id);
        evidence.push({
          component: "tests",
          sourceId: t.id,
          itemId: `${t.id}:${it.id}`,
          studentId,
          coId: it.coId,
          bloomLevel: it.bloomLevel,
          obtained: m?.marksObtained ?? 0,
          max: it.marks,
        });
      }
    }
  }

  // Assignments: only once results are published; a missing submission counts 0.
  for (const a of state.assignments.filter((x) => x.courseId === course.id)) {
    if (a.state !== "results_published") {
      const anyAccepted = state.assignmentSubmissions.some(
        (s) => s.assignmentId === a.id && state.assignmentEvaluations.some((e) => e.submissionId === s.id && e.acceptedAt),
      );
      if (anyAccepted) flags.push(`${a.title}: results are not published yet, so its marks are not counted.`);
      continue;
    }
    for (const studentId of studentIds) {
      // Only the questions this student was given (selected students, k of n): others are not held against them.
      for (const q of questionsFor(a.id, studentId, a.questions, state.assignmentTargets)) {
        if (!coIds.has(q.coId) || q.marks <= 0) continue;
        const sub = state.assignmentSubmissions.find(
          (s) => s.assignmentId === a.id && s.questionId === q.id && s.studentId === studentId,
        );
        const ev = sub ? state.assignmentEvaluations.find((e) => e.submissionId === sub.id && e.acceptedAt) : undefined;
        evidence.push({
          component: "assignments",
          sourceId: a.id,
          itemId: `${a.id}:${q.id}`,
          studentId,
          coId: q.coId,
          bloomLevel: q.bloomLevel,
          obtained: ev?.marks ?? 0,
          max: q.marks,
        });
      }
    }
  }

  // Rubrics: direct-entry internal rubrics use their own tags; external rubrics use the tagged paper.
  for (const r of courseRubrics(state, course.id)) {
    const marks = state.rubricMarks.filter((m) => m.rubricId === r.id && studentIds.has(m.studentId));
    if (r.kind === "internal" && r.source === "direct") {
      if (marks.length === 0) continue;
      if (!r.coId || !coIds.has(r.coId)) {
        flags.push(`Rubric "${r.name}" has no CO, so its marks are not used for attainment.`);
        continue;
      }
      for (const m of marks.filter((x) => x.itemId === "total")) {
        evidence.push({
          component: "rubrics",
          sourceId: r.id,
          itemId: r.id,
          studentId: m.studentId,
          coId: r.coId,
          bloomLevel: r.bloomLevel,
          obtained: m.marks,
          max: r.fullMarks,
        });
      }
    } else if (r.kind === "external") {
      if (marks.length === 0) continue;
      const byStudent = new Map<string, typeof marks>();
      for (const m of marks) byStudent.set(m.studentId, [...(byStudent.get(m.studentId) ?? []), m]);
      let totalsOnly = 0;
      for (const [studentId, ms] of byStudent) {
        const itemMarks = ms.filter((m) => m.itemId !== "total");
        if (r.examItems.length === 0 || itemMarks.length === 0) {
          totalsOnly++;
          continue;
        }
        for (const it of r.examItems) {
          if (!coIds.has(it.coId) || it.marks <= 0) continue;
          const m = itemMarks.find((x) => x.itemId === it.id);
          evidence.push({
            component: "external",
            sourceId: r.id,
            itemId: `${r.id}:${it.id}`,
            studentId,
            coId: it.coId,
            bloomLevel: it.bloomLevel,
            obtained: m?.marks ?? 0,
            max: it.marks,
          });
        }
      }
      if (totalsOnly > 0) {
        flags.push(
          `"${r.name}": ${totalsOnly} student${totalsOnly === 1 ? " has" : "s have"} only a total mark, so ${
            totalsOnly === 1 ? "it is" : "they are"
          } not used for CO attainment. Upload question-wise marks to include them.`,
        );
      }
    }
  }

  return { evidence, flags };
}

/** Per student, per CO, within one component: obtained ÷ max × 100. */
function componentResult(ev: Evidence[], thresholdPct: number, cuts: [number, number, number]): ComponentResult | undefined {
  const per = new Map<string, { o: number; m: number }>();
  for (const e of ev) {
    const cur = per.get(e.studentId) ?? { o: 0, m: 0 };
    cur.o += e.obtained;
    cur.m += e.max;
    per.set(e.studentId, cur);
  }
  const scored = [...per.values()].filter((x) => x.m > 0);
  if (scored.length === 0) return undefined;
  const attained = scored.filter((x) => (x.o / x.m) * 100 >= thresholdPct - 1e-9).length;
  const sharePct = r2((attained / scored.length) * 100);
  return { students: scored.length, attained, sharePct, level: levelFromShare(sharePct, cuts) };
}

export function computeAttainment(state: WorkspaceState, course: Course): AttainmentReport {
  const settings = getSettings(state, course);
  const { evidence, flags } = collectEvidence(state, course);
  const cos = state.courseOutcomes.filter((c) => c.courseId === course.id);

  // Internal and external full marks across the course's tabs (3.18.2 step 3).
  let intFull = 0;
  let extFull = 0;
  for (const tab of tabsForCourse(course)) {
    intFull += settings.sectionFullMarks[sectionKey(tab, "internal")] ?? 0;
    extFull += settings.sectionFullMarks[sectionKey(tab, "external")] ?? 0;
  }

  const d = Math.min(100, Math.max(0, settings.directWeightPct)) / 100;
  let missingIndirect = 0;
  let missingExternal = 0;

  const coResults: CoResult[] = cos.map((co) => {
    const components: Partial<Record<Component, ComponentResult>> = {};
    for (const c of [...INTERNAL_COMPONENTS, "external" as const]) {
      const res = componentResult(
        evidence.filter((e) => e.coId === co.id && e.component === c),
        settings.thresholdPct,
        settings.levelCutsPct,
      );
      if (res) components[c] = res;
    }
    // Internal: weighted mean of the components that assessed this CO (weights renormalised).
    let wSum = 0;
    let wl = 0;
    for (const c of INTERNAL_COMPONENTS) {
      const res = components[c];
      const w = settings.weights[c] ?? 0;
      if (res && w > 0) {
        wSum += w;
        wl += w * res.level;
      }
    }
    const internal = wSum > 0 ? r2(wl / wSum) : null;
    const external = components.external ? components.external.level : null;

    let direct: number | null = null;
    if (internal !== null && external !== null && intFull + extFull > 0) {
      direct = r2((internal * intFull + external * extFull) / (intFull + extFull));
    } else if (internal !== null) {
      direct = internal;
      if (extFull > 0) missingExternal++;
    } else if (external !== null) {
      direct = external;
    }

    const rating = settings.exitSurvey.ratings[co.id];
    const indirect = typeof rating === "number" && rating >= 1 && rating <= 3 ? r2(rating) : null;
    let final: number | null = null;
    if (direct !== null) {
      if (indirect !== null) final = r2(d * direct + (1 - d) * indirect);
      else {
        final = direct;
        missingIndirect++;
      }
    }
    return {
      co,
      components,
      internal,
      external,
      direct,
      indirect,
      final,
      target: co.targetLevel ?? 2,
      met: final === null ? null : final >= (co.targetLevel ?? 2),
    };
  });

  if (missingExternal > 0) {
    flags.push("End-semester marks are not in yet, so direct attainment uses internal assessment only.");
  }
  if (missingIndirect > 0) {
    flags.push("Course exit survey ratings are missing for some COs, so their final attainment is direct attainment only.");
  }
  const noData = coResults.filter((c) => c.final === null).map((c) => c.co.code);
  if (noData.length > 0) flags.push(`No assessed marks yet for ${noData.join(", ")}.`);

  // 3.18.2 step 5: PO/PSO = Σ(CO attainment × strength) ÷ Σ strength over mapped COs.
  const pos = state.programOutcomes
    .filter((p) => p.courseId === course.id)
    .sort((a, b) => (a.kind === b.kind ? a.sortOrder - b.sortOrder : a.kind === "PO" ? -1 : 1));
  const poResults: PoResult[] = pos.map((po) => {
    const maps = state.coPoMappings.filter((m) => m.courseId === course.id && m.poId === po.id);
    let num = 0;
    let den = 0;
    for (const m of maps) {
      const c = coResults.find((x) => x.co.id === m.coId);
      if (c && c.final !== null) {
        num += c.final * m.strength;
        den += m.strength;
      }
    }
    return { po, value: den > 0 ? r2(num / den) : null, mappedCos: maps.length };
  });

  return { settings, cos: coResults, pos: poResults, flags, evidenceCount: evidence.length };
}

/** Course articulation matrix row means: mean strength of the COs mapped to each PO (GA-1). */
export function articulationMeans(state: WorkspaceState, courseId: string): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const po of state.programOutcomes.filter((p) => p.courseId === courseId)) {
    const ms = state.coPoMappings.filter((m) => m.courseId === courseId && m.poId === po.id);
    out[po.id] = ms.length ? r2(ms.reduce((n, m) => n + m.strength, 0) / ms.length) : null;
  }
  return out;
}
