import type { BloomLevel } from "./assessment-framework";
import type {
  CAParticipant,
  CAResponse,
  CASession,
  CourseOutcome,
  QuestionItem,
  StudentRecord,
  WorkspaceState,
} from "./store";

/**
 * 3.15.10 & SEC-20: Compute current time slot for rotating QR codes.
 */
export function computeQrTimeSlot(nowMs: number, rotationSec = 10): number {
  const safePeriod = Math.max(5, Math.min(15, rotationSec));
  return Math.floor(nowMs / (safePeriod * 1000));
}

/**
 * 3.15.10 & SEC-20: Sign (sessionId | questionIndex | timeSlot) using Web Crypto HMAC-SHA-256
 * and return a 16-character token. (In production, signing runs inside a Supabase Edge Function
 * so the server secret never leaves the server.)
 */
export async function generateCaQrToken(
  secret: string,
  sessionId: string,
  questionIndex: number,
  timeSlot: number
): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const payload = `${sessionId}|${questionIndex}|${timeSlot}`;
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  const hex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return hex.slice(0, 16);
}

/**
 * CA-32: Token is valid only for its question and for the current or previous time window.
 */
export async function verifyCaQrToken(
  secret: string,
  sessionId: string,
  questionIndex: number,
  token: string,
  nowMs: number,
  rotationSec = 10
): Promise<{ valid: boolean; matchedSlot: number | null }> {
  const currentSlot = computeQrTimeSlot(nowMs, rotationSec);
  const expectedCurrent = await generateCaQrToken(secret, sessionId, questionIndex, currentSlot);
  if (token === expectedCurrent) {
    return { valid: true, matchedSlot: currentSlot };
  }
  const expectedPrev = await generateCaQrToken(secret, sessionId, questionIndex, currentSlot - 1);
  if (token === expectedPrev) {
    return { valid: true, matchedSlot: currentSlot - 1 };
  }
  return { valid: false, matchedSlot: null };
}

/**
 * CA-14: Shuffle options once on approval, updating correctIndex accurately.
 */
export function shuffleQuestionOptions(q: QuestionItem): QuestionItem {
  const tagged = q.options.map((text, idx) => ({
    text,
    isCorrect: idx === q.correctIndex,
  }));
  for (let i = tagged.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [tagged[i], tagged[j]] = [tagged[j]!, tagged[i]!];
  }
  return {
    ...q,
    options: tagged.map((t) => t.text) as [string, string, string, string],
    correctIndex: tagged.findIndex((t) => t.isCorrect),
    status: "approved",
  };
}

/**
 * LG-3 & LG-4: Match students by roll-number range (in class list order).
 */
export function matchStudentsByRollRange(
  students: StudentRecord[],
  startRoll: string,
  endRoll: string,
  rollMode: "institute" | "university"
): StudentRecord[] {
  const getRoll = (s: StudentRecord) =>
    (rollMode === "institute" ? s.instituteRollNo : s.universityRollNo).trim().toLowerCase();
  const startIdx = students.findIndex((s) => getRoll(s) === startRoll.trim().toLowerCase());
  const endIdx = students.findIndex((s) => getRoll(s) === endRoll.trim().toLowerCase());
  if (startIdx < 0 || endIdx < 0) return [];
  const [lo, hi] = startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
  return students.slice(lo, hi + 1);
}

/**
 * LG-3 & LG-4: Match comma/space/newline-separated roll numbers against class list.
 */
