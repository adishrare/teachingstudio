/**
 * Trash: everything deleted without the two-step confirmation goes here first. It can be restored
 * for TRASH_DAYS days and is then removed for good (files included) the next time the teacher opens
 * the app; the database also clears old rows daily (migration 014).
 */
import { coveredDates } from "./lesson-plan";
import { SPECS_IN_ORDER } from "./sync/mappers";
import {
  createId,
  type AttendanceEntry,
  type CoPoMapping,
  type MaterialItem,
  type RubricMark,
  type TrashCollection,
  type TrashItem,
  type TrashKind,
  type WorkspaceState,
} from "./store";

export const TRASH_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;

export const TRASH_KIND_LABEL: Record<TrashKind, string> = {
  attendance_day: "Attendance day",
  topic: "Syllabus topic",
  all_topics: "Syllabus topics",
  program_outcome: "PO / PSO",
  attainment_action: "Attainment action",
  rubric: "Rubric",
  material: "Study material",
  material_topic: "Material topic",
  test: "Test",
};

type Take = Partial<Record<TrashCollection, (x: never) => boolean>>;

/** Stable identity of a record, the same one the database uses. */
function keyOf(collection: TrashCollection): (x: unknown) => string {
  const spec = SPECS_IN_ORDER.find((s) => s.collection === collection);
  return spec ? (x) => spec.key(x) : (x) => JSON.stringify(x);
}

/**
 * Remove the records matched by `take` and keep them in one Trash item.
 * Returns the new state and the item (null when nothing matched).
 */
export function moveToTrash(
  state: WorkspaceState,
  opts: { id?: string; kind: TrashKind; label: string; courseId: string; take: Take; files?: string[]; links?: TrashItem["links"]; now?: Date }
): { state: WorkspaceState; item: TrashItem | null } {
  const next = { ...state } as WorkspaceState;
  const records: TrashItem["records"] = {};
  let count = 0;
  for (const [col, match] of Object.entries(opts.take) as [TrashCollection, (x: unknown) => boolean][]) {
    const list = (state[col] ?? []) as unknown[];
    const removed = list.filter((x) => match(x));
    if (!removed.length) continue;
    records[col] = removed;
    count += removed.length;
    (next as unknown as Record<string, unknown[]>)[col] = list.filter((x) => !match(x));
  }
  if (!count) return { state, item: null };
  const item: TrashItem = {
    id: opts.id ?? createId(),
    courseId: opts.courseId,
    kind: opts.kind,
    label: opts.label,
    deletedAt: (opts.now ?? new Date()).toISOString(),
    records,
    files: opts.files ?? [],
    ...(opts.links ? { links: opts.links } : {}),
  };
  next.trash = [item, ...(state.trash ?? [])];
  return { state: next, item };
}

/** Days left before an item is removed for good (0 = goes at the next opening). */
export function daysLeft(item: TrashItem, now = new Date()): number {
  const left = new Date(item.deletedAt).getTime() + TRASH_DAYS * DAY - now.getTime();
  return Math.max(0, Math.ceil(left / DAY));
}

export function isExpired(item: TrashItem, now = new Date()): boolean {
  return now.getTime() - new Date(item.deletedAt).getTime() >= TRASH_DAYS * DAY;
}

/**
 * Put an item's records back. Records already present are left alone, and records whose parent has
 * gone since (a student removed, a CO deleted) are skipped. The course must still exist.
 */
