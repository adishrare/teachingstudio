/**
 * "Move my files to Google Drive": copies each study material, class-note PDF and lecture audio part
 * from app storage (Supabase) into the teacher's Drive, points Wingfold Edu at the Drive copy, and only then
 * removes the old copy. File by file, so it can be stopped and run again: files already in Drive are
 * skipped.
 */
import { listRecordings, LECTURE_BUCKET } from "./class-notes";
import { driveCourse, driveUpload, isDrivePath } from "./google-drive";
import { getFile, removeFiles } from "./material-storage";
import { flushWorkspace } from "./workspace";
import type { WorkspaceState } from "./store";
import { getSupabaseClient } from "./supabase";

export interface MoveItem {
  kind: "material" | "audio";
  courseId: string;
  label: string;
  /** Material: its id and version; audio: the recording id and part index. */
  ref: { id: string; version?: number; idx?: number };
  from: string;
  fileName: string;
  mimeType: string;
  isClassNote: boolean;
}

/** Study-material files of the teacher's courses still in app storage (pure, tested). */
export function materialsToMove(state: Pick<WorkspaceState, "courses" | "materials">): MoveItem[] {
  const mine = new Set(state.courses.map((c) => c.id));
  return state.materials.flatMap((m) =>
    !mine.has(m.courseId)
      ? []
      : m.versions
          .filter((v) => v.storagePath && !isDrivePath(v.storagePath))
          .map((v) => ({
            kind: "material" as const,
            courseId: m.courseId,
            label: `${m.title}${m.versions.length > 1 ? ` (version ${v.version})` : ""}`,
            ref: { id: m.id, version: v.version },
            from: v.storagePath,
            fileName: v.fileName,
            mimeType: v.mimeType,
            isClassNote: /^Class note - /.test(v.fileName),
          }))
  );
}

/** Point the material's version at its new path (pure, tested). */
export function withMaterialPath(state: WorkspaceState, materialId: string, version: number, from: string, to: string): WorkspaceState {
  return {
    ...state,
    materials: state.materials.map((m) =>
      m.id !== materialId ? m : { ...m, versions: m.versions.map((v) => (v.version === version && v.storagePath === from ? { ...v, storagePath: to } : v)) }
    ),
  };
}

/** Lecture audio parts still in app storage, for the given courses. */
export async function audioToMove(courseIds: string[]): Promise<MoveItem[]> {
  const out: MoveItem[] = [];
  for (const courseId of courseIds) {
    for (const r of await listRecordings(courseId)) {
      for (const s of r.segments) {
        if (!s.storagePath || isDrivePath(s.storagePath)) continue;
        out.push({
          kind: "audio",
          courseId,
          label: `${r.title || "Lecture"} (${r.lectureDate}), part ${s.idx + 1}`,
          ref: { id: r.id, idx: s.idx },
          from: s.storagePath,
          fileName: `${r.lectureDate} ${r.title || "Lecture"} - part ${s.idx + 1}.${s.storagePath.split(".").pop() ?? "webm"}`.replace(/[\\/:*?"<>|]+/g, " ").slice(0, 150),
          mimeType: s.mime,
          isClassNote: false,
        });
      }
    }
  }
  return out;
}

export interface MoveReport {
  moved: number;
  failed: { label: string; reason: string }[];
}

/**
 * Move the items one by one. `apply` changes the workspace held by the open page (study materials);
 * audio paths are updated in the lecture table directly.
 */
export async function moveToDrive(
  state: WorkspaceState,
  items: MoveItem[],
  apply: (fn: (prev: WorkspaceState) => WorkspaceState) => void | Promise<void>,
  onProgress: (done: number, total: number, label: string) => void,
  shouldStop: () => boolean = () => false
): Promise<MoveReport> {
  const report: MoveReport = { moved: 0, failed: [] };
  for (let i = 0; i < items.length; i++) {
    if (shouldStop()) break;
    const it = items[i]!;
    onProgress(i, items.length, it.label);
    const course = state.courses.find((c) => c.id === it.courseId);
    if (!course) continue;
    try {
      const blob = await getFile(it.from, it.kind === "audio" ? LECTURE_BUCKET : undefined);
      const file = new File([blob], it.fileName, { type: it.mimeType || blob.type || "application/octet-stream" });
      const to = await driveUpload(file, { course: driveCourse(course), kind: it.kind === "audio" ? "audio" : it.isClassNote ? "notes" : "materials", share: it.kind !== "audio" });
      if (it.kind === "material") {
        await apply((prev) => withMaterialPath(prev, it.ref.id, it.ref.version!, it.from, to));
        // The old copy is removed only once the new path is saved.
        if (!(await flushWorkspace())) throw new Error("Copied to Drive, but Wingfold Edu could not save the change yet; the old copy is kept. Run the move again later.");
      } else {
        const sb = getSupabaseClient();
        if (!sb) throw new Error("Needs the online system.");
        const { error } = await sb.from("lecture_segments").update({ storage_path: to }).eq("recording_id", it.ref.id).eq("idx", it.ref.idx!);
        if (error) throw new Error(error.message);
      }
      // Only now is the old copy removed.
      await removeFiles([it.from], it.kind === "audio" ? LECTURE_BUCKET : undefined).catch(() => undefined);
      report.moved++;
    } catch (e) {
      report.failed.push({ label: it.label, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  onProgress(items.length, items.length, "");
  return report;
}
