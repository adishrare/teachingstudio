"use client";

/**
 * A class note as a PDF in Study Materials.
 *  - After the AI writes a note, if a topic of the lecture has no study material at all, the note is
 *    added under that topic as a PDF, hidden from students until the teacher reviews and shows it.
 *  - When the teacher approves the note, that PDF is replaced by one of the approved text and gets the
 *    visibility chosen when publishing.
 */
import { noteTitle } from "@/lib/class-notes";
import { storeFile } from "@/lib/material-storage";
import { driveCourse } from "@/lib/google-drive";
import { currentVersion, itemsForTopic, plainText, storagePathFor } from "@/lib/materials";
import { createId, type MaterialItem, type MaterialText, type WorkspaceState } from "@/lib/store";
import { applyToWorkspace, currentWorkspace } from "@/lib/workspace";
import { slideResolver } from "@/components/course/lectures/NoteEditor";
import { classNotePdf } from "./note-pdf";
import { preparedBy } from "@/components/reports/print";

/** Marks the PDF's file name so the note's PDF can be found again: "(1a2b3c4d)". */
export const notePdfTag = (noteId: string) => `(${noteId.slice(0, 8)})`;

export function findNotePdf(state: Pick<WorkspaceState, "materials">, noteId: string): MaterialItem | undefined {
  const tag = notePdfTag(noteId);
  return state.materials.find((m) => m.kind === "file" && m.versions.some((v) => v.fileName.includes(tag)));
}

/** The lecture's topics that have no study material yet. */
export function topicsWithoutMaterial(state: WorkspaceState, courseId: string, topicIds: string[]): string[] {
  return topicIds.filter((t) => itemsForTopic(state, courseId, t).length === 0);
}

/** The note's text in sections, for search and AI questions (SM-7). */
export function noteTextPages(md: string): string[] {
  return md
    .split(/\n(?=##\s)/)
    .map((s) => plainText(s).slice(0, 20000))
    .filter(Boolean)
    .slice(0, 200);
}

async function makePdf(state: WorkspaceState, courseId: string, noteId: string, md: string, date: string) {
  const course = state.courses.find((c) => c.id === courseId);
  const title = noteTitle(md, "Class note");
  const { blob, pages } = await classNotePdf(md, {
    title,
    footer: [course?.code, title, date].filter(Boolean).join(" · "),
    course: course ? [course.code, course.name].filter(Boolean).join(" · ") : undefined,
    author: preparedBy(state.profile) || undefined,
    resolveSlide: slideResolver(state),
  });
  const safe = title.replace(/[^\w .,()-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Class note";
  const fileName = `Class note - ${safe} ${notePdfTag(noteId)}.pdf`;
  return { file: new File([blob], fileName, { type: "application/pdf" }), pages, title };
}

/**
 * After the AI writes a note: add it as a hidden PDF under the lecture's topics that have no material.
 * Returns the topics it was added under (empty when every topic already has material).
 */
export async function addNotePdfForEmptyTopics(n: { id: string; courseId: string; topicIds: string[]; md: string; date: string }): Promise<string[]> {
  const state = await currentWorkspace();
  if (!state) return [];
  if (findNotePdf(state, n.id)) return [];
  const empty = topicsWithoutMaterial(state, n.courseId, n.topicIds);
  if (!empty.length) return [];

  const { file, pages, title } = await makePdf(state, n.courseId, n.id, n.md, n.date);
  const id = createId();
  const course = state.courses.find((c) => c.id === n.courseId);
  const path = await storeFile(storagePathFor(n.courseId, id, 1, file.name), file, course ? { drive: { course: driveCourse(course), kind: "notes", share: true } } : {});
  const now = new Date().toISOString();
  const text: MaterialText = { materialId: id, version: 1, pages: noteTextPages(n.md) };
  await applyToWorkspace((prev) => {
    if (findNotePdf(prev, n.id)) return prev;
    const sort = Math.max(0, ...prev.materials.filter((m) => m.courseId === n.courseId).map((m) => m.sortOrder)) + 1;
    const item: MaterialItem = {
      id,
      courseId: n.courseId,
      kind: "file",
      title: `Class note: ${title}`.slice(0, 300),
      topicIds: empty,
      versions: [{ version: 1, storagePath: path, fileName: file.name, mimeType: "application/pdf", size: file.size, uploadedAt: now, scanned: false, pageCount: pages }],
      currentVersion: 1,
      visibility: "hidden",
      allowDownload: true,
      sortOrder: sort,
      createdAt: now,
    };
    return { ...prev, materials: [...prev.materials, item], materialTexts: [...prev.materialTexts, text] };
  });
  return empty;
}

/** When a note is approved: its PDF (if it has one) gets the approved text as a new version. */
export async function updateNotePdf(
  state: WorkspaceState,
  n: { id: string; courseId: string; date: string },
  md: string,
  visible: boolean,
  apply: (fn: (prev: WorkspaceState) => WorkspaceState) => void
): Promise<boolean> {
  const item = findNotePdf(state, n.id);
  if (!item) return false;
  const { file, pages, title } = await makePdf(state, n.courseId, n.id, md, n.date);
  const version = (currentVersion(item)?.version ?? item.currentVersion) + 1;
  const course = state.courses.find((c) => c.id === n.courseId);
  const path = await storeFile(storagePathFor(n.courseId, item.id, version, file.name), file, course ? { drive: { course: driveCourse(course), kind: "notes", share: true } } : {});
  const now = new Date().toISOString();
  apply((prev) => ({
    ...prev,
    materials: prev.materials.map((m) =>
      m.id === item.id
        ? {
            ...m,
            title: `Class note: ${title}`.slice(0, 300),
            versions: [...m.versions, { version, storagePath: path, fileName: file.name, mimeType: "application/pdf", size: file.size, uploadedAt: now, scanned: false, pageCount: pages }],
            currentVersion: version,
            visibility: visible ? "visible" : "hidden",
          }
        : m
    ),
    materialTexts: [...prev.materialTexts, { materialId: item.id, version, pages: noteTextPages(md) }],
  }));
  return true;
}
