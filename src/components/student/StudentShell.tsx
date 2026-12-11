"use client";

/** The student's frame: the same header as the teacher's. Course work lives in the course workspace. */
import { AppShell } from "@/components/AppShell";

export function StudentShell({ title, userName, children }: { title: string; userName?: string; children: React.ReactNode }) {
  return (
    <AppShell title={title} userName={userName} student>
      {children}
    </AppShell>
  );
}