export function restoreFromTrash(state: WorkspaceState, itemId: string): { state: WorkspaceState; ok: boolean; message: string } {
  const item = state.trash.find((t) => t.id === itemId);
  if (!item) return { state, ok: false, message: "This item is no longer in the Trash." };
  if (!state.courses.some((c) => c.id === item.courseId)) {
    return { state, ok: false, message: "Its course has been deleted, so it cannot be restored." };
  }
  const next = { ...state, trash: state.trash.filter((t) => t.id !== itemId) } as WorkspaceState;
  const back = <T,>(col: TrashCollection) => (item.records[col] ?? []) as T[];

  // Parents that will exist after the restore: what is there now plus what comes back with this item.
  const studentIds = new Set(state.students.filter((s) => s.courseId === item.courseId).map((s) => s.id));
  const sessionIds = new Set([...state.attendanceSessions, ...back<{ id: string }>("attendanceSessions")].map((s) => s.id));
  const rubricIds = new Set([...state.rubrics, ...back<{ id: string }>("rubrics")].map((r) => r.id));
  const coIds = new Set(state.courseOutcomes.map((c) => c.id));
  const poIds = new Set([...state.programOutcomes, ...back<{ id: string }>("programOutcomes")].map((p) => p.id));
  const materialIds = new Set([...state.materials, ...back<{ id: string }>("materials")].map((m) => m.id));
  const materialTopicIds = new Set([...state.materialTopics, ...back<{ id: string }>("materialTopics")].map((t) => t.id));

  // Records whose parent has gone since the delete (a student removed, a CO deleted) are skipped.
  const valid: Partial<Record<TrashCollection, (x: never) => boolean>> = {
    attendanceEntries: (e: AttendanceEntry) => sessionIds.has(e.sessionId) && studentIds.has(e.studentId),
    rubricMarks: (m: RubricMark) => rubricIds.has(m.rubricId) && studentIds.has(m.studentId),
    coPoMappings: (m: CoPoMapping) => coIds.has(m.coId) && poIds.has(m.poId),
    materialTexts: (t: { materialId: string }) => materialIds.has(t.materialId),
    materialViews: (v: { materialId: string; studentId: string }) => materialIds.has(v.materialId) && studentIds.has(v.studentId),
  };
  const fix: Partial<Record<TrashCollection, (x: never) => unknown>> = {
    materials: (m: MaterialItem) => ({ ...m, topicIds: m.topicIds.filter((id) => materialTopicIds.has(id)) }),
  };

  for (const col of Object.keys(item.records) as TrashCollection[]) {
    const key = keyOf(col);
    const current = (next[col] ?? []) as unknown[];
    const have = new Set(current.map(key));
    const ok = (valid[col] ?? (() => true)) as (x: unknown) => boolean;
    const adjust = (fix[col] ?? ((x: unknown) => x)) as (x: unknown) => unknown;
    (next as unknown as Record<string, unknown[]>)[col] = [...current, ...back<unknown>(col).filter((x) => ok(x) && !have.has(key(x))).map(adjust)];
  }
  if (item.links) {
    const { materialTopicId, materialIds } = item.links;
    const ids = new Set(materialIds);
    next.materials = next.materials.map((m) =>
      ids.has(m.id) && !m.topicIds.includes(materialTopicId) ? { ...m, topicIds: [...m.topicIds, materialTopicId] } : m
    );
  }
  // A class day or topic coming back updates the topics' actual dates from Attendance (3.11).
  if (item.records.attendanceSessions || item.records.topics) {
    const course = next.courses.find((c) => c.id === item.courseId);
    const updated = new Map(
      coveredDates(
        next.topics.filter((t) => t.courseId === item.courseId),
        next.attendanceSessions.filter((x) => x.courseId === item.courseId),
        course?.weeklySchedule ?? []
      ).map((t) => [t.id, t])
    );
    next.topics = next.topics.map((t) => updated.get(t.id) ?? t);
  }
  return { state: next, ok: true, message: `“${item.label}” is back.` };
}

/** Remove one item for good. Returns the files to delete from storage. */
export function deleteForever(state: WorkspaceState, itemId: string): { state: WorkspaceState; files: string[] } {
  const item = state.trash.find((t) => t.id === itemId);
  return { state: { ...state, trash: state.trash.filter((t) => t.id !== itemId) }, files: item?.files ?? [] };
}

/** Remove every item older than TRASH_DAYS. Returns null when nothing has expired. */
export function purgeExpired(state: WorkspaceState, now = new Date()): { state: WorkspaceState; files: string[] } | null {
  const old = (state.trash ?? []).filter((t) => isExpired(t, now));
  if (!old.length) return null;
  return { state: { ...state, trash: state.trash.filter((t) => !isExpired(t, now)) }, files: old.flatMap((t) => t.files) };
}

/** Announce a move to the Trash so the page can offer Undo. */
export const TRASH_EVENT = "eduloom:trashed";
export function announceTrashed(item: TrashItem | null): void {
  if (item && typeof window !== "undefined") window.dispatchEvent(new CustomEvent(TRASH_EVENT, { detail: { id: item.id, label: item.label } }));
}

/** Where the teacher opened the Trash from, so its Back link returns there. */
const ORIGIN_KEY = "eduloom:trash-from";
export function rememberTrashOrigin(): void {
  try {
    if (!location.pathname.startsWith("/trash")) sessionStorage.setItem(ORIGIN_KEY, location.pathname + location.search);
  } catch {
    /* Back goes to the workspace */
  }
}
export function trashOrigin(): string {
  try {
    const v = sessionStorage.getItem(ORIGIN_KEY) ?? "";
    return v.startsWith("/") && !v.startsWith("//") && !v.startsWith("/trash") ? v : "/dashboard/";
  } catch {
    return "/dashboard/";
  }
}
