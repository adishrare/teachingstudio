"use client";

/** The student's frame: the same header as the teacher's. Course work lives in the course workspace. */
import { AppShell } from "@/components/AppShell";

export function StudentShell({ title, userName, guest, homeHref, children }: { title: string; userName?: string; guest?: boolean; homeHref?: string; children: React.ReactNode }) {
  return (
    <AppShell title={title} userName={userName} student guest={guest} homeHref={homeHref}>
      {children}
    </AppShell>
  );
}
