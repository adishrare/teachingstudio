"use client";

/** A student's course forum (3.22): the class channel and their groups. */
import { ForumView } from "@/components/ForumView";
import { forumBackend } from "@/lib/forum-backend";

export function ForumPanel({ courseId }: { courseId: string }) {
  return <ForumView ctx={{ channel: "COURSE", courseId }} title="Discussion" backend={forumBackend()} />;
}