export function matchStudentsByRollList(
  students: StudentRecord[],
  rawText: string,
  rollMode: "institute" | "university"
): { matched: StudentRecord[]; notFound: string[] } {
  const tokens = rawText
    .split(/[\s,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const matched: StudentRecord[] = [];
  const notFound: string[] = [];
  const seenIds = new Set<string>();

  for (const tok of tokens) {
    const lower = tok.toLowerCase();
    const found = students.find(
      (s) =>
        (rollMode === "institute" ? s.instituteRollNo : s.universityRollNo).toLowerCase() === lower
    );
    if (found) {
      if (!seenIds.has(found.id)) {
        seenIds.add(found.id);
        matched.push(found);
      }
    } else {
      notFound.push(tok);
    }
  }
  return { matched, notFound };
}

export interface QuestionStat {
  questionId: string;
  text: string;
  coId: string;
  bloomLevel: BloomLevel;
  facilityPct: number;
  optionCounts: [number, number, number, number];
  medianResponseMs: number | null;
  flagged: boolean;
  flagReason?: string;
}

export interface LearnerClassification {
  studentId: string;
  name: string;
  sessionsAttended: number;
  rollingMeanPct: number | null;
  status: "slow" | "fast" | "regular" | "not yet classified";
}

export interface SessionAnalytics {
  joinedCount: number;
  absentCount: number;
  lockedCount: number;
  meanPct: number;
  medianPct: number;
  stdDevPct: number;
  questionStats: QuestionStat[];
  byCo: Record<string, { correct: number; total: number; pct: number }>;
  byBloom: Record<number, { correct: number; total: number; pct: number }>;
  learners: LearnerClassification[];
  remedialNeeded: { scope: string; pct: number; suggestion: string }[];
}

function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round(((sorted[mid - 1]! + sorted[mid]!) / 2) * 10) / 10
    : Math.round(sorted[mid]! * 10) / 10;
}

/**
 * CA-41 to CA-55: Computes session statistics, item facility, response-time medians,
 * rolling slow/fast learner classification, and remedial drafts.
 */
export function computeSessionAnalytics(
  session: CASession,
  questions: QuestionItem[],
  participants: CAParticipant[],
  responses: CAResponse[],
  allCompletedSessions: CASession[],
  allResponses: CAResponse[],
  enrolledStudents: StudentRecord[],
  courseCos: CourseOutcome[]
): SessionAnalytics {
  const sessionQuestions = session.questionIds
    .map((id) => questions.find((q) => q.id === id))
    .filter((q): q is QuestionItem => Boolean(q));

  const sessionParticipants = participants.filter((p) => p.sessionId === session.id);
  const sessionResponses = responses.filter((r) => r.sessionId === session.id);

  const joinedIds = new Set(sessionParticipants.map((p) => p.studentId));
  const lockedCount = sessionParticipants.filter((p) => Boolean(p.lockedAt) && !p.reinstatedBy).length;
  const absentCount = enrolledStudents.filter((s) => !joinedIds.has(s.id)).length;

  // Per-student session percentage (CA-50: absent students excluded from class stats)
  const studentScores: number[] = [];
  const qCount = Math.max(1, sessionQuestions.length);

  for (const p of sessionParticipants) {
    const stuRes = sessionResponses.filter((r) => r.studentId === p.studentId);
    const totalMarks = stuRes.reduce((acc, r) => acc + r.marks, 0);
    studentScores.push(Math.max(0, Math.round((totalMarks / qCount) * 1000) / 10));
  }

  const meanPct =
    studentScores.length > 0
      ? Math.round((studentScores.reduce((a, b) => a + b, 0) / studentScores.length) * 10) / 10
      : 0;
  const medianPct = median(studentScores);
  const variance =
    studentScores.length > 0
      ? studentScores.reduce((acc, s) => acc + (s - meanPct) ** 2, 0) / studentScores.length
      : 0;
  const stdDevPct = Math.round(Math.sqrt(variance) * 10) / 10;

  // Question stats & CA-44 flagging
  const byCo: Record<string, { correct: number; total: number; pct: number }> = {};
  const byBloom: Record<number, { correct: number; total: number; pct: number }> = {};

  const questionStats: QuestionStat[] = sessionQuestions.map((q) => {
    const qRes = sessionResponses.filter((r) => r.questionId === q.id);
    const optionCounts: [number, number, number, number] = [0, 0, 0, 0];
    let correctCount = 0;
    const rtList: number[] = [];

    for (const r of qRes) {
      if (r.selectedOption !== null && r.selectedOption >= 0 && r.selectedOption <= 3) {
        optionCounts[r.selectedOption]! += 1;
      }
      if (r.isCorrect) correctCount += 1;
      if (!r.noResponse && typeof r.responseTimeMs === "number") {
        rtList.push(r.responseTimeMs);
      }
    }

    const denom = Math.max(1, sessionParticipants.length);
    const facilityPct = sessionParticipants.length > 0 ? Math.round((correctCount / denom) * 100) : 0;

    // CO aggregation
    if (!byCo[q.coId]) byCo[q.coId] = { correct: 0, total: 0, pct: 0 };
    byCo[q.coId]!.correct += correctCount;
    byCo[q.coId]!.total += sessionParticipants.length;

    // Bloom aggregation
    if (!byBloom[q.bloomLevel]) byBloom[q.bloomLevel] = { correct: 0, total: 0, pct: 0 };
    byBloom[q.bloomLevel]!.correct += correctCount;
    byBloom[q.bloomLevel]!.total += sessionParticipants.length;

    // CA-44: Flag facility < 20% or > 95% or distractor > correct
    const maxWrongCount = Math.max(
      ...optionCounts.filter((_, idx) => idx !== q.correctIndex)
    );
    let flagged = false;
    let flagReason: string | undefined;
    if (sessionParticipants.length > 0) {
      if (facilityPct < 20) {
        flagged = true;
        flagReason = "Facility below 20% (too difficult / unclear)";
      } else if (facilityPct > 95) {
        flagged = true;
        flagReason = "Facility above 95% (too easy)";
      } else if (maxWrongCount > correctCount) {
        flagged = true;
        flagReason = "A wrong option drew more answers than the correct one";
      }
    }

    return {
      questionId: q.id,
      text: q.text,
      coId: q.coId,
      bloomLevel: q.bloomLevel,
      facilityPct,
      optionCounts,
      medianResponseMs: rtList.length > 0 ? median(rtList) : null,
      flagged,
      flagReason,
    };
  });

  for (const co of Object.values(byCo)) {
    co.pct = co.total > 0 ? Math.round((co.correct / co.total) * 100) : 0;
  }
  for (const bl of Object.values(byBloom)) {
    bl.pct = bl.total > 0 ? Math.round((bl.correct / bl.total) * 100) : 0;
  }

  // CA-46: Rolling mean over last 5 completed sessions (<3 sessions -> not yet classified)
  const completedSorted = [...allCompletedSessions]
    .filter((s) => s.courseId === session.courseId && s.mode === session.mode && s.state === "completed")
    .slice(-5);

  const learners: LearnerClassification[] = enrolledStudents.map((st) => {
    const attendedSessions = completedSorted.filter((cs) =>
      participants.some((p) => p.sessionId === cs.id && p.studentId === st.id)
    );
    if (attendedSessions.length < 3) {
      return {
        studentId: st.id,
        name: st.name,
        sessionsAttended: attendedSessions.length,
        rollingMeanPct: null,
        status: "not yet classified",
      };
    }
    const perSessionPcts = attendedSessions.map((cs) => {
      const res = allResponses.filter((r) => r.sessionId === cs.id && r.studentId === st.id);
      const pts = res.reduce((acc, r) => acc + r.marks, 0);
      return (pts / Math.max(1, cs.questionIds.length)) * 100;
    });
    const rollingMeanPct = Math.round(
      perSessionPcts.reduce((a, b) => a + b, 0) / perSessionPcts.length
    );
    const status =
      rollingMeanPct < 40 ? "slow" : rollingMeanPct >= 80 ? "fast" : "regular";
    return {
      studentId: st.id,
      name: st.name,
      sessionsAttended: attendedSessions.length,
      rollingMeanPct,
      status,
    };
  });

  // CA-48: Remedial suggestions for any CO or Bloom level < 60%
  const remedialNeeded: { scope: string; pct: number; suggestion: string }[] = [];
  for (const [coId, stats] of Object.entries(byCo)) {
    if (stats.total > 0 && stats.pct < 60) {
      const coCode = courseCos.find((c) => c.id === coId)?.code ?? "CO";
      remedialNeeded.push({
        scope: coCode,
        pct: stats.pct,
        suggestion: `Draft 3 practice MCQs and a 1-paragraph concept recap for ${coCode} (class mean ${stats.pct}%).`,
      });
    }
  }
  for (const [lvl, stats] of Object.entries(byBloom)) {
    if (stats.total > 0 && stats.pct < 60) {
      remedialNeeded.push({
        scope: `BL${lvl}`,
        pct: stats.pct,
        suggestion: `Assign worked examples at BL${lvl} to strengthen problem-solving (class mean ${stats.pct}%).`,
      });
    }
  }

  return {
    joinedCount: sessionParticipants.length,
    absentCount,
    lockedCount,
    meanPct,
    medianPct,
    stdDevPct,
    questionStats,
    byCo,
    byBloom,
    learners,
    remedialNeeded,
  };
}

// ---------------------------------------------------------------------------
// Editing and deleting an assessment
// ---------------------------------------------------------------------------

const LIVE = new Set<CASession["state"]>(["lecture_running", "waiting_room", "question_open", "question_closed", "paused"]);

/**
 * What may be changed in an assessment:
 * - "full": settings and questions (Draft, Approved, Cancelled);
 * - "title": only title and date, so the results of a held assessment stay exactly as they were;
 * - "none": while it is running.
 */
export function caEditLevel(s: CASession): "full" | "title" | "none" {
  if (LIVE.has(s.state)) return "none";
  if (s.state === "completed") return "title";
  return "full";
}

/** Editing a question of an approved set sends the set back to Draft: it must be approved again (3.15.9). */
export function afterQuestionEdit(s: CASession): CASession {
  return s.state === "approved" || s.state === "cancelled" ? { ...s, state: "draft" } : s;
}

/**
 * Remove an assessment with its participants and answers. Its questions go too, unless another
 * assessment also uses them (CA-15: questions can be reused).
 */
export function removeCaSession(state: WorkspaceState, sessionId: string): WorkspaceState {
  const sess = state.caSessions.find((s) => s.id === sessionId);
  if (!sess) return state;
  const usedElsewhere = new Set(state.caSessions.filter((s) => s.id !== sessionId).flatMap((s) => s.questionIds));
  const drop = new Set(sess.questionIds.filter((id) => !usedElsewhere.has(id)));
  return {
    ...state,
    caSessions: state.caSessions.filter((s) => s.id !== sessionId),
    questions: state.questions.filter((q) => !drop.has(q.id)),
    caParticipants: state.caParticipants.filter((p) => p.sessionId !== sessionId),
    caResponses: state.caResponses.filter((r) => r.sessionId !== sessionId),
  };
}

/** Remove one question from an assessment (and from the bank if nothing else uses it). */
export function removeCaQuestion(state: WorkspaceState, sessionId: string, questionId: string): WorkspaceState {
  const usedElsewhere = state.caSessions.some((s) => s.id !== sessionId && s.questionIds.includes(questionId));
  return {
    ...state,
    questions: usedElsewhere ? state.questions : state.questions.filter((q) => q.id !== questionId),
    caSessions: state.caSessions.map((s) =>
      s.id === sessionId ? afterQuestionEdit({ ...s, questionIds: s.questionIds.filter((id) => id !== questionId) }) : s
    ),
  };
}

/** A short code the teacher types to confirm a delete (same pattern as semesters and courses). */
export function deleteCode(label: string): string {
  const stem = label.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 10) || "CA";
  return `DEL-${stem}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
}

// ---------------------------------------------------------------------------
// Projector: what happens when the countdown ends (CA-26, CA-27)
// ---------------------------------------------------------------------------

export interface ProjectorOptions {
  /** Move on by itself when the time is up (default on). */
  autoNext: boolean;
  /** How long the correct answer is shown before the next question (CA-26: 2 s, or 0 when switched off). */
  revealMs: number;
}

export type ProjectorAction =
  | { type: "none" }
  | { type: "close" }
  | { type: "open"; index: number }
  | { type: "finish" };

/**
 * One tick of the projector. When an open question's time is up it closes (or, with the answer reveal
 * switched off, the next question opens at once); after the reveal the next question opens, and after the
 * last question the session finishes. `closedAtMs` is when the current question closed.
 */
export function projectorTick(
  s: Pick<CASession, "state" | "currentQuestionIndex" | "questionEndsAtMs">,
  totalQuestions: number,
  nowMs: number,
  opts: ProjectorOptions,
  closedAtMs?: number
): ProjectorAction {
  const next = (): ProjectorAction =>
    s.currentQuestionIndex + 1 >= totalQuestions ? { type: "finish" } : { type: "open", index: s.currentQuestionIndex + 1 };
  if (s.state === "question_open" && s.questionEndsAtMs !== undefined && nowMs >= s.questionEndsAtMs) {
    return opts.autoNext && opts.revealMs <= 0 ? next() : { type: "close" };
  }
  if (s.state === "question_closed" && opts.autoNext && closedAtMs !== undefined && nowMs >= closedAtMs + opts.revealMs) {
    return next();
  }
  return { type: "none" };
}

/** Seconds left of the answer reveal, for "Next question in 3 s". */
/** CA-26: how long the projector shows the correct answer before the next question. */
export const REVEAL_MS = 3000;

export function revealSecondsLeft(nowMs: number, closedAtMs: number | undefined, revealMs: number): number {
  if (closedAtMs === undefined) return 0;
  return Math.max(0, Math.ceil((closedAtMs + revealMs - nowMs) / 1000));
}

/** Time left when paused, so Resume continues from where it stopped (3.15 state table). */
export function remainingMs(endsAtMs: number | undefined, nowMs: number): number {
  return endsAtMs === undefined ? 0 : Math.max(0, endsAtMs - nowMs);
}

/** Share of those who answered that chose the correct option (CA-26). */
/** What share of those who answered chose each option (whole percentages), for the projector once a question has closed. */
export function optionShares(responses: CAResponse[], sessionId: string, questionId: string, optionCount: number) {
  const answered = responses.filter((r) => r.sessionId === sessionId && r.questionId === questionId && !r.noResponse && r.selectedOption !== null);
  const counts = Array.from({ length: optionCount }, (_, i) => answered.filter((r) => r.selectedOption === i).length);
  return { answered: answered.length, counts, pct: counts.map((c) => (answered.length ? Math.round((c / answered.length) * 100) : 0)) };
}

export function correctShare(responses: CAResponse[], sessionId: string, questionId: string, correctIndex: number) {
  const answered = responses.filter((r) => r.sessionId === sessionId && r.questionId === questionId && !r.noResponse && r.selectedOption !== null);
  const correct = answered.filter((r) => r.selectedOption === correctIndex).length;
  return { answered: answered.length, correct, pct: answered.length ? Math.round((correct / answered.length) * 100) : 0 };
}

/** Reads the projector's QR text (…/ca/join/?sessionId=…&token=…). Null if it is not an assessment code. */
export function parseCaQr(text: string): { sessionId: string; token: string } | null {
  try {
    const u = new URL(text.trim());
    if (!/\/ca\/join\/?$/.test(u.pathname)) return null;
    const sessionId = u.searchParams.get("sessionId") ?? "";
    const token = u.searchParams.get("token") ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(sessionId) || !token || token.length > 400) return null;
    return { sessionId, token };
  } catch {
    return null;
  }
}

/** Same question asked twice in different assessments counts once when pooling (case and spacing ignored). */
const stemKey = (q: QuestionItem) => q.text.toLowerCase().replace(/\s+/g, " ").trim();

/** The distinct, usable questions of the given earlier assessments (retired questions are left out). */
export function reusablePool(sessions: CASession[], questions: QuestionItem[]): QuestionItem[] {
  const byId = new Map(questions.map((q) => [q.id, q]));
  const seen = new Set<string>();
  const pool: QuestionItem[] = [];
  for (const s of sessions) {
    for (const id of s.questionIds) {
      const q = byId.get(id);
      if (!q || q.status === "retired") continue;
      const k = stemKey(q);
      if (seen.has(k)) continue;
      seen.add(k);
      pool.push(q);
    }
  }
  return pool;
}

/**
 * Pick `count` questions at random from the pool (a fair Fisher-Yates shuffle) and return fresh
 * copies with new ids, so changing or deleting the new assessment never touches the old one.
 */
export function pickReusedQuestions(
  pool: QuestionItem[],
  count: number,
  newId: () => string,
  rng: () => number = Math.random
): QuestionItem[] {
  const a = [...pool];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = a[i] as QuestionItem;
    a[i] = a[j] as QuestionItem;
    a[j] = t;
  }
  return a.slice(0, Math.max(0, Math.min(count, a.length))).map((q) => ({ ...q, id: newId(), options: [...q.options] as QuestionItem["options"] }));
}
