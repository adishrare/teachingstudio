/**
 * Why a course outcome is lagging, and who to help first. Plain arithmetic on the marks the app already
 * has (no model): every figure can be checked by hand.
 *
 *  1. Shortfall: how many more students must reach the threshold for the CO to reach the level it is
 *     mapped at in the articulation matrix.
 *  2. Component: which kind of assessment pulls the CO down most (weight × shortfall in its share).
 *  3. Thinking level: success by Bloom level; recall fine but application weak.
 *  4. Questions: difficulty and discrimination (top 27% against bottom 27%), telling a concept gap from
 *     a poor question.
 *  5. Students: five bands from the score on the CO, and who is close behind or far below.
 *  6. Trend: slope of the class mean over the assessments in time.
 *  7. Attendance: link between attendance and the score (only when strong).
 *
 * Teacher-only: it names students. Nothing here is sent to an AI or shown to students.
 */
import { COMPONENT_LABEL, INTERNAL_COMPONENTS, collectEvidence, computeAttainment, type AttainmentReport, type Component, type Evidence } from "./attainment";
import type { Course, WorkspaceState } from "./store";

export type Band = "weak" | "average" | "strong" | "stronger" | "strongest";
export const BANDS: Band[] = ["weak", "average", "strong", "stronger", "strongest"];
export const BAND_LABEL: Record<Band, string> = { weak: "Weak", average: "Average", strong: "Strong", stronger: "Stronger", strongest: "Strongest" };

/** Within this many marks below the threshold a student is "close behind". */
export const CLOSE_MARGIN = 10;

/**
 * Bands are set against the threshold T a student must reach to attain a CO (60% by default):
 * weak below T-20, average from T-20 up to T, strong from T, stronger from T+15, strongest from T+30.
 */
export function bandOf(pct: number, threshold: number): Band {
  if (pct >= threshold + 30) return "strongest";
  if (pct >= threshold + 15) return "stronger";
  if (pct >= threshold) return "strong";
  if (pct >= threshold - 20) return "average";
  return "weak";
}

export interface StudentPicture {
  studentId: string;
  name: string;
  pct: number;
  band: Band;
  /** Below the threshold by at most CLOSE_MARGIN. */
  close: boolean;
  /** Below the threshold by more than CLOSE_MARGIN. */
  far: boolean;
}

export interface Remedy {
  id: string;
  kind: "near" | "far" | "class";
  title: string;
  detail: string;
  studentIds?: string[];
}

export interface ItemFinding {
  itemId: string;
  label: string;
  component: Component;
  /** Mean of obtained ÷ max, 0 to 1. */
  difficulty: number;
  /** Top 27% minus bottom 27%, null under 10 students. */
  discrimination: number | null;
  verdict: "concept" | "question" | null;
}

export interface CoDiagnosis {
  coId: string;
  code: string;
  level: number | null;
  required: number;
  lagging: boolean;
  students: number;
  attained: number;
  sharePct: number;
  neededSharePct: number;
  /** More students who must reach the threshold; 0 when the share is already enough. */
  studentsNeeded: number;
  pictures: StudentPicture[];
  bands: Record<Band, number>;
  components: { component: Component; sharePct: number; contribution: number }[];
  bloom: { level: number; pct: number }[];
  higherOrderGap: boolean;
  items: ItemFinding[];
  trend: { points: { label: string; pct: number }[]; slope: number | null; direction: "improving" | "flat" | "declining" | null };
  attendance: { r: number | null; flagged: boolean };
  remedies: Remedy[];
}

export interface PoFocus {
  poId: string;
  code: string;
  value: number | null;
  required: number;
  lagging: boolean;
  laggingCos: string[];
  /** Students close behind in the lagging COs mapped to this PO, most COs first. */
  priority: { studentId: string; name: string; count: number; cos: string[] }[];
}

export interface Diagnosis {
  report: AttainmentReport;
  cos: CoDiagnosis[];
  pos: PoFocus[];
  /** Overall picture: each student's score over all assessed COs. */
  overall: { pictures: StudentPicture[]; bands: Record<Band, number> };
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export function pearson(xs: number[], ys: number[]): number | null {
  if (xs.length < 10 || xs.length !== ys.length) return null;
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < xs.length; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
    syy += (ys[i]! - my) ** 2;
  }
  if (sxx === 0 || syy === 0) return null;
  return r2(sxy / Math.sqrt(sxx * syy));
}

/** Least-squares slope of y over 0, 1, 2 …; null under 3 points. */
export function slope(ys: number[]): number | null {
  if (ys.length < 3) return null;
  const xs = ys.map((_, i) => i);
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < ys.length; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
  }
  return r2(sxy / sxx);
}

