/** Who gets an assignment and which questions each student gets (DPR AS-10, AS-11). */
import type { AssignmentQuestion, AssignmentTarget, StudentRecord } from "./store";

export interface TargetPlan {
  /** Student ids who get it; null = every enrolled student. */
  selectedIds: string[] | null;
  /** Give each student this many of the questions, chosen at random; undefined = all of them. */
  shuffleK?: number;
}

/** Problem with the plan in plain words, or null. */
export function checkTargetPlan(plan: TargetPlan, questionCount: number): string | null {
  if (plan.selectedIds !== null && plan.selectedIds.length === 0) return "Choose at least one student, or give it to everyone.";
  if (plan.shuffleK !== undefined) {
    if (!Number.isInteger(plan.shuffleK) || plan.shuffleK < 1) return "Give each student at least 1 question.";
    if (plan.shuffleK >= questionCount) return `Give each student fewer than the ${questionCount} questions, or switch the random choice off.`;
  }
  return null;
}

/** Fisher–Yates draw of k items. */
export function pickRandom<T>(items: T[], k: number, random: () => number = Math.random): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a.slice(0, k);
}

/**
 * The target rows for an assignment. Empty when it goes to everyone with every question.
 * A student who already has a row keeps their questions, so changing the list never reshuffles anyone.
 */
export function buildTargets(o: {
  assignmentId: string;
  students: StudentRecord[];
  questions: AssignmentQuestion[];
  plan: TargetPlan;
  existing?: AssignmentTarget[];
  random?: () => number;
}): AssignmentTarget[] {
  const { assignmentId, students, questions, plan } = o;
  if (plan.selectedIds === null && plan.shuffleK === undefined) return [];
  const chosen = plan.selectedIds === null ? students : students.filter((s) => plan.selectedIds!.includes(s.id));
  const qIds = questions.map((q) => q.id);
  const had = new Map((o.existing ?? []).filter((t) => t.assignmentId === assignmentId).map((t) => [t.studentId, t]));
  return chosen.map((st) => {
    if (plan.shuffleK === undefined) return { assignmentId, studentId: st.id };
    const old = had.get(st.id)?.questionIds;
    const keep = old && old.length === plan.shuffleK && old.every((q) => qIds.includes(q));
    return { assignmentId, studentId: st.id, questionIds: keep ? old : pickRandom(qIds, plan.shuffleK!, o.random) };
  });
}

/** The question ids a student gets: all of them when the assignment has no target rows. */
export function questionsFor(assignmentId: string, studentId: string, all: AssignmentQuestion[], targets: AssignmentTarget[]): AssignmentQuestion[] {
  const rows = targets.filter((t) => t.assignmentId === assignmentId);
  if (rows.length === 0) return all;
  const mine = rows.find((t) => t.studentId === studentId);
  if (!mine) return [];
  return mine.questionIds ? all.filter((q) => mine.questionIds!.includes(q.id)) : all;
}
