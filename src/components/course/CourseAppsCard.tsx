"use client";

/** The teacher's choice of which App Store apps this course shows to its students. */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { courseApps, saveCourseApp, priceText, type CourseApp } from "@/lib/app-store";
import { AppIcon } from "@/components/store/AppIcon";

export function CourseAppsCard({ courseId }: { courseId: string }) {
  const [apps, setApps] = useState<CourseApp[] | null>(null);
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => { const r = await courseApps(courseId); setApps(r?.mode === "teacher" ? r.apps : null); }, [courseId]);
  useEffect(() => { void load(); }, [load]);
  if (!apps || apps.length === 0) return null;
  const toggle = async (a: CourseApp) => { setMsg(""); try { await saveCourseApp(courseId, a.code, !a.enabled); await load(); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } };
  return (
    <section aria-label="Apps for this course" className="rounded-xl border border-line bg-white p-4 text-sm dark:bg-dark-card" data-testid="course-apps-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold">Apps for this course</h3>
        <Link href="/store/" className="text-xs font-bold underline">Open the App Store</Link>
      </div>
      <p className="mt-1 text-xs text-muted">Choose which apps your students see in this course. A paid app you have bought can be shared with your students here, only inside this course.</p>
      {msg && <p role="alert" className="mt-2 text-xs">{msg}</p>}
      <ul className="mt-2 divide-y divide-line">
        {apps.map((a) => {
          const canOn = a.price === 0 || a.mine === "mine" || a.mine === "institute";
          return (
            <li key={a.code} className="flex flex-wrap items-center gap-3 py-2">
              <AppIcon name={a.icon} className="h-5 w-5 text-slate dark:text-sky" />
              <span className="min-w-0 flex-1"><b>{a.name}</b> <span className="text-xs text-muted">{priceText(a.price)}{!canOn ? " · buy it to share it" : ""}</span></span>
              <button type="button" role="switch" aria-checked={a.enabled} disabled={!canOn && !a.enabled} onClick={() => void toggle(a)} className={`min-h-9 rounded-full px-4 text-xs font-bold ${a.enabled ? "bg-slate text-white" : "border border-line"} disabled:opacity-40`}>{a.enabled ? "On for students" : "Off"}</button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
