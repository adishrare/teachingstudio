"use client";

/** Student: the online test entrance. Camera and microphone check first, then the instructions, then Start or Cancel. */
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { LoadingScreen } from "@/components/LoadStatus";
import { StudentShell } from "@/components/student/StudentShell";
import { OnlineTestResult } from "@/components/student/OnlineTestResult";
import { OnlineTestEntry } from "@/components/student/OnlineTestEntry";
import { canTeach, getCurrentUser, type CurrentUser } from "@/lib/workspace";

function Inner() {
  const router = useRouter();
  const sp = useSearchParams();
  const course = sp.get("course") ?? "";
  const test = sp.get("test") ?? "";
  const view = sp.get("view");
  const [user, setUser] = useState<CurrentUser | null>(null);
  const back = `/student/course/?id=${course}&section=online-test`;
  useEffect(() => {
    void (async () => {
      const u = await getCurrentUser();
      if (!u) return router.push("/login/");
      if (canTeach(u)) return router.push("/dashboard/");
      setUser(u);
    })();
  }, [router]);
  if (!user) return <LoadingScreen />;
  return (
    <StudentShell title="Online test" userName={user.fullName || user.email}>
      <Link href={back} className="mb-4 inline-flex items-center gap-1.5 text-xs font-bold text-slate hover:underline dark:text-sky"><ArrowLeft className="h-3.5 w-3.5" /> Back to my course</Link>
      {test && view === "result" ? <OnlineTestResult testId={test} /> : test ? <OnlineTestEntry testId={test} onCancel={() => router.push(back)} /> : <p className="text-sm">No test chosen. Go back to your course and open one from Online test.</p>}
    </StudentShell>
  );
}
export default function Page() {
  return <Suspense fallback={<LoadingScreen />}><Inner /></Suspense>;
}