const emptyBands = (): Record<Band, number> => ({ weak: 0, average: 0, strong: 0, stronger: 0, strongest: 0 });

function pictures(per: Map<string, { o: number; m: number }>, names: Map<string, string>, threshold: number): StudentPicture[] {
  const out: StudentPicture[] = [];
  for (const [studentId, v] of per) {
    if (v.m <= 0) continue;
    const pct = r2((v.o / v.m) * 100);
    out.push({
      studentId,
      name: names.get(studentId) ?? "Student",
      pct,
      band: bandOf(pct, threshold),
      close: pct < threshold && pct >= threshold - CLOSE_MARGIN,
      far: pct < threshold - CLOSE_MARGIN,
    });
  }
  return out.sort((a, b) => a.pct - b.pct);
}

function sourceInfo(state: WorkspaceState, e: Evidence): { label: string; date: string } {
  if (e.component === "ca") {
    const s = state.caSessions.find((x) => x.id === e.sourceId);
    const q = state.questions.find((x) => e.itemId.endsWith(`:${x.id}`));
    return { label: `${s?.title ?? "Quiz"}${q ? `: ${q.text.slice(0, 60)}` : ""}`, date: s?.date ?? "" };
  }
  if (e.component === "tests") {
    const t = state.tests.find((x) => x.id === e.sourceId);
    const it = t?.items.find((x) => e.itemId.endsWith(`:${x.id}`));
    return { label: `${t?.name ?? "Test"}${it ? ` ${it.label}` : ""}`, date: t?.date ?? "" };
  }
  if (e.component === "assignments") {
    const a = state.assignments.find((x) => x.id === e.sourceId);
    const q = a?.questions.find((x) => e.itemId.endsWith(`:${x.id}`));
    return { label: `${a?.title ?? "Assignment"}${q ? `: ${q.prompt.slice(0, 60)}` : ""}`, date: (a?.dueAt ?? "").slice(0, 10) };
  }
  return { label: COMPONENT_LABEL[e.component], date: "" };
}

const COMPONENT_ADVICE: Partial<Record<Component, string>> = {
  ca: "Repeat a short live quiz on this outcome and discuss the answers in class.",
  tests: "Go through the questions students lost marks on, then re-test them briefly.",
  assignments: "Give a remedial assignment on this outcome, and follow up on missed submissions.",
  rubrics: "Review the rubric criteria linked to this outcome with the students who scored lowest.",
};

