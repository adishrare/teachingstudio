// Section 3.13 Assessment Framework (shared module)
// Defines tags, rules, and calculations shared by every assessment feature (3.11, 3.14-3.18, 3.20).

export type BloomLevel = 1 | 2 | 3 | 4 | 5 | 6;
export type CognitiveBand = "LOCQ" | "IOCQ" | "HOCQ";
export type AssessmentComponent = "continuous_assessment" | "test" | "assignment" | "rubric";
export type QuestionType = "mcq" | "numerical" | "short" | "long" | "design";
export type DifficultyLevel = "easy" | "moderate" | "difficult";

export interface BloomMeta {
  level: BloomLevel;
  name: string;
  band: CognitiveBand;
  description: string;
}

export const BLOOM_LEVELS: Record<BloomLevel, BloomMeta> = {
  1: { level: 1, name: "Remember", band: "LOCQ", description: "Recall facts, terms, laws, definitions" },
  2: { level: 2, name: "Understand", band: "LOCQ", description: "Explain meaning; interpret; describe in own words" },
  3: { level: 3, name: "Apply", band: "IOCQ", description: "Use a known method or law in a new case" },
  4: { level: 4, name: "Analyse", band: "IOCQ", description: "Break a problem into parts; compare; find causes" },
  5: { level: 5, name: "Evaluate", band: "HOCQ", description: "Judge between alternatives against criteria; justify a choice" },
  6: { level: 6, name: "Create", band: "HOCQ", description: "Design, formulate or develop something new" },
};

// 3.13.3 Default verb bank (editable by the department admin)
export const DEFAULT_VERB_BANK: Record<BloomLevel, string[]> = {
  1: ["define", "state", "list", "name", "recall", "identify", "label"],
  2: ["explain", "describe", "interpret", "classify", "summarise", "distinguish", "illustrate"],
  3: ["calculate", "solve", "determine", "apply", "compute", "use", "sketch"],
  4: ["analyse", "compare", "differentiate", "examine", "derive", "infer", "investigate"],
  5: ["justify", "assess", "evaluate", "select", "recommend", "critique", "defend"],
  6: ["design", "develop", "formulate", "propose", "construct", "plan", "synthesise"],
};

// 3.13.5 Bloom's levels allowed by component
export const ALLOWED_BL_BY_COMPONENT: Record<AssessmentComponent, BloomLevel[]> = {
  continuous_assessment: [1, 2, 3, 4],
  test: [1, 2, 3, 4, 5],
  assignment: [1, 2, 3, 4, 5, 6], // BL1-2 allowed but not counted toward HOCQ
  rubric: [3, 4, 5, 6],
};

export interface BandNorm {
  yearOfStudy: number;
  locq: [number, number];
  iocq: [number, number];
  hocq: [number, number];
}

// 3.13.6 Band norms by year of study (department default, editable)
export const DEFAULT_BAND_NORMS: Record<number, BandNorm> = {
  1: { yearOfStudy: 1, locq: [35, 40], iocq: [45, 55], hocq: [5, 15] },
  2: { yearOfStudy: 2, locq: [30, 35], iocq: [50, 55], hocq: [10, 20] },
  3: { yearOfStudy: 3, locq: [25, 30], iocq: [45, 50], hocq: [20, 25] },
  4: { yearOfStudy: 4, locq: [20, 25], iocq: [45, 50], hocq: [25, 30] },
  5: { yearOfStudy: 5, locq: [20, 25], iocq: [45, 50], hocq: [25, 30] },
};

/**
 * The verb bank and band norms in force: the department's own where it has set them (3.23, IA-5), otherwise the defaults.
 * These objects are changed in place by applyDepartmentFramework, so every screen that reads them sees the department's values.
 */
export const VERB_BANK: Record<BloomLevel, string[]> = JSON.parse(JSON.stringify(DEFAULT_VERB_BANK));
export const BAND_NORMS: Record<number, BandNorm> = JSON.parse(JSON.stringify(DEFAULT_BAND_NORMS));

const pair = (v: unknown): [number, number] | null => (Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === "number" && n >= 0 && n <= 100) && v[0] <= v[1] ? [v[0], v[1]] : null);

/** Sets the verb bank and band norms from the department's settings; anything missing or malformed keeps the default. */
export function applyDepartmentFramework(f: { verbBank?: unknown; bandNorms?: unknown } | null): void {
  for (const l of [1, 2, 3, 4, 5, 6] as BloomLevel[]) {
    const v = (f?.verbBank as Record<string, unknown> | null | undefined)?.[String(l)];
    const ok = Array.isArray(v) && v.length >= 3 && v.every((x) => typeof x === "string" && /^[a-z][a-z -]{1,29}$/.test(x));
    VERB_BANK[l] = ok ? (v as string[]).slice() : DEFAULT_VERB_BANK[l].slice();
  }
  for (const y of [1, 2, 3, 4, 5]) {
    const n = (f?.bandNorms as Record<string, Record<string, unknown>> | null | undefined)?.[String(y)];
    const locq = pair(n?.locq), iocq = pair(n?.iocq), hocq = pair(n?.hocq);
    BAND_NORMS[y] = locq && iocq && hocq ? { yearOfStudy: y, locq, iocq, hocq } : { ...DEFAULT_BAND_NORMS[y]! };
  }
}

// 3.13.1 Band is always derived from Bloom's level, never entered manually
export function deriveBand(bloomLevel: BloomLevel): CognitiveBand {
  if (bloomLevel <= 2) return "LOCQ";
  if (bloomLevel <= 4) return "IOCQ";
  return "HOCQ";
}

