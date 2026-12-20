"use client";

/** The frame of the Creative Design pages: a header with a way back, and signed-in people only. */
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BackButton } from "@/components/BackButton";
import { BrandLockup } from "@/components/BrandMark";
import { LoadingScreen } from "@/components/LoadStatus";
import { creativeAvailable, loadWho, type Who } from "@/lib/creative-design";
import { canTeach, getCurrentUser, type CurrentUser } from "@/lib/workspace";

export const btn = "min-h-9 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold hover:bg-mist disabled:opacity-50 dark:hover:bg-dark-bg";
export const primary = "inline-flex min-h-9 items-center rounded-lg bg-slate px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50";
export const field = "min-h-10 w-full rounded-lg border border-line bg-white px-3 py-2 text-sm dark:bg-dark-card";

export function CreativeShell({ title, back, children }: { title: string; back?: string; children: (ctx: { user: CurrentUser; who: Who | null; online: boolean }) => ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [who, setWho] = useState<Who | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void (async () => {
      const u = await getCurrentUser();
      if (!u) { router.push("/login/"); return; }
      setUser(u);
      setWho(await loadWho());
      setReady(true);
    })();
  }, [router]);
  if (!ready || !user) return <LoadingScreen />;
  const home = canTeach(user) ? "/dashboard/" : "/student/";
  const online = creativeAvailable();
  return (
    <div className="min-h-screen bg-linen text-ink dark:bg-dark-bg dark:text-dark-text">
      <header className="sticky top-0 z-40 border-b border-line bg-linen/90 backdrop-blur dark:border-dark-card dark:bg-dark-bg/95">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <BackButton fallback={back ?? home} compactOnPhone className="px-2.5" />
            <Link href="/" aria-label="Wingfold Edu home" className="flex items-center gap-2.5 rounded-lg"><BrandLockup /></Link>
            <span className="hidden border-l border-line pl-3 text-sm font-black sm:inline">{title}</span>
          </div>
          <Link href={home} className="whitespace-nowrap rounded-xl border border-line px-4 py-2 text-sm font-bold">My dashboard</Link>
        </div>
      </header>
      <main className="mx-auto max-w-5xl space-y-5 px-4 py-8 sm:px-6">
        {!online ? (
          <p className="rounded-xl border border-line bg-white p-4 text-sm text-muted dark:bg-dark-card" data-testid="creative-offline">
            Creative Design needs the online system. Sign in on the live site with your institute account to share ideas and join groups.
          </p>
        ) : !who ? (
          <p className="rounded-xl border border-line bg-white p-4 text-sm text-muted dark:bg-dark-card" data-testid="creative-not-ready">
            Creative Design is not switched on for this site yet: its database update has not been applied. Please ask the administrator to apply it, then reload this page.
          </p>
        ) : children({ user, who, online })}
      </main>
    </div>
  );
}
