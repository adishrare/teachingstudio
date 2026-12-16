"use client";

/** Circuit lab: draw a circuit and simulate it. Open to every signed-in student and teacher. */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { LoadingScreen } from "@/components/LoadStatus";
import { CircuitLab } from "@/components/lab/CircuitLab";
import { canTeach, getCurrentUser, type CurrentUser } from "@/lib/workspace";

export default function CircuitLabPage() {
  const router = useRouter();
  const [user, setUser] = useState<CurrentUser | null>(null);
  useEffect(() => {
    void (async () => {
      const u = await getCurrentUser();
      if (!u) return router.push("/login/");
      setUser(u);
    })();
  }, [router]);
  if (!user) return <LoadingScreen />;
  return (
    <AppShell title="Circuit lab" userName={user.fullName || user.email} student={!canTeach(user)}>
      <div className="mx-auto max-w-5xl space-y-4">
        <div>
          <h1 className="text-2xl font-black">Circuit lab</h1>
          <p className="text-sm text-muted">Draw a circuit, check it and see how it behaves. It runs on your own device, and your drawing stays on it: nothing is sent anywhere.</p>
        </div>
        <CircuitLab />
      </div>
    </AppShell>
  );
}