export function deriveYearOfStudy(semesterNumber: number): number {
  return Math.min(5, Math.max(1, Math.ceil(semesterNumber / 2)));
}

export interface AssessableItemInput {
  id?: string;
  coId: string;
  coMaxBloomLevel: BloomLevel;
  bloomLevel: BloomLevel;
  verb: string;
  verbReason?: string;
  marks: number;
  component: AssessmentComponent;
  questionType: QuestionType;
  hasScenarioOrData?: boolean;
  hasMarkingScheme?: boolean;
}

export interface ValidationIssue {
  ruleId: "AF-1" | "AF-2" | "AF-3" | "AF-4" | "AF-8" | "AF-COMPONENT";
  severity: "error" | "warning";
  message: string;
}

/**
 * Validates a single assessable item against Section 3.13.4 & 3.13.5 rules.
 */
export function validateAssessableItem(
  item: AssessableItemInput,
  verbBank: Record<BloomLevel, string[]> = VERB_BANK
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  // AF-1: Exactly one CO per item
  if (!item.coId || item.coId.trim() === "") {
    issues.push({
      ruleId: "AF-1",
      severity: "error",
      message: "Each item must be mapped to exactly one Course Outcome (CO).",
    });
  }

  // 3.13.5: Component Bloom's level allowance
  const allowedLevels = ALLOWED_BL_BY_COMPONENT[item.component];
  if (!allowedLevels.includes(item.bloomLevel)) {
    issues.push({
      ruleId: "AF-COMPONENT",
      severity: "error",
      message: `BL${item.bloomLevel} is not allowed for ${item.component.replace("_", " ")}. Allowed: ${allowedLevels.map((l) => `BL${l}`).join(", ")}.`,
    });
  }

  // AF-3: Item's BL must not exceed its CO's BL (Blocked on save)
  if (item.bloomLevel > item.coMaxBloomLevel) {
    issues.push({
      ruleId: "AF-3",
      severity: "error",
      message: `Item Bloom's level (BL${item.bloomLevel}) exceeds the mapped CO's level (BL${item.coMaxBloomLevel}).`,
    });
  }

  // AF-2: Verb belongs to the tagged BL (Warning; save allowed with a one-line reason)
  const normalizedVerb = item.verb.trim().toLowerCase();
  const expectedVerbs = verbBank[item.bloomLevel] ?? [];
  if (normalizedVerb && !expectedVerbs.includes(normalizedVerb) && !item.verbReason?.trim()) {
    issues.push({
      ruleId: "AF-2",
      severity: "warning",
      message: `Verb "${item.verb}" is not in the BL${item.bloomLevel} verb bank. Add a one-line reason to proceed.`,
    });
  }

  // AF-8: BL4-BL6 include scenario/data/constraint; HOCQ (BL5-BL6) carry marking scheme/rubric
  if (item.bloomLevel >= 4 && item.hasScenarioOrData === false) {
    issues.push({
      ruleId: "AF-8",
      severity: "warning",
      message: `BL${item.bloomLevel} items should include a scenario, dataset, or constraint.`,
    });
  }
  if (item.bloomLevel >= 5 && item.hasMarkingScheme === false) {
    issues.push({
      ruleId: "AF-8",
      severity: "warning",
      message: `HOCQ items (BL${item.bloomLevel}) should carry a marking scheme or rubric.`,
    });
  }

  return issues;
}

export interface BlueprintSummary {
  totalMarks: number;
  byBand: Record<CognitiveBand, { marks: number; pct: number }>;
  byCo: Record<string, { marks: number; LOCQ: number; IOCQ: number; HOCQ: number }>;
  locqExceedsCap: boolean;
}

/**
 * Computes the live blueprint (marks by CO x band) and checks AF-4 (LOCQ <= 40% cap).
 */
export function computeBlueprint(
  items: Pick<AssessableItemInput, "coId" | "bloomLevel" | "marks" | "component">[]
): BlueprintSummary {
  const byBandMarks: Record<CognitiveBand, number> = { LOCQ: 0, IOCQ: 0, HOCQ: 0 };
  const byCo: Record<string, { marks: number; LOCQ: number; IOCQ: number; HOCQ: number }> = {};
  let totalMarks = 0;

  for (const item of items) {
    const band = deriveBand(item.bloomLevel);
    const marks = Math.max(0, item.marks);
    totalMarks += marks;
    byBandMarks[band] += marks;

    if (!byCo[item.coId]) {
      byCo[item.coId] = { marks: 0, LOCQ: 0, IOCQ: 0, HOCQ: 0 };
    }
    const coEntry = byCo[item.coId]!;
    coEntry.marks += marks;
    coEntry[band] += marks;
  }

  const pct = (m: number) => (totalMarks > 0 ? Math.round((m / totalMarks) * 1000) / 10 : 0);
  const locqPct = pct(byBandMarks.LOCQ);
  const isSingleCA = items.length > 0 && items.every((i) => i.component === "continuous_assessment");

  return {
    totalMarks,
    byBand: {
      LOCQ: { marks: byBandMarks.LOCQ, pct: locqPct },
      IOCQ: { marks: byBandMarks.IOCQ, pct: pct(byBandMarks.IOCQ) },
      HOCQ: { marks: byBandMarks.HOCQ, pct: pct(byBandMarks.HOCQ) },
    },
    byCo,
    // AF-4: LOCQ capped at 40% on publish for tests, papers, assignments (not applied to single CA session)
    locqExceedsCap: !isSingleCA && totalMarks > 0 && locqPct > 40,
  };
}
