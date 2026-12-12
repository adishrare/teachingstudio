"use client";

/** The student's frame: the same header as the teacher's. Course work lives in the course workspace. */
import { AppShell } from "@/components/AppShell";

export function StudentShell({ title, userName, guest, children }: { title: string; userName?: string; guest?: boolean; children: React.ReactNode }) {
  return (
    <AppShell title={title} userName={userName} student guest={guest}>
      {children}
    </AppShell>
  );
}