export function diagnose(state: WorkspaceState, course: Course): Diagnosis {
  const report = computeAttainment(state, course);
  const { evidence } = collectEvidence(state, course);
  const T = report.settings.thresholdPct;
  const cuts = report.settings.levelCutsPct;
  const names = new Map(state.students.filter((s) => s.courseId === course.id).map((s) => [s.id, s.name]));
  const mappings = state.coPoMappings.filter((m) => m.courseId === course.id);

  // Attendance per student, 0 to 100.
  const sessions = state.attendanceSessions.filter((s) => s.courseId === course.id && !s.labGroupLabel);
  const sessionIds = new Set(sessions.map((s) => s.id));
  const attendance = new Map<string, number>();
  if (sessions.length > 0) {
    for (const id of names.keys()) {
      const mine = state.attendanceEntries.filter((e) => e.studentId === id && sessionIds.has(e.sessionId));
      if (mine.length > 0) attendance.set(id, (mine.filter((e) => e.present).length / mine.length) * 100);
    }
  }

  const cos: CoDiagnosis[] = report.cos.map((res) => {
    const coId = res.co.id;
    const ev = evidence.filter((e) => e.coId === coId);
    const strengths = mappings.filter((m) => m.coId === coId).map((m) => m.strength);
    const required = strengths.length ? Math.max(...strengths) : res.target;
    const level = res.final;
    const lagging = level !== null && level < required;

    const per = new Map<string, { o: number; m: number }>();
    for (const e of ev) {
      const c = per.get(e.studentId) ?? { o: 0, m: 0 };
      c.o += e.obtained;
      c.m += e.max;
      per.set(e.studentId, c);
    }
    const pics = pictures(per, names, T);
    const bands = emptyBands();
    for (const p of pics) bands[p.band]++;
    const N = pics.length;
    const attained = pics.filter((p) => p.pct >= T - 1e-9).length;
    const neededShare = cuts[Math.min(3, Math.max(1, Math.ceil(required))) - 1]!;
    const studentsNeeded = Math.max(0, Math.ceil((neededShare / 100) * N - 1e-9) - attained);

    // 2. components
    const present = INTERNAL_COMPONENTS.filter((c) => res.components[c]);
    const wsum = present.reduce((t, c) => t + report.settings.weights[c], 0) || 1;
    const components = present
      .map((c) => {
        const share = res.components[c]!.sharePct;
        return { component: c, sharePct: share, contribution: r2((report.settings.weights[c] / wsum) * Math.max(0, neededShare - share)) };
      })
      .sort((a, b) => b.contribution - a.contribution);

    // 3. Bloom levels
    const byBloom = new Map<number, { o: number; m: number }>();
    for (const e of ev) {
      if (!e.bloomLevel) continue;
      const c = byBloom.get(e.bloomLevel) ?? { o: 0, m: 0 };
      c.o += e.obtained;
      c.m += e.max;
      byBloom.set(e.bloomLevel, c);
    }
    const bloom = [...byBloom].filter(([, v]) => v.m > 0).map(([level, v]) => ({ level, pct: r2((v.o / v.m) * 100) })).sort((a, b) => a.level - b.level);
    const low = bloom.filter((b) => b.level <= 2);
    const high = bloom.filter((b) => b.level >= 3);
    const higherOrderGap = low.length > 0 && high.length > 0 && mean(low.map((b) => b.pct)) - mean(high.map((b) => b.pct)) >= 15;

    // 4. questions
    const rank = [...pics].sort((a, b) => b.pct - a.pct);
    const k = Math.max(1, Math.ceil(rank.length * 0.27));
    const top = new Set(rank.slice(0, k).map((p) => p.studentId));
    const bottom = new Set(rank.slice(-k).map((p) => p.studentId));
    const byItem = new Map<string, Evidence[]>();
    for (const e of ev) if (e.component !== "rubrics" && e.max > 0) byItem.set(e.itemId, [...(byItem.get(e.itemId) ?? []), e]);
    const items: ItemFinding[] = [];
    for (const [itemId, list] of byItem) {
      if (list.length < 3) continue;
      const difficulty = mean(list.map((e) => e.obtained / e.max));
      let discrimination: number | null = null;
      if (N >= 10) {
        const t = list.filter((e) => top.has(e.studentId)).map((e) => e.obtained / e.max);
        const b = list.filter((e) => bottom.has(e.studentId)).map((e) => e.obtained / e.max);
        if (t.length && b.length) discrimination = r2(mean(t) - mean(b));
      }
      const verdict: ItemFinding["verdict"] = difficulty < 0.4 ? (discrimination !== null && discrimination >= 0.3 ? "concept" : discrimination !== null && discrimination < 0.2 ? "question" : null) : null;
      items.push({ itemId, label: sourceInfo(state, list[0]!).label, component: list[0]!.component, difficulty: r2(difficulty), discrimination, verdict });
    }
    items.sort((a, b) => a.difficulty - b.difficulty);

    // 6. trend
    const bySource = new Map<string, { date: string; label: string; o: number; m: number }>();
    for (const e of ev) {
      if (e.component === "rubrics" || e.component === "external") continue;
      const info = sourceInfo(state, e);
      if (!info.date) continue;
      const c = bySource.get(e.sourceId) ?? { date: info.date, label: info.label.split(":")[0]!.split(" Q")[0]!, o: 0, m: 0 };
      c.o += e.obtained;
      c.m += e.max;
      bySource.set(e.sourceId, c);
    }
    const points = [...bySource.values()].filter((p) => p.m > 0).sort((a, b) => a.date.localeCompare(b.date)).map((p) => ({ label: p.label, pct: r2((p.o / p.m) * 100) }));
    const sl = slope(points.map((p) => p.pct));
    const direction = sl === null ? null : sl <= -2 ? "declining" : sl >= 2 ? "improving" : "flat";

    // 7. attendance
    const both = pics.filter((p) => attendance.has(p.studentId));
    const r = pearson(both.map((p) => attendance.get(p.studentId)!), both.map((p) => p.pct));
    const attendanceFinding = { r, flagged: r !== null && r >= 0.4 };

    // Remedies
    const close = pics.filter((p) => p.close);
    const far = pics.filter((p) => p.far);
    const remedies: Remedy[] = [];
    if (lagging) {
      if (close.length > 0)
        remedies.push({
          id: "near",
          kind: "near",
          title: `${close.length} ${close.length === 1 ? "student is" : "students are"} within ${CLOSE_MARGIN} marks of ${T}% in ${res.co.code}`,
          detail: `Send them a short practice set on ${res.co.code} (a remedial assignment) and check again in the next quiz. ${
            studentsNeeded > 0 ? `Lifting ${Math.min(close.length, studentsNeeded)} of them covers ${Math.min(close.length, studentsNeeded)} of the ${studentsNeeded} more students needed.` : ""
          }`.trim(),
          studentIds: close.map((p) => p.studentId),
        });
      if (far.length > 0)
        remedies.push({
          id: "far",
          kind: "far",
          title: `${far.length} ${far.length === 1 ? "student is" : "students are"} far below ${T}% in ${res.co.code}`,
          detail: "Arrange a catch-up class or one-to-one help, and find which earlier topic they are missing before repeating this one.",
          studentIds: far.map((p) => p.studentId),
        });
      const main = components[0];
      if (main && main.contribution > 0)
        remedies.push({
          id: "component",
          kind: "class",
          title: `${COMPONENT_LABEL[main.component]} pulls ${res.co.code} down most: only ${main.sharePct}% reached ${T}%`,
          detail: COMPONENT_ADVICE[main.component] ?? "",
        });
      if (higherOrderGap)
        remedies.push({
          id: "bloom",
          kind: "class",
          title: `Students recall well but struggle to apply in ${res.co.code}`,
          detail: `They score ${r2(mean(low.map((b) => b.pct)))}% on remember and understand questions but ${r2(mean(high.map((b) => b.pct)))}% on apply and above. Add worked examples and application problems.`,
        });
      const concept = items.filter((i) => i.verdict === "concept").slice(0, 4);
      if (concept.length)
        remedies.push({
          id: "concept",
          kind: "class",
          title: "Concept gap: hard for most, and strong students did much better",
          detail: `Re-teach what these questions test: ${concept.map((i) => i.label).join("; ")}.`,
        });
      const poor = items.filter((i) => i.verdict === "question").slice(0, 4);
      if (poor.length)
        remedies.push({
          id: "question",
          kind: "class",
          title: "Hard for everyone, strong or weak: check the question itself",
          detail: `Look for errors or unclear wording in: ${poor.map((i) => i.label).join("; ")}.`,
        });
      if (direction === "declining")
        remedies.push({ id: "trend", kind: "class", title: `${res.co.code} scores fall from one assessment to the next`, detail: "Revisit the pace and the prerequisites before the next assessment." });
      if (attendanceFinding.flagged)
        remedies.push({ id: "attendance", kind: "class", title: `Lower attendance goes with lower scores in ${res.co.code} (link ${attendanceFinding.r})`, detail: "Follow up with students who missed classes on this outcome." });
    }

    return {
      coId,
      code: res.co.code,
      level,
      required,
      lagging,
      students: N,
      attained,
      sharePct: N ? r2((attained / N) * 100) : 0,
      neededSharePct: neededShare,
      studentsNeeded,
      pictures: pics,
      bands,
      components,
      bloom,
      higherOrderGap,
      items,
      trend: { points, slope: sl, direction },
      attendance: attendanceFinding,
      remedies,
    };
  });

  // POs: which are below the strength they are mapped at, and who to lift first.
  const pos: PoFocus[] = report.pos.map((p) => {
    const mapped = mappings.filter((m) => m.poId === p.po.id);
    const required = mapped.length ? Math.max(...mapped.map((m) => m.strength)) : 0;
    const laggingCos = cos.filter((c) => c.lagging && mapped.some((m) => m.coId === c.coId));
    const count = new Map<string, { name: string; cos: string[] }>();
    for (const c of laggingCos)
      for (const s of c.pictures.filter((x) => x.close)) {
        const cur = count.get(s.studentId) ?? { name: s.name, cos: [] };
        cur.cos.push(c.code);
        count.set(s.studentId, cur);
      }
    return {
      poId: p.po.id,
      code: p.po.code,
      value: p.value,
      required,
      lagging: p.value !== null && required > 0 && p.value < required,
      laggingCos: laggingCos.map((c) => c.code),
      priority: [...count].map(([studentId, v]) => ({ studentId, name: v.name, count: v.cos.length, cos: v.cos })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    };
  });

  const all = new Map<string, { o: number; m: number }>();
  for (const e of evidence) {
    const c = all.get(e.studentId) ?? { o: 0, m: 0 };
    c.o += e.obtained;
    c.m += e.max;
    all.set(e.studentId, c);
  }
  const overallPics = pictures(all, names, T);
  const overallBands = emptyBands();
  for (const p of overallPics) overallBands[p.band]++;

  return { report, cos, pos, overall: { pictures: overallPics, bands: overallBands } };
}
