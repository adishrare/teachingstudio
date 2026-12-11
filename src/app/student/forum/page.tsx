"use client";

/** A student's course forum (3.22): the class channel and their groups. */
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { StudentShell } from "@/components/student/StudentShell";
import { ForumView } from "@/components/ForumView";
import { LoadingScreen } from "@/components/LoadStatus";
import { forumBackend } from "@/lib/forum-backend";
import { canTeach, getCurrentUser, type CurrentUser } from "@/lib/workspace";

function Inner() {
  const router = useRouter();
  const courseId = useSearchParams().get("course") ?? "";
  const [user, setUser] = useState<CurrentUser | null>(null);
  useEffect(() => {
    void getCurrentUser().then((u) => {
      if (!u) return router.push("/login/");
      if (canTeach(u)) return router.push(`/course/?id=${courseId}`);
      setUser(u);
    });
  }, [router, courseId]);
  if (!user) return <LoadingScreen />;
  return (
    <StudentShell title="Discussion" userName={user.fullName || user.email}>
      <div className="mx-auto max-w-3xl space-y-6">
        <Link href="/student/" className="inline-flex items-center gap-1.5 text-xs font-bold text-slate hover:underline dark:text-sky">
          <ArrowLeft className="h-3.5 w-3.5" /> Home
        </Link>
        <ForumView ctx={{ channel: "COURSE", courseId }} title="Discussion" backend={forumBackend()} />
      </div>
    </StudentShell>
  );
}

export default function StudentForumPage() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <Inner />
    </Suspense>
  );
}
