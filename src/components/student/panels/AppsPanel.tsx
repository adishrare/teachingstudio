"use client";

/** A student's apps in a course: the ones the teacher switched on that the student may open. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { appHref, courseApps, type CourseApp } from "@/lib/app-store";
import { AppIcon } from "@/components/store/AppIcon";

export function AppsPanel({ courseId }: { courseId: string }) {
  const [apps, setApps] = useState<CourseApp[] | null | undefined>(undefined);
  useEffect(() => { void courseApps(courseId).then((r) => setApps(r?.apps ?? null)); }, [courseId]);
  if (apps === undefined) return <p className="text-sm text-muted">Loading…</p>;
  return (
    <section aria-label="Apps" className="space-y-3">
      <div>
        <h2 className="text-lg font-black">Apps for this course</h2>
        <p className="text-sm text-muted">Tools your teacher has switched on for this course.</p>
      </div>
      {!apps || apps.length === 0 ? (
        <p className="rounded-xl border border-line bg-white p-4 text-sm text-muted dark:bg-dark-card">Your teacher has not switched on any apps for this course yet. You can also browse the <Link href="/store/" className="font-bold underline">App Store</Link>.</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {apps.map((a) => (
            <li key={a.code} className="flex items-center gap-3 rounded-xl border border-line bg-white p-4 dark:bg-dark-card">
              <AppIcon name={a.icon} className="h-7 w-7 text-slate dark:text-sky" />
              <div className="min-w-0 flex-1"><b>{a.name}</b><p className="text-xs text-muted">{a.tagline}</p></div>
              <Link href={appHref(a.route, courseId)} className="min-h-9 rounded-lg bg-slate px-3 py-1.5 text-sm font-bold text-white">Open</Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
