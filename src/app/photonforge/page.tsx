"use client";

/** PhotonForge: draw a photonics structure and get a Meep or MPB script. An App Store app: free, installed from the store. */
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { LoadingScreen } from "@/components/LoadStatus";
import { PhotonForge } from "@/components/photonforge/PhotonForge";
import { canOpenApp } from "@/lib/app-store";
import { canTeach, getCurrentUser, type CurrentUser } from "@/lib/workspace";

function Inner() {
  const router = useRouter();
  const course = useSearchParams().get("course") ?? undefined;
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [allowed, setAllowed] = useState<boolean | null>(null);
  useEffect(() => {
    void (async () => {
      const u = await getCurrentUser();
      if (!u) return router.push("/login/");
      setUser(u);
      setAllowed(await canOpenApp("photonforge", course));
    })();
  }, [router, course]);
  if (!user || allowed === null) return <LoadingScreen />;
  return (
    <AppShell title="PhotonForge" userName={user.fullName || user.email} student={!canTeach(user)}>
      <div className="mx-auto max-w-7xl space-y-4">
        <div>
          <h1 className="text-2xl font-black">PhotonForge</h1>
          <p className="text-sm text-muted">Draw a photonic structure, choose materials, sources, boundaries and monitors, and get a ready Meep or MPB script.</p>
        </div>
        {allowed ? <PhotonForge /> : <p className="rounded-xl border border-line bg-white p-4 text-sm dark:bg-dark-card">This app is not available to you right now. Install it from the <Link href="/store/" className="font-bold underline">App Store</Link>, or ask your teacher to allow it in your course.</p>}
      </div>
    </AppShell>
  );
}

export default function PhotonForgePage() {
  return <Suspense fallback={<LoadingScreen />}><Inner /></Suspense>;
}
