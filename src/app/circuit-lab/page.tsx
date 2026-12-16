"use client";

/** Circuit lab: draw a circuit and simulate it. Open to every signed-in student and teacher. */
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { LoadingScreen } from "@/components/LoadStatus";
import { CircuitLab } from "@/components/lab/CircuitLab";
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
      setAllowed(await canOpenApp("circuit_lab", course));
    })();
  }, [router, course]);
  if (!user || allowed === null) return <LoadingScreen />;
  return (
    <AppShell title="Circuit lab" userName={user.fullName || user.email} student={!canTeach(user)}>
      <div className="mx-auto max-w-5xl space-y-4">
        <div>
          <h1 className="text-2xl font-black">Circuit lab</h1>
          <p className="text-sm text-muted">Draw a circuit, check it and see how it behaves. It runs on your own device, and your drawing stays on it: nothing is sent anywhere.</p>
        </div>
        {allowed ? <CircuitLab /> : <p className="rounded-xl border border-line bg-white p-4 text-sm dark:bg-dark-card">This app is not available to you right now. It may have been switched off. Look in the <Link href="/store/" className="font-bold underline">App Store</Link>.</p>}
      </div>
    </AppShell>
  );
}

export default function CircuitLabPage() {
  return <Suspense fallback={<LoadingScreen />}><Inner /></Suspense>;
}
